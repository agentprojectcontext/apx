import os
import unittest
from unittest.mock import Mock, patch

from parent_watch import follow_core, follow_core_during_prefetch, parent_alive


class ParentShutdown(unittest.IsolatedAsyncioTestCase):
    async def test_worker_exits_even_when_the_dead_cores_stdout_pipe_is_closed(self):
        with (
            patch.dict(os.environ, {"VOICE_PARENT_PID": "42"}),
            patch("parent_watch.asyncio.sleep"),
            patch("parent_watch.parent_alive", return_value=False),
            patch("builtins.print", side_effect=BrokenPipeError),
            patch("parent_watch.os._exit", side_effect=SystemExit(0)) as leave,
        ):
            with self.assertRaises(SystemExit):
                await follow_core()
        leave.assert_called_once_with(0)


class ParentWatch(unittest.TestCase):
    def test_prefetch_watches_the_core_while_the_download_is_blocked(self):
        with (
            patch.dict(os.environ, {"VOICE_PARENT_PID": "42"}),
            patch("parent_watch.threading.Thread") as thread,
            patch("parent_watch.time.sleep") as sleep,
            patch("parent_watch.parent_alive", side_effect=[True, False]) as alive,
            patch("builtins.print", side_effect=BrokenPipeError),
            patch("parent_watch.os._exit", side_effect=SystemExit(0)) as leave,
        ):
            follow_core_during_prefetch()
            thread.return_value.start.assert_called_once_with()
            self.assertTrue(thread.call_args.kwargs["daemon"])
            with self.assertRaises(SystemExit):
                thread.call_args.kwargs["target"]()
            self.assertEqual(alive.call_args_list, [unittest.mock.call(42), unittest.mock.call(42)])
            sleep.assert_called_once_with(2)
            leave.assert_called_once_with(0)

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
