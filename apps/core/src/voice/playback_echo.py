"""Recognize a recent fragment of synthesized speech before trusting a spoken answer."""
from collections import deque

import numpy as np

RATE = 8000
WINDOW = RATE // 8
MAX_SAMPLES = RATE * 14


def _downsample(samples, rate):
    stride = rate // RATE
    usable = len(samples) // stride * stride
    return samples[:usable].reshape(-1, stride).mean(axis=1)


def matches_playback(reference, heard):
    """Two voiced windows must match the playback at the same delay, independent of gain."""
    if len(heard) < WINDOW * 2 or len(reference) < WINDOW:
        return False
    starts = np.arange(0, len(heard) - WINDOW + 1, WINDOW)
    rms = np.array([np.linalg.norm(heard[i:i + WINDOW]) for i in starts])
    loud = np.argsort(rms)[-2:]
    if rms[loud[0]] < 0.025:
        return False
    energy = np.concatenate(([0.0], np.cumsum(reference ** 2, dtype=np.float64)))
    norms = np.sqrt(np.maximum(energy[WINDOW:] - energy[:-WINDOW], 1e-8))
    size = 1 << (len(reference) + WINDOW - 1).bit_length()
    spectrum = np.fft.rfft(reference, size)
    traces = []
    for i in loud:
        start = starts[i]
        sample = heard[start:start + WINDOW]
        result = np.fft.irfft(spectrum * np.fft.rfft(sample[::-1], size), size)
        traces.append(result[WINDOW - 1:len(reference)] / (norms * rms[i]))
    shift = int(starts[loud[1]] - starts[loud[0]])
    if shift < 0:
        traces.reverse()
        shift = -shift
    a, b = traces
    if shift >= len(a):
        return False
    a, b = a[:-shift], b[shift:]
    scores = np.minimum(np.abs(a), np.abs(b)) * (np.sign(a) == np.sign(b))
    best = int(np.argmax(scores))
    if scores[best] <= 0.72:
        return False
    anchor = min(starts[loud])
    polarity = np.sign(a[best])
    # Keep a mixed segment if another clearly audible window does not align with that playback.
    for i, start in enumerate(starts):
        if i in loud or rms[i] < max(0.025, 0.12 * max(rms[loud])):
            continue
        pos = best + start - anchor
        if pos < 0 or pos >= len(norms):
            return False
        similarity = np.dot(heard[start:start + WINDOW], reference[pos:pos + WINDOW]) / (rms[i] * norms[pos])
        if similarity * polarity < 0.45:
            return False
    return True


class PlaybackEcho:
    def __init__(self):
        self.parts = deque()
        self.samples = 0
        self.remainder = b""

    def record(self, data, rate, until):
        data = self.remainder + data
        stride = 2 * (rate // RATE)
        end = len(data) // stride * stride
        self.remainder = data[end:]
        if not end:
            return
        chunk = _downsample(np.frombuffer(data[:end], dtype="<i2").astype(np.float32) / 32768, rate)[-MAX_SAMPLES:]
        self.parts.append((chunk, until))
        self.samples += len(chunk)
        while self.parts and self.samples > MAX_SAMPLES:
            self.samples -= len(self.parts.popleft()[0])

    def matches(self, frames, rate, now, max_age):
        recent = [part for part, until in self.parts if now - until <= max_age]
        if not recent or not frames:
            return False
        return matches_playback(np.concatenate(recent), _downsample(np.concatenate(frames), rate))
