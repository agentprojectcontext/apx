#import <Cocoa/Cocoa.h>
#import <CommonCrypto/CommonHMAC.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>

#include "base/files/file_util.h"
#include "base/strings/string_number_conversions.h"

#include <utility>

#include "base/apple/bundle_locations.h"
#include "base/command_line.h"
#include "base/feature_list.h"
#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/mac/scoped_sending_event.h"
#include "base/run_loop.h"
#include "base/strings/sys_string_conversions.h"
#include "base/task/bind_post_task.h"
#include "base/task/single_thread_task_executor.h"
#include "base/task/thread_pool/thread_pool_instance.h"
#include "base/threading/thread.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "components/remote_cocoa/app_shim/application_bridge.h"
#include "content/public/app/content_main.h"
#include "content/public/browser/remote_cocoa.h"
#include "mojo/core/embedder/configuration.h"
#include "mojo/core/embedder/embedder.h"
#include "mojo/core/embedder/scoped_ipc_support.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/platform/named_platform_channel.h"
#include "mojo/public/cpp/platform/platform_channel_server.h"
#include "mojo/public/cpp/system/isolated_connection.h"
#include "shell/app/electron_main_delegate.h"
#include "shell/browser/feature_list.h"
#include "shell/common/app_shim.mojom.h"
#include "shell/browser/mac/app_shim_auth.h"
#include "ui/accelerated_widget_mac/window_resize_helper_mac.h"
#include "ui/display/screen.h"

// Remote Cocoa's event dispatch needs the same event-sending contract as
// Chrome.
@interface APXShimApplication
    : NSApplication <CrAppProtocol, CrAppControlProtocol>
@property(nonatomic) BOOL handlingSendEvent;
@end
@implementation APXShimApplication
@synthesize handlingSendEvent = _handlingSendEvent;
- (BOOL)isHandlingSendEvent {
  return self.handlingSendEvent;
}
- (void)sendEvent:(NSEvent*)event {
  BOOL previous = self.handlingSendEvent;
  self.handlingSendEvent = YES;
  [super sendEvent:event];
  self.handlingSendEvent = previous;
}
@end

@interface APXShimDelegate : NSObject <NSApplicationDelegate>
@end
@implementation APXShimDelegate
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication*)sender {
  return YES;
}
- (BOOL)applicationShouldHandleReopen:(NSApplication*)sender
                    hasVisibleWindows:(BOOL)visible {
  for (NSWindow* window in sender.windows)
    [window makeKeyAndOrderFront:nil];
  return YES;
}
@end

namespace electron {
namespace {
NSDictionary* gVerifiedInfo = nil;
class Shim final : public mojom::AppShim {
 public:
  explicit Shim(mojo::PlatformChannelEndpoint endpoint,
                std::string expected_proof)
      : expected_proof_(std::move(expected_proof)),
        authenticated_(expected_proof_.empty()) {
    receiver_.Bind(mojo::PendingReceiver<mojom::AppShim>(
        connection_.Connect(std::move(endpoint))));
    receiver_.set_disconnect_handler(
        base::BindOnce([] { [NSApp terminate:nil]; }));
  }
  void Authenticate(const std::string& proof, AuthenticateCallback callback) override {
    bool accepted = !expected_proof_.empty() && proof.size() == expected_proof_.size();
    unsigned char difference = 0;
    if (accepted) {
      for (size_t i = 0; i < proof.size(); ++i)
        difference |= proof[i] ^ expected_proof_[i];
      accepted = difference == 0;
    }
    authenticated_ = accepted;
    std::move(callback).Run(accepted);
  }
  bool ready() const { return ready_; }
  void CreateApplication(mojo::PendingAssociatedReceiver<
                             remote_cocoa::mojom::Application> receiver,
                         const std::string& enabled,
                         const std::string& disabled) override {
    if (!authenticated_) {
      [NSApp terminate:nil];
      return;
    }
    std::string own_enabled, own_disabled;
    base::FeatureList::GetInstance()->GetFeatureOverrides(&own_enabled,
                                                          &own_disabled);
    if (enabled != own_enabled || disabled != own_disabled) {
      LOG(ERROR) << "App-shim feature state does not match its host";
      [NSApp terminate:nil];
      return;
    }
    auto* application = remote_cocoa::ApplicationBridge::Get();
    application->BindReceiver(std::move(receiver));
    ready_ = true;
    application->SetContentNSViewCreateCallbacks(
        base::BindRepeating([](uint64_t id,
                               mojo::ScopedInterfaceEndpointHandle host,
                               mojo::ScopedInterfaceEndpointHandle view) {
          remote_cocoa::CreateRenderWidgetHostNSView(
              id, std::move(host), std::move(view),
              base::BindOnce(
                  []() -> NSObject<RenderWidgetHostViewMacDelegate>* {
                    return nil;
                  }));
        }),
        base::BindRepeating(remote_cocoa::CreateWebContentsNSView));
  }
  void SetTitle(const std::string& title) override {
    NSString* name = base::SysUTF8ToNSString(title);
    NSMenu* menu = [[NSMenu alloc] initWithTitle:name];
    NSMenuItem* app = [[NSMenuItem alloc] initWithTitle:name
                                                 action:nil
                                          keyEquivalent:@""];
    NSMenu* actions = [[NSMenu alloc] initWithTitle:name];
    [actions addItemWithTitle:[@"Hide " stringByAppendingString:name]
                       action:@selector(hide:)
                keyEquivalent:@"h"];
    [actions addItem:NSMenuItem.separatorItem];
    [actions addItemWithTitle:[@"Quit " stringByAppendingString:name]
                       action:@selector(terminate:)
                keyEquivalent:@"q"];
    app.submenu = actions;
    [menu addItem:app];
    NSMenuItem* edit = [[NSMenuItem alloc] initWithTitle:@"Edit"
                                                  action:nil
                                           keyEquivalent:@""];
    NSMenu* editMenu = [[NSMenu alloc] initWithTitle:@"Edit"];
    [editMenu addItemWithTitle:@"Cut"
                        action:@selector(cut:)
                 keyEquivalent:@"x"];
    [editMenu addItemWithTitle:@"Copy"
                        action:@selector(copy:)
                 keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"Paste"
                        action:@selector(paste:)
                 keyEquivalent:@"v"];
    [editMenu addItemWithTitle:@"Select all"
                        action:@selector(selectAll:)
                 keyEquivalent:@"a"];
    edit.submenu = editMenu;
    [menu addItem:edit];
    NSApp.mainMenu = menu;
  }
  void Focus() override {
    [NSApp activateIgnoringOtherApps:YES];
    for (NSWindow* window in NSApp.windows)
      [window makeKeyAndOrderFront:nil];
  }
  void Terminate() override { [NSApp terminate:nil]; }

