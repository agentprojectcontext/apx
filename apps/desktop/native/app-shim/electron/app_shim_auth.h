#ifndef ELECTRON_SHELL_BROWSER_MAC_APP_SHIM_AUTH_H_
#define ELECTRON_SHELL_BROWSER_MAC_APP_SHIM_AUTH_H_

#include <CommonCrypto/CommonHMAC.h>
#include <bsm/libbsm.h>
#include <fcntl.h>
#include <mach/mach.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <cstring>
#include <string>

#include "shell/browser/mac/app_shim_receive.h"
#include "base/apple/scoped_mach_port.h"
#include "base/containers/span.h"
#include "base/files/file_util.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "mojo/public/cpp/platform/platform_channel_endpoint.h"
#include "mojo/public/cpp/platform/platform_handle.h"

namespace electron::shim_auth {
constexpr uint32_t kMagic = 0x41505832;
template <typename T> auto Bytes(T& value) {
  if constexpr (std::has_unique_object_representations_v<T>) return base::byte_span_from_ref(value);
  else return base::byte_span_from_ref(base::allow_nonunique_obj, value);
}
struct Content {
  uint32_t magic = kMagic;
  uint32_t phase = 0;
  int64_t expires = 0;
  int32_t sender = 0;
  int32_t peer = 0;
  std::array<char, 64> nonce{};
  std::array<char, 64> peer_nonce{};
  std::array<char, 64> proof{};
};
struct Packet {
  mach_msg_header_t header{}; Content content;
  Packet() { std::ranges::fill(Bytes(*this), 0); content.magic = kMagic; }
};
struct Reply {
  mach_msg_header_t header{};
  mach_msg_body_t body{};
  mach_msg_port_descriptor_t port{};
  Content content;
  Reply() { std::ranges::fill(Bytes(*this), 0); content.magic = kMagic; }
};

inline bool Hex(const std::string& value) {
  return value.size() == 64 && std::all_of(value.begin(), value.end(), [](char c) {
    return (c >= 'a' && c <= 'f') || (c >= '0' && c <= '9');
  });
}
inline std::string ReadKey(const std::string& path) {
  int fd = open(path.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return "";
  struct stat s;
  char data[65];
  bool valid = fstat(fd, &s) == 0 && S_ISREG(s.st_mode) && s.st_uid == getuid() &&
               (s.st_mode & 0777) == 0600 && read(fd, data, sizeof(data)) == 64;
  close(fd);
  std::string key = valid ? std::string(data, 64) : "";
  return Hex(key) ? key : "";
}
inline bool CreateKey(const std::string& path) {
  if (!ReadKey(path).empty()) return true;
  int fd = open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0) return false;
  std::array<uint8_t, 32> random;
  base::RandBytes(random);
  std::string key = base::HexEncodeLower(random);
  bool valid = write(fd, key.data(), key.size()) == static_cast<ssize_t>(key.size());
  close(fd);
  if (!valid) unlink(path.c_str());
  return valid;
}
inline std::string Mac(const std::string& key, const std::string& value) {
  std::array<uint8_t, CC_SHA256_DIGEST_LENGTH> digest;
  CCHmac(kCCHmacAlgSHA256, key.data(), key.size(), value.data(), value.size(), digest.data());
  return base::HexEncodeLower(digest);
}
inline bool Equal(const std::string& a, const std::string& b) {
  if (a.size() != b.size()) return false;
  unsigned char difference = 0;
  for (size_t i = 0; i < a.size(); ++i) difference |= a[i] ^ b[i];
  return difference == 0;
}
inline int64_t Now() { return base::Time::Now().ToTimeT(); }
inline bool Fresh(int64_t expires) { return expires >= Now() && expires <= Now() + 65; }
inline std::string Announcement(const std::string& key, const std::string& id,
                                const std::string& endpoint, int64_t expires) {
  std::string stamp = std::to_string(expires);
  return stamp + ":" + Mac(key, "apx-shim-2\nannounce\n" + id + "\n" + endpoint + "\n" + stamp);
}
inline bool ValidAnnouncement(const std::string& key, const std::string& id,
                              const std::string& endpoint, const std::string& proof) {
  if (key.empty() || id.empty() || id.size() > 128 || endpoint.empty() || endpoint.size() > 200 || proof.size() > 90)
    return false;
  auto separator = proof.find(':');
  int64_t expires;
  return separator != std::string::npos && base::StringToInt64(proof.substr(0, separator), &expires) &&
         Fresh(expires) && Equal(Announcement(key, id, endpoint, expires), proof);
}
inline std::string Transcript(const std::string& id, const std::string& endpoint, const Content& c) {
  return "apx-shim-2\n" + id + "\n" + endpoint + "\n" + std::to_string(c.phase) + "\n" +
         std::to_string(c.expires) + "\n" + std::to_string(c.sender) + "\n" + std::to_string(c.peer) + "\n" +
         std::string(c.nonce.data(), 64) + "\n" + std::string(c.peer_nonce.data(), 64);
}
inline void Sign(Content& c, const std::string& key, const std::string& id, const std::string& endpoint) {
  std::string proof = Mac(key, Transcript(id, endpoint, c));
  std::copy(proof.begin(), proof.end(), c.proof.begin());
}
inline bool Valid(const Content& c, pid_t actual_pid, const std::string& key,
                  const std::string& id, const std::string& endpoint) {
  return c.magic == kMagic && c.sender > 0 && c.sender == actual_pid && Fresh(c.expires) &&
         Equal(std::string(c.proof.data(), 64), Mac(key, Transcript(id, endpoint, c)));
}
inline void Nonce(std::array<char, 64>& output) {
  std::array<uint8_t, 32> random;
  base::RandBytes(random);
  std::string value = base::HexEncodeLower(random);
  std::copy(value.begin(), value.end(), output.begin());
}
inline base::apple::ScopedMachReceiveRight ReceivePort() {
  mach_port_t port = MACH_PORT_NULL;
  if (mach_port_allocate(mach_task_self(), MACH_PORT_RIGHT_RECEIVE, &port) != KERN_SUCCESS) return {};
  return base::apple::ScopedMachReceiveRight(port);
}

// No Mojo decoder is installed on the public rendezvous port. Rejected rights are destroyed by the kernel API.
struct Received {
  struct Storage {
    mach_msg_header_t header{};
    std::array<uint8_t, sizeof(Reply) + sizeof(mach_msg_audit_trailer_t) + 16> rest{};
  } storage;
  mach_msg_header_t* header() { return &storage.header; }
  template <typename T> T Get(size_t offset = 0) {
    T value{};
    Bytes(value).copy_from(
        Bytes(storage).subspan(offset).template first<sizeof(T)>());
    return value;
  }
  void ReleaseReplyPort() {
    auto reply = Get<Reply>();
    reply.port.name = MACH_PORT_NULL;
    Bytes(storage).first<sizeof(Reply)>().copy_from(
        Bytes(reply));
  }
  ~Received() { if (header()->msgh_size) mach_msg_destroy(header()); }
  bool Read(mach_port_t port, mach_msg_timeout_t timeout) {
    header()->msgh_size = 0;
    auto result = mach_msg(header(), MACH_RCV_MSG | MACH_RCV_TIMEOUT |
        MACH_RCV_TRAILER_TYPE(MACH_MSG_TRAILER_FORMAT_0) |
        MACH_RCV_TRAILER_ELEMENTS(MACH_RCV_TRAILER_AUDIT), 0, sizeof(storage), port, timeout, MACH_PORT_NULL);
    return APXFinishMachReceive(header(), result);
  }
  pid_t Pid() {
    size_t offset = round_msg(header()->msgh_size);
    if (offset > sizeof(storage) - sizeof(mach_msg_audit_trailer_t)) return -1;
    auto trailer = Get<mach_msg_audit_trailer_t>(offset);
    if (trailer.msgh_trailer_type != MACH_MSG_TRAILER_FORMAT_0 || trailer.msgh_trailer_size < sizeof(trailer)) return -1;
    return audit_token_to_pid(trailer.msgh_audit);
  }
};
inline bool Send(Packet& p, mach_port_t destination, mach_port_t reply = MACH_PORT_NULL) {
  p.header.msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, reply ? MACH_MSG_TYPE_MAKE_SEND : 0);
  p.header.msgh_size = sizeof(p);
  p.header.msgh_remote_port = destination;
  p.header.msgh_local_port = reply;
  return mach_msg(&p.header, MACH_SEND_MSG | MACH_SEND_TIMEOUT, sizeof(p), 0, MACH_PORT_NULL, 1000, MACH_PORT_NULL) == MACH_MSG_SUCCESS;
}

