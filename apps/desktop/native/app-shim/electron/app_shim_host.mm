#include "shell/browser/mac/app_shim_host.h"

#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>

#include <map>
#include <memory>
#include <utility>

#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/files/file_path.h"
#include "base/memory/raw_ptr.h"
#include "base/no_destructor.h"
#include "base/strings/sys_string_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "shell/browser/mac/app_shim_auth.h"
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
                    [bundle_id length] > 128 || [channel length] > 200 ||
                    ([note.userInfo[@"proof"] isKindOfClass:NSString.class] &&
                     [note.userInfo[@"proof"] length] > 90))
                  return;
                api::App::Get()->Emit("app-shim-launch",
                                      base::SysNSStringToUTF8(bundle_id),
                                      base::SysNSStringToUTF8(channel),
                                      base::SysNSStringToUTF8(
                                          [note.userInfo[@"proof"] isKindOfClass:NSString.class]
                                              ? note.userInfo[@"proof"] : @""));
              }];
  objc_setAssociatedObject(NSApp, &kLaunchObserver, observer,
                           OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

namespace {
struct PendingLaunch { uint64_t generation; std::string file; };
using Pending = std::map<std::string, PendingLaunch>;
bool SameKeyFile(const std::string& a, const std::string& b) {
  // The desktop supplies canonical installation paths; no filesystem resolution belongs on the UI thread.
  auto left = base::FilePath(a).StripTrailingSeparators();
  auto right = base::FilePath(b).StripTrailingSeparators();
  return left.IsAbsolute() && right.IsAbsolute() &&
         !left.ReferencesParent() && !right.ReferencesParent() && left == right;
}
struct VerifiedLaunch {
  std::string endpoint, file, key;
  mojo::PlatformChannelEndpoint channel;
};
std::map<std::string, VerifiedLaunch>& GetVerified() {
  static base::NoDestructor<std::map<std::string, VerifiedLaunch>> verified;
  return *verified;
}
Pending& GetPending() {
  static base::NoDestructor<Pending> pending;
  return *pending;
}
void InitializeShim(const std::string& id, mojo::PlatformChannelEndpoint channel) {
  auto host = std::make_unique<ShimHost>();
  host->shim.Bind(mojo::PendingRemote<mojom::AppShim>(host->connection.Connect(std::move(channel)), 0));
  mojo::PendingAssociatedReceiver<remote_cocoa::mojom::Application> receiver;
  host->application = std::make_unique<remote_cocoa::ApplicationHost>(&receiver, id);
  std::string enabled, disabled;
  base::FeatureList::GetInstance()->GetFeatureOverrides(&enabled, &disabled);
  host->shim->CreateApplication(std::move(receiver), enabled, disabled);
  host->shim.set_disconnect_handler(base::BindOnce([](std::string id) {
    GetHosts().erase(id);
    api::App::Get()->Emit("app-shim-disconnected", id);
  }, id));
  GetHosts().emplace(id, std::move(host));
}
}  // namespace

bool CreateAppShimKey(const std::string& file) { return shim_auth::CreateKey(file); }
bool ValidateAppShimLaunch(const std::string& id, const std::string& channel,
                           const std::string& proof, const std::string& file) {
  return shim_auth::ValidAnnouncement(shim_auth::ReadKey(file), id, channel, proof);
}
bool PrepareVerifiedAppShim(const std::string& endpoint, const std::string& id,
                            const std::string& file, const std::string& proof) {
  std::string key = shim_auth::ReadKey(file);
  if (!shim_auth::ValidAnnouncement(key, id, endpoint, proof)) return false;
  auto it = GetVerified().find(id);
  if (it != GetVerified().end() && it->second.endpoint == endpoint && SameKeyFile(it->second.file, file) &&
      shim_auth::Equal(it->second.key, key) && (it->second.channel.is_valid() || GetHosts().contains(id))) return true;
  if (GetPending().contains(id)) return false;
  auto public_channel = mojo::NamedPlatformChannel::ConnectToServer(endpoint);
  auto channel = public_channel.is_valid() ? shim_auth::Connect(std::move(public_channel), key, id, endpoint) : mojo::PlatformChannelEndpoint();
  if (!channel.is_valid() || !shim_auth::Equal(shim_auth::ReadKey(file), key)) return false;
  GetVerified().insert_or_assign(id, VerifiedLaunch{endpoint, file, key, std::move(channel)});
  return true;
}
void RevokeAppShimKey(const std::string& file) {
  std::erase_if(GetPending(), [&](const auto& entry) { return SameKeyFile(entry.second.file, file); });
  std::erase_if(GetVerified(), [&](const auto& entry) { return SameKeyFile(entry.second.file, file); });
}
bool ConnectVerifiedAppShim(const std::string& endpoint, const std::string& id,
                            const std::string& file, const std::string& proof) {
  std::string key = shim_auth::ReadKey(file);
  if (!shim_auth::ValidAnnouncement(key, id, endpoint, proof) || GetPending().contains(id)) return false;
  mojo::PlatformChannelEndpoint prepared;
  auto cached = GetVerified().find(id);
  if (cached != GetVerified().end() && cached->second.endpoint == endpoint && SameKeyFile(cached->second.file, file) &&
      shim_auth::Equal(cached->second.key, key)) prepared = std::move(cached->second.channel);
  uint64_t generation = base::RandUint64();
  GetPending()[id] = {generation, file};
  base::ThreadPool::PostTaskAndReplyWithResult(FROM_HERE, {base::MayBlock()},
    base::BindOnce([](std::string key, std::string id, std::string endpoint, mojo::PlatformChannelEndpoint prepared) {
      if (prepared.is_valid()) return prepared;
      auto channel = mojo::NamedPlatformChannel::ConnectToServer(endpoint);
      return channel.is_valid() ? shim_auth::Connect(std::move(channel), key, id, endpoint) : mojo::PlatformChannelEndpoint();
    }, key, id, endpoint, std::move(prepared)),
    base::BindOnce([](std::string id, uint64_t generation, std::string file, std::string key,
                      std::string endpoint, mojo::PlatformChannelEndpoint channel) {
      auto it = GetPending().find(id);
      if (it == GetPending().end() || it->second.generation != generation) return;
      GetPending().erase(it);
      if (!channel.is_valid() || !shim_auth::Equal(shim_auth::ReadKey(file), key)) {
        api::App::Get()->Emit("app-shim-auth-failed", id); return;
      }
      GetVerified().insert_or_assign(id, VerifiedLaunch{endpoint, file, key, {}});
      if (GetHosts().contains(id)) {
        FocusAppShim(id);
        api::App::Get()->Emit("app-shim-refocused", id);
      } else {
        InitializeShim(id, std::move(channel));
        api::App::Get()->Emit("app-shim-authenticated", id);
      }
    }, id, generation, file, key, endpoint));
  return true;
}

bool ConnectAppShim(const std::string& endpoint, const std::string& id) {
  if (endpoint.empty() || id.empty() || GetHosts().contains(id)) return false;
  auto channel = mojo::NamedPlatformChannel::ConnectToServer(endpoint);
  if (!channel.is_valid()) return false;
  InitializeShim(id, std::move(channel));
  return true;
}

bool AttachAppShimView(const std::string& bundle_id,
                       api::View* view,
                       const std::string& title) {
  auto it = GetHosts().find(bundle_id);
  if (it == GetHosts().end() || !it->second->application || !view || !view->view() || it->second->window)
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
  GetPending().erase(bundle_id);
  GetVerified().erase(bundle_id);
  auto it = GetHosts().find(bundle_id);
  if (it == GetHosts().end())
    return;
  it->second->shim->Terminate();
  GetHosts().erase(it);
}
}  // namespace electron
