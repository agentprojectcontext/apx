#import <Cocoa/Cocoa.h>

#include <utility>

#include "base/allocator/partition_allocator/src/partition_alloc/buildflags.h"
#include "base/apple/bundle_locations.h"
#if PA_BUILDFLAG(USE_ALLOCATOR_SHIM)
#include "base/allocator/early_zone_registration_apple.h"
#endif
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
#include "ui/accelerated_widget_mac/window_resize_helper_mac.h"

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
class Shim final : public mojom::AppShim {
 public:
  explicit Shim(mojo::PlatformChannelEndpoint endpoint) {
    receiver_.Bind(mojo::PendingReceiver<mojom::AppShim>(
        connection_.Connect(std::move(endpoint))));
    receiver_.set_disconnect_handler(
        base::BindOnce([] { [NSApp terminate:nil]; }));
  }
  void CreateApplication(mojo::PendingAssociatedReceiver<
                             remote_cocoa::mojom::Application> receiver,
                         const std::string& enabled,
                         const std::string& disabled) override {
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
    ui::WindowResizeHelperMac::Get()->Init(executor.task_runner());
    base::ThreadPoolInstance::Get()->StartWithDefaultParams();
    mojo::NamedPlatformChannel channel(mojo::NamedPlatformChannel::Options{});
    std::unique_ptr<Shim> shim;
    io.task_runner()->PostTask(
        FROM_HERE,
        base::BindOnce(
            &mojo::PlatformChannelServer::WaitForConnection,
            channel.TakeServerEndpoint(),
            base::BindPostTask(executor.task_runner(),
                               base::BindOnce(
                                   [](std::unique_ptr<Shim>* shim,
                                      mojo::PlatformChannelEndpoint endpoint) {
                                     if (endpoint.is_valid())
                                       *shim = std::make_unique<Shim>(
                                           std::move(endpoint));
                                     else
                                       [NSApp terminate:nil];
                                   },
                                   &shim))));
    NSDictionary* info = NSBundle.mainBundle.infoDictionary;
    base::RepeatingTimer announce;
    auto post_launch = base::BindRepeating(
        [](std::unique_ptr<Shim>* shim, base::RepeatingTimer* announce,
           NSDictionary* info, const std::string& server_name) {
          if (*shim) {
            announce->Stop();
            return;
          }
          [NSDistributedNotificationCenter.defaultCenter
              postNotificationName:info[@"APXShimNotification"]
                            object:nil
                          userInfo:@{
                            @"id" : info[@"CFBundleIdentifier"],
                            @"channel" : base::SysUTF8ToNSString(server_name)
                          }
                deliverImmediately:YES];
        },
        &shim, &announce, info, channel.GetServerName());
    announce.Start(FROM_HERE, base::Milliseconds(200), post_launch);
    post_launch.Run();
    NSWorkspaceOpenConfiguration* configuration =
        NSWorkspaceOpenConfiguration.configuration;
    configuration.activates = NO;
    configuration.arguments = @[
      info[@"APXHostEntry"],
      [@"--app-shim-channel="
          stringByAppendingString:base::SysUTF8ToNSString(
                                      channel.GetServerName())],
      [@"--app-shim-id=" stringByAppendingString:info[@"CFBundleIdentifier"]],
      [@"--user-data-dir=" stringByAppendingString:info[@"APXHostProfile"]]
    ];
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
              if (!*shim)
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
#if PA_BUILDFLAG(USE_ALLOCATOR_SHIM)
  partition_alloc::EarlyMallocZoneRegistration();
#endif
  base::apple::SetOverrideOuterBundlePath(base::FilePath(host_bundle));
  base::apple::SetOverrideFrameworkBundlePath(base::FilePath(framework_bundle));
  base::CommandLine::Init(argc, argv);
  base::CommandLine::ForCurrentProcess()->AppendSwitchASCII("type", "app-shim");
  base::CommandLine::ForCurrentProcess()->AppendSwitchPath(
      "user-data-dir",
      base::FilePath(base::SysNSStringToUTF8(
          NSBundle.mainBundle.infoDictionary[@"APXHostProfile"])));
  electron::ShimDelegate delegate;
  content::ContentMainParams params(&delegate);
  params.argc = argc;
  params.argv = const_cast<const char**>(argv);
  return content::ContentMain(std::move(params));
}
