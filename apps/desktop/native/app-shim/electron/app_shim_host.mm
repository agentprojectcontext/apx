#include "shell/browser/mac/app_shim_host.h"

#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>

#include <map>
#include <memory>
#include <utility>

#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/memory/raw_ptr.h"
#include "base/no_destructor.h"
#include "base/strings/sys_string_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "components/remote_cocoa/browser/application_host.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/platform/named_platform_channel.h"
#include "mojo/public/cpp/system/isolated_connection.h"
#include "shell/browser/api/electron_api_app.h"
#include "shell/browser/api/electron_api_view.h"
#include "shell/common/app_shim.mojom.h"
#include "ui/views/layout/fill_layout.h"
#include "ui/views/widget/native_widget_mac.h"
#include "ui/views/widget/widget.h"
#include "ui/views/widget/widget_delegate.h"
#include "ui/views/widget/widget_observer.h"

namespace electron {
namespace {
const char kLaunchObserver = 0;

class ShimNativeWidget final : public views::NativeWidgetMac {
 public:
  ShimNativeWidget(views::Widget* widget, remote_cocoa::ApplicationHost* host)
      : views::NativeWidgetMac(widget), host_(host) {}

 protected:
  remote_cocoa::ApplicationHost* GetRemoteCocoaApplicationHost() override {
    return host_;
  }

 private:
  raw_ptr<remote_cocoa::ApplicationHost> host_;
};

class ShimWindow final : public views::WidgetDelegate,
                         public views::WidgetObserver {
 public:
  ShimWindow(remote_cocoa::ApplicationHost* host,
             views::View* content,
             const std::string& title,
             const std::string& id)
      : title_(base::UTF8ToUTF16(title)), id_(id), content_(content) {
    GetContentsView()->SetLayoutManager(std::make_unique<views::FillLayout>());
    GetContentsView()->AddChildViewRaw(content);
    widget_.AddObserver(this);
    views::Widget::InitParams params(
        views::Widget::InitParams::WIDGET_OWNS_NATIVE_WIDGET,
        views::Widget::InitParams::TYPE_WINDOW);
    params.delegate = this;
    params.bounds = gfx::Rect(100, 100, 960, 680);
    params.native_widget = new ShimNativeWidget(&widget_, host);
    widget_.Init(std::move(params));
    widget_.Show();
  }
  ~ShimWindow() override {
    widget_.RemoveObserver(this);
    DetachContent();
    if (!widget_.IsClosed())
      widget_.CloseNow();
  }
  std::u16string GetWindowTitle() const override { return title_; }
  bool CanResize() const override { return true; }
  bool CanMaximize() const override { return true; }
  bool CanMinimize() const override { return true; }
  void OnWidgetClosing(views::Widget*) override {
    DetachContent();
    api::App::Get()->Emit("app-shim-window-closed", id_);
  }

 private:
  void DetachContent() {
    // The JavaScript WebContentsView owns the content, not this widget.
    if (content_ && content_->parent())
      content_->parent()->RemoveChildView(content_.get());
    content_ = nullptr;
  }
  std::u16string title_;
  std::string id_;
  raw_ptr<views::View> content_;
  views::Widget widget_;
};

struct ShimHost {
  mojo::IsolatedConnection connection;
  mojo::Remote<mojom::AppShim> shim;
  std::unique_ptr<remote_cocoa::ApplicationHost> application;
  std::unique_ptr<ShimWindow> window;
};
using Hosts = std::map<std::string, std::unique_ptr<ShimHost>>;
Hosts& GetHosts() {
  static base::NoDestructor<Hosts> hosts;
  return *hosts;
}
}  // namespace

void ListenAppShimLaunches(const std::string& notification) {
  auto* center = NSDistributedNotificationCenter.defaultCenter;
  id previous = objc_getAssociatedObject(NSApp, &kLaunchObserver);
  if (previous)
    [center removeObserver:previous];
  objc_setAssociatedObject(NSApp, &kLaunchObserver, nil,
                           OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  if (notification.empty())
    return;
  id observer = [center
      addObserverForName:base::SysUTF8ToNSString(notification)
                  object:nil
                   queue:NSOperationQueue.mainQueue
              usingBlock:^(NSNotification* note) {
                id bundle_id = note.userInfo[@"id"];
                id channel = note.userInfo[@"channel"];
                if (![bundle_id isKindOfClass:NSString.class] ||
                    ![channel isKindOfClass:NSString.class] ||
                    [bundle_id length] > 128 || [channel length] > 200)
                  return;
                api::App::Get()->Emit("app-shim-launch",
                                      base::SysNSStringToUTF8(bundle_id),
                                      base::SysNSStringToUTF8(channel));
              }];
  objc_setAssociatedObject(NSApp, &kLaunchObserver, observer,
                           OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

bool ConnectAppShim(const std::string& endpoint, const std::string& bundle_id) {
  if (endpoint.empty() || bundle_id.empty() || GetHosts().contains(bundle_id))
    return false;
  auto channel = mojo::NamedPlatformChannel::ConnectToServer(endpoint);
  if (!channel.is_valid())
    return false;
  auto host = std::make_unique<ShimHost>();
  host->shim.Bind(mojo::PendingRemote<mojom::AppShim>(
      host->connection.Connect(std::move(channel)), 0));
  mojo::PendingAssociatedReceiver<remote_cocoa::mojom::Application> receiver;
  host->application =
      std::make_unique<remote_cocoa::ApplicationHost>(&receiver, bundle_id);
  std::string enabled, disabled;
  base::FeatureList::GetInstance()->GetFeatureOverrides(&enabled, &disabled);
  host->shim->CreateApplication(std::move(receiver), enabled, disabled);
  host->shim.set_disconnect_handler(base::BindOnce(
      [](std::string id) {
        api::App::Get()->Emit("app-shim-disconnected", id);
        GetHosts().erase(id);
      },
      bundle_id));
  GetHosts().emplace(bundle_id, std::move(host));
  return true;
}

bool AttachAppShimView(const std::string& bundle_id,
                       api::View* view,
                       const std::string& title) {
  auto it = GetHosts().find(bundle_id);
  if (it == GetHosts().end() || !view || !view->view() || it->second->window)
    return false;
  auto& host = *it->second;
  host.shim->SetTitle(title);
  host.window = std::make_unique<ShimWindow>(host.application.get(),
                                             view->view(), title, bundle_id);
  return true;
}

void FocusAppShim(const std::string& bundle_id) {
  auto it = GetHosts().find(bundle_id);
  if (it != GetHosts().end())
    it->second->shim->Focus();
}

void CloseAppShim(const std::string& bundle_id) {
  auto it = GetHosts().find(bundle_id);
  if (it == GetHosts().end())
    return;
  it->second->shim->Terminate();
  GetHosts().erase(it);
}
}  // namespace electron