 private:
  std::string expected_proof_;
  bool authenticated_;
  bool ready_ = false;
  mojo::IsolatedConnection connection_;
  mojo::Receiver<mojom::AppShim> receiver_{this};
};

class ShimDelegate final : public ElectronMainDelegate {
 public:
  std::optional<int> BasicStartupComplete() override {
    remote_cocoa::ApplicationBridge::SetIsOutOfProcessAppShim();
    return ElectronMainDelegate::BasicStartupComplete();
  }
  void PreSandboxStartup() override {
    InitializeFeatureList();
    ElectronMainDelegate::PreSandboxStartup();
    LoadResourceBundle("en-US");
    mojo::core::InitFeatures();
    mojo::core::Configuration config;
    config.is_broker_process = true;
    mojo::core::Init(config);
  }
  bool ShouldCreateFeatureList(InvokedIn) override { return false; }
  bool ShouldInitializeMojo(InvokedIn) override { return false; }
  bool ShouldLoadV8Snapshot(const std::string&) override { return false; }
  bool ShouldInitializePerfetto(InvokedIn) override { return false; }
  std::variant<int, content::MainFunctionParams> RunProcess(
      const std::string&,
      content::MainFunctionParams params) override {
    base::Thread io("AppShimIO");
    base::Thread::Options options;
    options.message_pump_type = base::MessagePumpType::IO;
    CHECK(io.StartWithOptions(std::move(options)));
    mojo::core::ScopedIPCSupport ipc(
        io.task_runner(), mojo::core::ScopedIPCSupport::ShutdownPolicy::FAST);
    [APXShimApplication sharedApplication];
    APXShimDelegate* delegate = [[APXShimDelegate alloc] init];
    NSApp.delegate = delegate;
    base::SingleThreadTaskExecutor executor(base::MessagePumpType::UI, true);
    display::ScopedNativeScreen screen;
    ui::WindowResizeHelperMac::Get()->Init(executor.task_runner());
    base::ThreadPoolInstance::Get()->StartWithDefaultParams();
    mojo::NamedPlatformChannel channel(mojo::NamedPlatformChannel::Options{});
    NSDictionary* info = gVerifiedInfo ?: NSBundle.mainBundle.infoDictionary;
    std::string key = gVerifiedInfo ? shim_auth::ReadKey(base::SysNSStringToUTF8(info[@"APXShimKeyFile"])) : "";
    if (gVerifiedInfo && key.empty()) return 1;
    int64_t expires = shim_auth::Now() + 60;
    std::string announcement = key.empty() ? "" : shim_auth::Announcement(
        key, base::SysNSStringToUTF8(info[@"CFBundleIdentifier"]), channel.GetServerName(), expires);
    std::unique_ptr<Shim> shim;
    io.task_runner()->PostTask(
        FROM_HERE,
        base::BindOnce(
            [](mojo::PlatformChannelServerEndpoint server, std::string key,
               std::string id, std::string endpoint, int64_t expires,
               base::OnceCallback<void(mojo::PlatformChannelEndpoint)> callback) {
              if (key.empty()) {
                mojo::PlatformChannelServer::WaitForConnection(std::move(server), std::move(callback));
              } else {
                mojo::PlatformChannelEndpoint raw(server.TakePlatformHandle());
                auto verified = shim_auth::Accept(std::move(raw), key, id, endpoint, expires);
                std::move(callback).Run(std::move(verified));
              }
            }, channel.TakeServerEndpoint(), key,
            base::SysNSStringToUTF8(info[@"CFBundleIdentifier"]), channel.GetServerName(), expires,
            base::BindPostTask(executor.task_runner(),
                               base::BindOnce(
                                   [](std::unique_ptr<Shim>* shim,
                                      std::string expected,
                                      mojo::PlatformChannelEndpoint endpoint) {
                                     if (endpoint.is_valid())
                                       *shim = std::make_unique<Shim>(
                                           std::move(endpoint), std::move(expected));
                                     else
                                       [NSApp terminate:nil];
                                   },
                                   &shim, std::string()))));
    base::RepeatingTimer announce;
    auto post_launch = base::BindRepeating(
        [](std::unique_ptr<Shim>* shim, base::RepeatingTimer* announce,
           NSDictionary* info, const std::string& server_name,
           const std::string& announcement) {
          if (*shim) {
            announce->Stop();
            return;
          }
          [NSDistributedNotificationCenter.defaultCenter
              postNotificationName:info[@"APXShimNotification"]
                            object:nil
                          userInfo:@{
                            @"id" : info[@"CFBundleIdentifier"],
                            @"channel" : base::SysUTF8ToNSString(server_name),
                            @"proof" : base::SysUTF8ToNSString(announcement)
                          }
                deliverImmediately:YES];
        },
        &shim, &announce, info, channel.GetServerName(), announcement);
    announce.Start(FROM_HERE, base::Milliseconds(200), post_launch);
    post_launch.Run();
    NSWorkspaceOpenConfiguration* configuration =
        NSWorkspaceOpenConfiguration.configuration;
    configuration.activates = NO;
    NSMutableArray<NSString*>* arguments = [NSMutableArray array];
    if ([info[@"APXHostEntry"] length])
      [arguments addObject:info[@"APXHostEntry"]];
    [arguments addObjectsFromArray:@[
      [@"--app-shim-channel="
          stringByAppendingString:base::SysUTF8ToNSString(
                                      channel.GetServerName())],
      [@"--app-shim-id=" stringByAppendingString:info[@"CFBundleIdentifier"]],
      [@"--app-shim-proof=" stringByAppendingString:base::SysUTF8ToNSString(announcement)],
      [@"--user-data-dir=" stringByAppendingString:info[@"APXHostProfile"]]
    ]];
    configuration.arguments = arguments;
    [NSWorkspace.sharedWorkspace
        openApplicationAtURL:[NSURL fileURLWithPath:info[@"APXHostBundle"]]
               configuration:configuration
           completionHandler:^(NSRunningApplication* app, NSError* error) {
             if (error)
               [NSApp terminate:nil];
           }];
    // A failed host must not leave a headless shim running indefinitely.
    executor.task_runner()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(
            [](std::unique_ptr<Shim>* shim) {
              if (!*shim || !(*shim)->ready())
                [NSApp terminate:nil];
            },
            &shim),
        base::Seconds(45));
    base::RunLoop().Run();
    return 0;
  }
};
}  // namespace
}  // namespace electron

