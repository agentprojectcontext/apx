#import <Cocoa/Cocoa.h>
#include <dlfcn.h>
#include <stdio.h>
#include <sysexits.h>

typedef int (*ShimEntry)(int, char**, const char*, const char*);

static void ShowUnavailable(void) {
  [NSApplication sharedApplication];
  [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
  NSAlert* alert = [[NSAlert alloc] init];
  alert.messageText = @"This app could not open";
  alert.informativeText = @"Reinstall the APX prototype host and try again.";
  [alert addButtonWithTitle:@"Close"];
  [NSApp activateIgnoringOtherApps:YES];
  [alert runModal];
}

int main(int argc, char** argv) {
  @autoreleasepool {
    NSDictionary* info = NSBundle.mainBundle.infoDictionary;
    NSString* host = info[@"APXHostBundle"];
    if (![host isKindOfClass:NSString.class] || !host.isAbsolutePath) {
      fputs("The APX host is not configured. Reinstall this app.\n", stderr);
      ShowUnavailable();
      return EX_CONFIG;
    }
    NSString* framework =
        [host stringByAppendingPathComponent:
                  @"Contents/Frameworks/Electron Framework.framework"];
    NSString* library =
        [framework stringByAppendingPathComponent:@"Electron Framework"];
    void* handle =
        dlopen(library.fileSystemRepresentation, RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
      fprintf(stderr, "Could not load the APX host: %s\n", dlerror());
      ShowUnavailable();
      return EX_UNAVAILABLE;
    }
    ShimEntry entry = (ShimEntry)dlsym(handle, "ElectronAppShimMain");
    if (!entry) {
      fputs("This APX host does not support app shims. Rebuild the prototype "
            "host.\n",
            stderr);
      ShowUnavailable();
      return EX_UNAVAILABLE;
    }
    return entry(argc, argv, host.fileSystemRepresentation,
                 framework.fileSystemRepresentation);
  }
}
