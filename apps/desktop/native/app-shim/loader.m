#import <Cocoa/Cocoa.h>
#import <CommonCrypto/CommonDigest.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <stdio.h>
#include <sys/stat.h>
#include <sysexits.h>
#include <unistd.h>

typedef int (*ShimEntry)(int, char**, const char*, const char*);
typedef int (*VerifiedShimEntry)(int, char**, const char*, const char*, const char*);
typedef struct { char marker[32]; uint32_t length; char payload[8192]; } TrustedConfig;
__attribute__((used, section("__DATA_CONST,__apxshim")))
static const volatile TrustedConfig kTrustedConfig = {"APX_TRUSTED_SHIM_CONFIG_V2", 0, {0}};

static void ShowUnavailable(void) {
  [NSApplication sharedApplication];
  [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
  NSAlert* alert = [[NSAlert alloc] init];
  alert.messageText = @"This app could not open";
  alert.informativeText = @"Reinstall APX and add this app to Applications again.";
  [alert addButtonWithTitle:@"Close"];
  [NSApp activateIgnoringOtherApps:YES];
  [alert runModal];
}

static int VerifiedFile(NSString* file, NSString* expected) {
  if (![file isKindOfClass:NSString.class] || !file.isAbsolutePath ||
      ![expected isKindOfClass:NSString.class] || expected.length != 64) return -1;
  char canonical[PATH_MAX];
  if (!realpath(file.fileSystemRepresentation, canonical)) return -1;
  int fd = open(canonical, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return -1;
  struct stat status;
  if (fstat(fd, &status) || !S_ISREG(status.st_mode)) { close(fd); return -1; }
  CC_SHA256_CTX context;
  CC_SHA256_Init(&context);
  unsigned char buffer[65536], digest[CC_SHA256_DIGEST_LENGTH];
  ssize_t count;
  while ((count = read(fd, buffer, sizeof(buffer))) > 0) CC_SHA256_Update(&context, buffer, (CC_LONG)count);
  CC_SHA256_Final(digest, &context);
  NSMutableString* actual = [NSMutableString string];
  for (unsigned int i = 0; i < sizeof(digest); ++i) [actual appendFormat:@"%02x", digest[i]];
  if (count < 0 || ![actual isEqualToString:expected]) { close(fd); return -1; }
  lseek(fd, 0, SEEK_SET);
  return fd;
}

static int LaunchVerified(int argc, char** argv, NSData* data) {
  NSDictionary* config = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  if (![config isKindOfClass:NSDictionary.class] || ![config[@"APXShimABI"] isEqualToString:@"2"]) return EX_CONFIG;
  NSString* host = config[@"APXHostBundle"];
  NSString* framework = [host stringByAppendingPathComponent:@"Contents/Frameworks/Electron Framework.framework"];
  NSArray* files = config[@"files"];
  if (![files isKindOfClass:NSArray.class] || files.count != 5) return EX_CONFIG;
  int descriptors[5] = {-1, -1, -1, -1, -1};
  int result = EX_UNAVAILABLE;
  void* library = NULL;
  VerifiedShimEntry entry = NULL;
  for (NSUInteger i = 0; i < files.count; ++i) {
    NSDictionary* file = files[i];
    if (![file isKindOfClass:NSDictionary.class]) goto finish;
    descriptors[i] = VerifiedFile(file[@"path"], file[@"sha256"]);
    if (descriptors[i] < 0) goto finish;
  }
  // Loading the verified open vnode prevents replacing the source path between hashing and dlopen.
  for (int i = 1; i < 5; ++i) {
    NSString* openFile = [NSString stringWithFormat:@"/dev/fd/%d", descriptors[i]];
    void* loaded = dlopen(openFile.fileSystemRepresentation, RTLD_NOW | RTLD_GLOBAL);
    if (!loaded) { fprintf(stderr, "Could not load a verified APX component: %s\n", dlerror()); goto finish; }
    if (i == 4) library = loaded;
  }
  entry = (VerifiedShimEntry)dlsym(library, "ElectronVerifiedAppShimMain");
  if (!entry) goto finish;
  result = entry(argc, argv, host.fileSystemRepresentation, framework.fileSystemRepresentation,
                 [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding].UTF8String);
finish:
  for (int i = 0; i < 5; ++i) if (descriptors[i] >= 0) close(descriptors[i]);
  return result;
}

int main(int argc, char** argv) {
  @autoreleasepool {
    uint32_t length = kTrustedConfig.length;
    if (length > 0 && length <= sizeof(kTrustedConfig.payload)) {
      NSData* data = [NSData dataWithBytes:(const void*)kTrustedConfig.payload length:length];
      int result = LaunchVerified(argc, argv, data);
      if (result) ShowUnavailable();
      return result;
    }
    // Only the isolated prototype may use plist configuration; installed desktop apps always carry a signed anchor.
    NSDictionary* info = NSBundle.mainBundle.infoDictionary;
    NSString* host = info[@"APXHostBundle"];
    if (![info[@"CFBundleIdentifier"] hasPrefix:@"org.apx.shim.prototype."] ||
        ![host isKindOfClass:NSString.class] || !host.isAbsolutePath) { ShowUnavailable(); return EX_CONFIG; }
    for (NSString* name in @[@"Mantle", @"ReactiveObjC", @"Squirrel"]) {
      NSString* dependency = [host stringByAppendingPathComponent:
          [NSString stringWithFormat:@"Contents/Frameworks/%@.framework/%@", name, name]];
      if (!dlopen(dependency.fileSystemRepresentation, RTLD_NOW | RTLD_GLOBAL)) { ShowUnavailable(); return EX_UNAVAILABLE; }
    }
    NSString* framework = [host stringByAppendingPathComponent:@"Contents/Frameworks/Electron Framework.framework"];
    void* library = dlopen([framework stringByAppendingPathComponent:@"Electron Framework"].fileSystemRepresentation, RTLD_NOW | RTLD_LOCAL);
    ShimEntry entry = library ? (ShimEntry)dlsym(library, "ElectronAppShimMain") : NULL;
    if (!entry) { ShowUnavailable(); return EX_UNAVAILABLE; }
    return entry(argc, argv, host.fileSystemRepresentation, framework.fileSystemRepresentation);
  }
}