inline mojo::PlatformChannelEndpoint Accept(mojo::PlatformChannelEndpoint rendezvous,
    const std::string& key, const std::string& id, const std::string& endpoint, int64_t expires) {
  auto public_port = rendezvous.TakePlatformHandle().TakeMachReceiveRight();
  while (Fresh(expires)) {
    Received received;
    if (!received.Read(public_port.get(), 200)) continue;
    if (received.header()->msgh_size != sizeof(Packet) || (received.header()->msgh_bits & MACH_MSGH_BITS_COMPLEX)) continue;
    const auto& hello = received.Get<Packet>().content;
    if (hello.phase != 1 || hello.peer != 0 || !Valid(hello, received.Pid(), key, id, endpoint) ||
        !Hex(std::string(hello.nonce.data(), 64)) || !received.header()->msgh_remote_port) continue;
    auto private_port = ReceivePort();
    if (!private_port.is_valid()) return {};
    Reply response;
    response.header.msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, 0) | MACH_MSGH_BITS_COMPLEX;
    response.header.msgh_size = sizeof(response);
    response.header.msgh_remote_port = received.header()->msgh_remote_port;
    response.body.msgh_descriptor_count = 1;
    response.port.name = private_port.get();
    response.port.disposition = MACH_MSG_TYPE_MAKE_SEND;
    response.port.type = MACH_MSG_PORT_DESCRIPTOR;
    response.content.phase = 2;
    response.content.expires = hello.expires;
    response.content.sender = getpid();
    response.content.peer = hello.sender;
    response.content.peer_nonce = hello.nonce;
    Nonce(response.content.nonce);
    Sign(response.content, key, id, endpoint);
    if (mach_msg(&response.header, MACH_SEND_MSG | MACH_SEND_TIMEOUT, sizeof(response), 0, MACH_PORT_NULL, 1000, MACH_PORT_NULL) != MACH_MSG_SUCCESS) continue;
    Received acknowledgement;
    if (!acknowledgement.Read(private_port.get(), 1500) || acknowledgement.header()->msgh_size != sizeof(Packet) ||
        (acknowledgement.header()->msgh_bits & MACH_MSGH_BITS_COMPLEX)) continue;
    const auto& ack = acknowledgement.Get<Packet>().content;
    if (ack.phase != 3 || ack.peer != getpid() || ack.sender != hello.sender ||
        ack.nonce != hello.nonce || ack.peer_nonce != response.content.nonce ||
        !Valid(ack, acknowledgement.Pid(), key, id, endpoint)) continue;
    return mojo::PlatformChannelEndpoint(mojo::PlatformHandle(std::move(private_port)));
  }
  return {};
}

