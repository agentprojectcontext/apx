#ifndef ELECTRON_SHELL_BROWSER_MAC_APP_SHIM_RECEIVE_H_
#define ELECTRON_SHELL_BROWSER_MAC_APP_SHIM_RECEIVE_H_
#include <mach/mach.h>
#include <stdbool.h>

static inline bool APXFinishMachReceive(mach_msg_header_t* header, mach_msg_return_t result) {
  if (result == MACH_MSG_SUCCESS) return true;
  // Body errors can still transfer rights and OOL memory; the kernel normalizes untransferred descriptors.
  if ((result & ~MACH_MSG_MASK) == MACH_RCV_BODY_ERROR) mach_msg_destroy(header);
  header->msgh_size = 0;
  return false;
}
#endif
