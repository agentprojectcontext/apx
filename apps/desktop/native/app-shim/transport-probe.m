#import <Cocoa/Cocoa.h>
#import <CommonCrypto/CommonHMAC.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include "electron/app_shim_receive.h"
#include <servers/bootstrap.h>
#include <time.h>
#include <unistd.h>

typedef struct {
  uint32_t magic, phase;
  int64_t expires;
  int32_t sender, peer;
  char nonce[64], peer_nonce[64], proof[64];
} Content;
typedef struct { mach_msg_header_t header; Content content; } Packet;

static NSString* Hex(const unsigned char* bytes, NSUInteger count) {
  NSMutableString* result = [NSMutableString string];
  for (NSUInteger i = 0; i < count; ++i) [result appendFormat:@"%02x", bytes[i]];
  return result;
}
static BOOL Rejected(NSString* endpoint, NSString* identity, NSString* key, int mode) {
  mach_port_t destination = MACH_PORT_NULL, reply = MACH_PORT_NULL;
  if (bootstrap_look_up(bootstrap_port, endpoint.UTF8String, &destination) != KERN_SUCCESS ||
      mach_port_allocate(mach_task_self(), MACH_PORT_RIGHT_RECEIVE, &reply) != KERN_SUCCESS) return NO;
  Packet packet = {0};
  packet.header.msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, MACH_MSG_TYPE_MAKE_SEND);
  packet.header.msgh_size = sizeof(packet);
  packet.header.msgh_remote_port = destination;
  packet.header.msgh_local_port = reply;
  packet.content.magic = mode == 2 ? 0x41505831 : 0x41505832;
  packet.content.phase = 1;
  packet.content.expires = time(NULL) + 5;
  packet.content.sender = mode == 1 ? getpid() + 1 : getpid();
  memset(packet.content.nonce, 'a', 64);
  NSString* nonce = [[NSString alloc] initWithBytes:packet.content.nonce length:64 encoding:NSUTF8StringEncoding];
  NSString* peerNonce = [[NSString alloc] initWithBytes:packet.content.peer_nonce length:64 encoding:NSUTF8StringEncoding];
  // A legitimate transcript uses a zero-filled peer nonce on the first message, including its embedded NUL bytes.
  NSMutableData* transcript = [[NSString stringWithFormat:@"apx-shim-2\n%@\n%@\n1\n%lld\n%d\n0\n%@\n",
      identity, endpoint, (long long)packet.content.expires, packet.content.sender, nonce] dataUsingEncoding:NSUTF8StringEncoding].mutableCopy;
  [transcript appendData:[peerNonce dataUsingEncoding:NSUTF8StringEncoding]];
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CCHmac(kCCHmacAlgSHA256, key.UTF8String, [key lengthOfBytesUsingEncoding:NSUTF8StringEncoding],
         transcript.bytes, transcript.length, digest);
  NSString* proof = mode == 0 ? [@"" stringByPaddingToLength:64 withString:@"0" startingAtIndex:0] : Hex(digest, sizeof(digest));
  memcpy(packet.content.proof, proof.UTF8String, 64);
  BOOL sent = mach_msg(&packet.header, MACH_SEND_MSG | MACH_SEND_TIMEOUT, sizeof(packet), 0, MACH_PORT_NULL, 1000, MACH_PORT_NULL) == MACH_MSG_SUCCESS;
  union { mach_msg_header_t header; unsigned char bytes[1024]; } response = {0};
  kern_return_t result = sent ? mach_msg(&response.header, MACH_RCV_MSG | MACH_RCV_TIMEOUT, 0, sizeof(response), reply, 200, MACH_PORT_NULL) : KERN_FAILURE;
  if (result == MACH_MSG_SUCCESS) mach_msg_destroy(&response.header);
  mach_port_mod_refs(mach_task_self(), reply, MACH_PORT_RIGHT_RECEIVE, -1);
  mach_port_deallocate(mach_task_self(), destination);
  return sent && result == MACH_RCV_TIMED_OUT;
}