extern "C" __attribute__((visibility("default"))) int ElectronAppShimMain(
    int argc,
    char** argv,
    const char* host_bundle,
    const char* framework_bundle) {
  base::apple::SetOverrideOuterBundlePath(base::FilePath(host_bundle));
  base::apple::SetOverrideFrameworkBundlePath(base::FilePath(framework_bundle));
  base::CommandLine::Init(argc, argv);
  base::CommandLine::ForCurrentProcess()->AppendSwitchASCII("type", "app-shim");
  base::CommandLine::ForCurrentProcess()->AppendSwitchPath(
      "user-data-dir",
      base::FilePath(base::SysNSStringToUTF8(
          (electron::gVerifiedInfo ?: NSBundle.mainBundle.infoDictionary)[@"APXHostProfile"])));
  electron::ShimDelegate delegate;
  content::ContentMainParams params(&delegate);
  params.argc = argc;
  params.argv = const_cast<const char**>(argv);
  return content::ContentMain(std::move(params));
}

extern "C" __attribute__((visibility("default"))) int ElectronVerifiedAppShimMain(
    int argc, char** argv, const char* host_bundle, const char* framework_bundle,
    const char* trusted_config) {
  NSData* data = [[NSString stringWithUTF8String:trusted_config] dataUsingEncoding:NSUTF8StringEncoding];
  NSDictionary* info = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  if (![info isKindOfClass:NSDictionary.class] || ![info[@"APXShimABI"] isEqualToString:@"2"])
    return 1;
  electron::gVerifiedInfo = info;
  return ElectronAppShimMain(argc, argv, host_bundle, framework_bundle);
}
