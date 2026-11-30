import hashlib
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from speech import SMALL, call_model


class CallModels(unittest.TestCase):
    def test_corrupt_cached_model_is_replaced_with_the_pinned_release(self):
        repo, name = next(iter(SMALL))
        revision = SMALL[repo, name][0]
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "model.onnx"
            file.write_bytes(b"invalid")
            calls = []

            def download(got_repo, got_name, **kwargs):
                self.assertEqual((got_repo, got_name), (repo, name))
                calls.append(kwargs)
                if kwargs.get("force_download"):
                    file.write_bytes(b"verified")
                return str(file)

            with patch.dict(SMALL, {(repo, name): (revision, 8, hashlib.sha256(b"verified").hexdigest())}), \
                 patch.dict("sys.modules", {"huggingface_hub": SimpleNamespace(hf_hub_download=download)}):
                self.assertEqual(call_model(repo, name), str(file))
            self.assertEqual(calls, [{"revision": revision}, {"revision": revision, "force_download": True}])

    def test_wrong_download_is_not_loaded(self):
        repo, name = next(iter(SMALL))
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "model.onnx"
            file.write_bytes(b"unverified")
            with patch.dict("sys.modules", {
                "huggingface_hub": SimpleNamespace(hf_hub_download=lambda *args, **kwargs: str(file))
            }):
                with self.assertRaisesRegex(RuntimeError, "checksum or size"):
                    call_model(repo, name)