inline mojo::PlatformChannelEndpoint Connect(mojo::PlatformChannelEndpoint rendezvous,
    const std::string& key, const std::string& id, const std::string& endpoint) {
  auto public_port = rendezvous.TakePlatformHandle().TakeMachSendRight();
  auto reply_port = ReceivePort();
  if (!reply_port.is_valid()) return {};
  Packet hello;
  hello.content.phase = 1;
  hello.content.expires = Now() + 5;
  hello.content.sender = getpid();
  Nonce(hello.content.nonce);
  Sign(hello.content, key, id, endpoint);
  if (!Send(hello, public_port.get(), reply_port.get())) return {};
  Received received;
  if (!received.Read(reply_port.get(), 2000) || received.header()->msgh_size != sizeof(Reply) ||
      !(received.header()->msgh_bits & MACH_MSGH_BITS_COMPLEX)) return {};
  auto response = received.Get<Reply>();
  if (response.body.msgh_descriptor_count != 1 || response.port.type != MACH_MSG_PORT_DESCRIPTOR ||
      response.port.disposition != MACH_MSG_TYPE_PORT_SEND || response.content.phase != 2 ||
      response.content.peer != getpid() || response.content.peer_nonce != hello.content.nonce ||
      !Hex(std::string(response.content.nonce.data(), 64)) ||
      !Valid(response.content, received.Pid(), key, id, endpoint)) return {};
  Packet ack;
  ack.content.phase = 3;
  ack.content.sender = getpid();
  ack.content.peer = response.content.sender;
  ack.content.expires = hello.content.expires;
  ack.content.nonce = hello.content.nonce;
  ack.content.peer_nonce = response.content.nonce;
  Sign(ack.content, key, id, endpoint);
  if (!Send(ack, response.port.name)) return {};
  base::apple::ScopedMachSendRight private_port(response.port.name);
  received.ReleaseReplyPort();
  return mojo::PlatformChannelEndpoint(mojo::PlatformHandle(std::move(private_port)));
}
}  // namespace electron::shim_auth
#endif
