"""Portable CPU implementations of the existing speech interfaces; no voice cloning is implied."""
import ctypes
import hashlib
import os
import threading
from pathlib import Path

import numpy as np

from speech import Ears as BaseEars, Mouth as BaseMouth, Speech as BaseSpeech, SR_OUT, hearing, speaking

WHISPER = "Systran/faster-whisper-base"
WHISPER_REV = "ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66"


WHISPER_FILES = {
    "config.json": (2309, "56a6d8110d311f19c8f0471e562832c7527f146b567275bfca59fcf7c184da9a"),
    "model.bin": (145217532, "d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9"),
    "tokenizer.json": (2203239, "fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab"),
    "vocabulary.txt": (459861, "34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913"),
}


def checksum(file, expected):
    with open(file, "rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == expected


def whisper_dir(report=lambda _received, _total: None):
    from huggingface_hub import hf_hub_download
    total, received, folder = sum(size for size, _ in WHISPER_FILES.values()), 0, None
    report(0, total)
    for name, (size, expected) in WHISPER_FILES.items():
        file = hf_hub_download(WHISPER, name, revision=WHISPER_REV)
        if not checksum(file, expected):
            file = hf_hub_download(WHISPER, name, revision=WHISPER_REV, force_download=True)
            if not checksum(file, expected):
                raise RuntimeError(f"The downloaded Whisper {name} failed checksum verification")
        folder = str(Path(file).parent)
        received += size
        report(received, total)
    return folder


class Ears(BaseEars):
    def __init__(self):
        self._draft = None
        self.draft_lock = threading.Lock()

    @property
    def draft(self):
        if self._draft is None:
            from faster_whisper import WhisperModel
            self._draft = WhisperModel(whisper_dir(), device="cpu", compute_type="int8", cpu_threads=min(4, os.cpu_count() or 1))
        return self._draft

    def _final(self, pcm, lang, prompt):
        with self.draft_lock:
            segments, info = self.draft.transcribe(pcm, language=lang, beam_size=1, vad_filter=False,
                                                   condition_on_previous_text=False, initial_prompt=prompt)
            return "".join(s.text for s in segments).strip(), info.language


class Mouth(BaseMouth):
    def __init__(self):
        self.lines = {}
        speaking.submit(self._load).result()

    def _load(self):
        import espeakng_loader
        self.lib = ctypes.CDLL(espeakng_loader.get_library_path())
        self.lib.espeak_Initialize.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_char_p, ctypes.c_int]
        self.lib.espeak_Initialize.restype = ctypes.c_int
        # eSpeak's bundled builds have a short path buffer; the child runs from its environment root.
        data = os.path.relpath(os.path.realpath(espeakng_loader.get_data_path()), os.path.realpath(os.getcwd()))
        self.rate = self.lib.espeak_Initialize(2, 0, data.encode(), 0x8000)
        if self.rate <= 0:
            raise RuntimeError("The local synthetic voice could not start")
        self.lib.espeak_SetVoiceByName.argtypes = [ctypes.c_char_p]
        self.lib.espeak_Synth.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint, ctypes.c_int,
                                         ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p]
        callback = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.POINTER(ctypes.c_short), ctypes.c_int, ctypes.c_void_p)
        self._chunks, self._stop = [], None

        def receive(samples, count, _events):
            if self._stop and self._stop.is_set():
                return 1
            if samples and count:
                self._chunks.append(ctypes.string_at(samples, count * 2))
            return 0

        self._callback = callback(receive)
        self.lib.espeak_SetSynthCallback(self._callback)

    def _speak(self, text, lang, voice, push, stop):
        self._chunks, self._stop = [], stop
        name = ("en-us" if lang == "en" else "es") + ("+m3" if voice.endswith("male") and not voice.endswith("female") else "+f3")
        if self.lib.espeak_SetVoiceByName(name.encode()) != 0:
            raise RuntimeError("The requested local voice is unavailable")
        data = text.encode("utf-8") + b"\0"
        if self.lib.espeak_Synth(data, len(data), 0, 1, 0, 1, None, None) != 0:
            raise RuntimeError("The local synthetic voice could not speak")
        if stop.is_set():
            return
        audio = np.frombuffer(b"".join(self._chunks), dtype=np.int16).astype(np.float32)
        if not len(audio):
            return
        n = round(len(audio) * SR_OUT / self.rate)
        pcm = np.interp(np.arange(n) * self.rate / SR_OUT, np.arange(len(audio)), audio).astype(np.int16)
        for at in range(0, len(pcm), SR_OUT // 4):
            if stop.is_set():
                break
            push(pcm[at:at + SR_OUT // 4].tobytes())


class Speech(BaseSpeech):
    @property
    def ears(self):
        return self._once("_ears", Ears)

    @property
    def mouth(self):
        return self._once("_mouth", Mouth)

    def voice(self, name):
        return name

    def warm(self):
        # CPU models do not need the MLX residency loop, which would waste idle CPU.
        return None


def prefetch(report, part="all"):
    from huggingface_hub import hf_hub_download
    from speech import SMALL
    if part != "mouth":
        whisper_dir(report)
        hearing.submit(lambda: Ears().draft).result()
    # Only calls need turn detection; speech and hearing can be installed independently.
    if part == "all":
        for repo, name in SMALL:
            hf_hub_download(repo, name)
    if part != "ears":
        Mouth()
    if part == "mouth":
        report(0, 0)