static BOOL PartialReceiveCleanup(void) {
  mach_port_t port = MACH_PORT_NULL;
  mach_vm_address_t address = 0;
  if (mach_port_allocate(mach_task_self(), MACH_PORT_RIGHT_RECEIVE, &port) != KERN_SUCCESS ||
      mach_port_insert_right(mach_task_self(), port, port, MACH_MSG_TYPE_MAKE_SEND) != KERN_SUCCESS ||
      mach_vm_allocate(mach_task_self(), &address, vm_page_size, VM_FLAGS_ANYWHERE) != KERN_SUCCESS) return NO;
  struct { mach_msg_header_t header; mach_msg_body_t body; mach_msg_port_descriptor_t port; mach_msg_ool_descriptor_t memory; } message = {0};
  message.header.msgh_bits = MACH_MSGH_BITS_COMPLEX;
  message.header.msgh_size = sizeof(message);
  message.body.msgh_descriptor_count = 2;
  message.port.name = port;
  message.port.type = MACH_MSG_PORT_DESCRIPTOR;
  message.port.disposition = MACH_MSG_TYPE_PORT_SEND;
  message.memory.address = (void*)address;
  message.memory.size = vm_page_size;
  message.memory.type = MACH_MSG_OOL_DESCRIPTOR;
  message.memory.deallocate = TRUE;
  APXFinishMachReceive(&message.header, MACH_RCV_BODY_ERROR | MACH_MSG_IPC_SPACE);
  mach_port_type_t type = 0;
  BOOL rightReleased = mach_port_type(mach_task_self(), port, &type) == KERN_SUCCESS && !(type & MACH_PORT_TYPE_SEND);
  unsigned char byte = 0;
  mach_vm_size_t count = 0;
  BOOL memoryReleased = mach_vm_read_overwrite(mach_task_self(), address, 1, (mach_vm_address_t)&byte, &count) == KERN_INVALID_ADDRESS;
  mach_port_mod_refs(mach_task_self(), port, MACH_PORT_RIGHT_RECEIVE, -1);
  fprintf(stderr, "Partial cleanup: right=%d memory=%d cleared=%d type=%u\n", rightReleased, memoryReleased, message.header.msgh_size == 0, type);
  return rightReleased && memoryReleased && message.header.msgh_size == 0;
}

int main(int argc, char** argv) {
  @autoreleasepool {
    if (argc == 2 && strcmp(argv[1], "--cleanup") == 0) {
      BOOL released = PartialReceiveCleanup();
      printf("{\"partialReceiveResourcesReleased\":%s}\n", released ? "true" : "false");
      return released ? 0 : 1;
    }
    if (argc != 2 && argc != 3) return 2;
    NSString* bundle = [NSString stringWithUTF8String:argv[argc == 3 ? 2 : 1]];
    NSDictionary* info = [NSDictionary dictionaryWithContentsOfFile:[bundle stringByAppendingPathComponent:@"Contents/Info.plist"]];
    BOOL fixtureHost = [info[@"CFBundleIdentifier"] hasPrefix:@"dev.apx.integration."];
    if (![info[@"CFBundleIdentifier"] hasPrefix:@"dev.apx.desktop.app."] && !(argc == 3 && fixtureHost)) return 2;
    if (argc == 3 && strcmp(argv[1], "--running") == 0) {
      NSString* bundle = [NSString stringWithUTF8String:argv[2]];
      NSDictionary* info = [NSDictionary dictionaryWithContentsOfFile:[bundle stringByAppendingPathComponent:@"Contents/Info.plist"]];
      NSArray* running = [NSRunningApplication runningApplicationsWithBundleIdentifier:info[@"CFBundleIdentifier"]];
      printf("{\"running\":%s}\n", running.count ? "true" : "false");
      return 0;
    }
    if (argc == 3 && strcmp(argv[1], "--quit") == 0) {
      NSArray<NSRunningApplication*>* apps = [NSRunningApplication runningApplicationsWithBundleIdentifier:info[@"CFBundleIdentifier"]];
      BOOL requested = NO;
      for (NSRunningApplication* running in apps) requested = [running terminate] || requested;
      return requested ? 0 : 4;
    }
    NSString* key = [NSString stringWithContentsOfFile:info[@"APXShimKeyFile"] encoding:NSUTF8StringEncoding error:nil];
    if (key.length != 64) return 2;
    __block NSString* endpoint = nil;
    id observer = [NSDistributedNotificationCenter.defaultCenter addObserverForName:info[@"APXShimNotification"] object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification* note) {
      if ([note.userInfo[@"id"] isEqualToString:info[@"CFBundleIdentifier"]]) endpoint = note.userInfo[@"channel"];
    }];
    NSWorkspaceOpenConfiguration* config = NSWorkspaceOpenConfiguration.configuration;
    config.createsNewApplicationInstance = YES;
    [NSWorkspace.sharedWorkspace openApplicationAtURL:[NSURL fileURLWithPath:bundle] configuration:config completionHandler:nil];
    NSDate* deadline = [NSDate dateWithTimeIntervalSinceNow:15];
    while (!endpoint && [deadline timeIntervalSinceNow] > 0) [NSRunLoop.currentRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
    [NSDistributedNotificationCenter.defaultCenter removeObserver:observer];
    if (!endpoint) return 3;
    BOOL unknown = Rejected(endpoint, info[@"CFBundleIdentifier"], key, 0);
    BOOL identity = Rejected(endpoint, info[@"CFBundleIdentifier"], key, 1);
    BOOL abi = Rejected(endpoint, info[@"CFBundleIdentifier"], key, 2);
    printf("{\"unauthenticatedRejected\":%s,\"forgedAuditPidRejected\":%s,\"wrongAbiRejected\":%s}\n",
           unknown ? "true" : "false", identity ? "true" : "false", abi ? "true" : "false");
    return unknown && identity && abi ? 0 : 1;
  }
}
