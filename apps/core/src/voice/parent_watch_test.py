import os
import unittest
from unittest.mock import Mock, patch

from parent_watch import parent_alive


class ParentWatch(unittest.TestCase):
    def test_windows_checks_a_handle_without_sending_any_signal(self):
        kernel = Mock()
        kernel.OpenProcess.return_value = 123
        kernel.WaitForSingleObject.return_value = 258
        with patch("parent_watch.os.kill") as kill:
            self.assertTrue(parent_alive(42, "nt", kernel))
            kernel.WaitForSingleObject.return_value = 0
            self.assertFalse(parent_alive(42, "nt", kernel))
            kill.assert_not_called()
        self.assertEqual(kernel.OpenProcess.call_args.args, (0x00100000, False, 42))
        kernel.WaitForSingleObject.assert_called_with(123, 0)
        self.assertEqual(kernel.CloseHandle.call_count, 2)

    def test_windows_invalid_pid_is_gone_but_access_denied_is_not(self):
        kernel = Mock()
        kernel.OpenProcess.return_value = 0
        with patch("parent_watch.ctypes.get_last_error", create=True, return_value=87):
            self.assertFalse(parent_alive(42, "nt", kernel))
        with patch("parent_watch.ctypes.get_last_error", create=True, return_value=5):
            self.assertTrue(parent_alive(42, "nt", kernel))
        kernel.CloseHandle.assert_not_called()

    def test_posix_permission_denied_does_not_mean_dead(self):
        with patch("parent_watch.os.kill", side_effect=PermissionError):
            self.assertTrue(parent_alive(42, "posix"))
        with patch("parent_watch.os.kill", side_effect=ProcessLookupError):
            self.assertFalse(parent_alive(42, "posix"))

    def test_current_process_is_alive_on_this_platform(self):
        self.assertTrue(parent_alive(os.getpid()))


if __name__ == "__main__":
    unittest.main()
