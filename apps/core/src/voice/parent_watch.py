"""Non-destructive parent liveness checks on POSIX and Windows."""
import asyncio
import ctypes
import os


def parent_alive(pid, platform=None, kernel=None):
    if (platform or os.name) == "nt":
        if kernel is None:
            from ctypes import wintypes
            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            kernel.OpenProcess.restype = wintypes.HANDLE
            kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
            kernel.WaitForSingleObject.restype = wintypes.DWORD
            kernel.CloseHandle.argtypes = [wintypes.HANDLE]
            kernel.CloseHandle.restype = wintypes.BOOL
        handle = kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE, without termination rights.
        if not handle:
            # Invalid PID means gone; access denied is not evidence the parent exited.
            return ctypes.get_last_error() != 87
        try:
            return kernel.WaitForSingleObject(handle, 0) != 0
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


async def follow_core():
    pid = int(os.environ.get("VOICE_PARENT_PID") or 0)
    while pid:
        await asyncio.sleep(2)
        if not parent_alive(pid):
            # The dead core owned the read end of stdout.
            try:
                print("[voice] the core is gone, stopping", flush=True)
            finally:
                os._exit(0)
