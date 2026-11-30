import hashlib
import os
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

from portable_speech import Ears, Mouth, WHISPER_REV, prefetch, whisper_dir


class PortableSpeech(unittest.TestCase):
    def test_speech_install_does_not_download_whisper_or_call_models(self):
        download, mouth, report = Mock(), Mock(), Mock()
        with patch.dict("sys.modules", {"huggingface_hub": SimpleNamespace(hf_hub_download=download)}), \
             patch("portable_speech.Mouth", mouth), patch("portable_speech.whisper_dir") as whisper:
            prefetch(report, "mouth")
        whisper.assert_not_called()
        download.assert_not_called()
        mouth.assert_called_once_with()
        report.assert_called_once_with(0, 0)

    def test_speech_prefetch_works_without_any_hearing_or_call_packages(self):
        with patch.dict("sys.modules", {name: None for name in (
                "huggingface_hub", "faster_whisper", "ctranslate2", "onnxruntime", "transformers")}), \
             patch("portable_speech.Mouth") as mouth:
            prefetch(Mock(), "mouth")
        mouth.assert_called_once_with()

    def test_full_call_after_speech_downloads_hearing_and_call_detection(self):
        from speech import SMALL
        download, mouth = Mock(), Mock()
        ears = SimpleNamespace(draft=object())
        with patch.dict("sys.modules", {"huggingface_hub": SimpleNamespace(hf_hub_download=download)}), \
             patch("portable_speech.Mouth", mouth), patch("portable_speech.whisper_dir") as whisper, \
             patch("portable_speech.Ears", return_value=ears) as hearing_model, \
             patch("speech.call_model") as call_model:
            prefetch(Mock(), "mouth")
            whisper.assert_not_called()
            hearing_model.assert_not_called()
            download.assert_not_called()
            prefetch(Mock(), "all")
        whisper.assert_called_once()
        hearing_model.assert_called_once_with()
        download.assert_not_called()
        self.assertEqual(call_model.call_args_list, [unittest.mock.call(repo, name) for repo, name in SMALL])
        self.assertEqual(mouth.call_count, 2)

    def test_cached_model_is_verified_and_corruption_is_retried(self):
        with tempfile.TemporaryDirectory() as root:
            file = Path(root) / "model.bin"
            file.write_bytes(b"bad")
            expected = hashlib.sha256(b"verified").hexdigest()
            calls, progress = [], []

            def download(repo, name, **kwargs):
                calls.append(kwargs)
                if kwargs.get("force_download"):
                    file.write_bytes(b"verified")
                return str(file)

            with patch("portable_speech.WHISPER_FILES", {"model.bin": (8, expected)}), \
                 patch.dict("sys.modules", {"huggingface_hub": SimpleNamespace(hf_hub_download=download)}):
                self.assertEqual(whisper_dir(lambda a, b: progress.append((a, b))), root)
            self.assertEqual(calls, [{"revision": WHISPER_REV}, {"revision": WHISPER_REV, "force_download": True}])
            self.assertEqual(progress, [(0, 8), (8, 8)])

    def test_a_wrong_download_is_never_used(self):
        with tempfile.TemporaryDirectory() as root:
            file = Path(root) / "model.bin"
            file.write_bytes(b"wrong")
            download = Mock(return_value=str(file))
            with patch("portable_speech.WHISPER_FILES", {"model.bin": (5, "0" * 64)}), \
                 patch.dict("sys.modules", {"huggingface_hub": SimpleNamespace(hf_hub_download=download)}):
                with self.assertRaisesRegex(RuntimeError, "checksum"):
                    whisper_dir()
            self.assertEqual(download.call_count, 2)

    def test_cpu_transcription_uses_language_prompt_and_no_second_vad(self):
        ears = Ears()
        ears._draft = Mock()
        ears._draft.transcribe.return_value = ([SimpleNamespace(text="Hello"), SimpleNamespace(text=" world")],
                                               SimpleNamespace(language="en"))
        pcm = np.zeros(1600, dtype=np.float32)
        self.assertEqual(ears._final(pcm, "en", "Names"), ("Hello world", "en"))
        ears._draft.transcribe.assert_called_once_with(pcm, language="en", beam_size=1, vad_filter=False,
                                                       condition_on_previous_text=False, initial_prompt="Names")

    def test_native_speech_uses_a_resolved_relative_data_path_and_cannot_exit_the_child(self):
        lib = Mock()
        lib.espeak_Initialize.return_value = 22050
        loader = SimpleNamespace(get_library_path=lambda: "voice-library", get_data_path=lambda: os.path.join(os.getcwd(), "data"))
        mouth = Mouth.__new__(Mouth)
        with patch.dict("sys.modules", {"espeakng_loader": loader}), patch("ctypes.CDLL", return_value=lib):
            mouth._load()
        self.assertEqual(lib.espeak_Initialize.call_args.args, (2, 0, b"data", 0x8000))
        self.assertEqual(mouth.rate, 22050)

    def test_stopping_speech_never_sends_pcm(self):
        mouth = Mouth.__new__(Mouth)
        mouth.lib = Mock()
        mouth.lib.espeak_SetVoiceByName.return_value = 0
        mouth.lib.espeak_Synth.return_value = 0
        mouth.rate = 22050
        stop, push = threading.Event(), Mock()
        stop.set()
        mouth._speak("Hello", "en", "en-US-female", push, stop)
        push.assert_not_called()


if __name__ == "__main__":
    unittest.main()
