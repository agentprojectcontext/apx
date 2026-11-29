"""Recognize a recent fragment of synthesized speech before trusting a spoken answer."""
from collections import deque
from itertools import combinations

import numpy as np

RATE = 8000
WINDOW = RATE // 16
MAX_SAMPLES = RATE * 14


def _downsample(samples, rate):
    stride = rate // RATE
    usable = len(samples) // stride * stride
    return samples[:usable].reshape(-1, stride).mean(axis=1)


def _alignment(reference, heard):
    """Find two windows at one playback delay, independent of gain and polarity."""
    if len(heard) < WINDOW * 2 or len(reference) < WINDOW:
        return None
    starts = np.arange(0, len(heard) - WINDOW + 1, WINDOW)
    rms = np.array([np.linalg.norm(heard[i:i + WINDOW]) for i in starts])
    loud = sorted(i for i in np.argsort(rms)[-8:] if rms[i] >= 0.025)
    if len(loud) < 2:
        return None
    energy = np.concatenate(([0.0], np.cumsum(reference ** 2, dtype=np.float64)))
    norms = np.sqrt(np.maximum(energy[WINDOW:] - energy[:-WINDOW], 1e-8))
    size = 1 << (len(reference) + WINDOW - 1).bit_length()
    spectrum = np.fft.rfft(reference, size)
    traces = {}
    for i in loud:
        start = starts[i]
        sample = heard[start:start + WINDOW]
        result = np.fft.irfft(spectrum * np.fft.rfft(sample[::-1], size), size)
        traces[i] = result[WINDOW - 1:len(reference)] / (norms * rms[i])
    best, match = 0.72, None
    for i, j in combinations(loud, 2):
        shift = int(starts[j] - starts[i])
        if shift >= len(norms):
            continue
        a, b = traces[i][:-shift], traces[j][shift:]
        scores = np.minimum(np.abs(a), np.abs(b)) * (np.sign(a) == np.sign(b))
        loc = int(np.argmax(scores))
        if scores[loc] > best:
            best, match = scores[loc], (int(loc - starts[i]), starts[[i, j]])
    return match


def speech_residual(reference, heard):
    """Return None without a playback match, otherwise remove the aligned playback before STT."""
    alignment = _alignment(reference, heard)
    if alignment is None:
        return None
    offset, anchors = alignment
    # Fit a short impulse response to the two matching windows, not to a quiet answer or the tail.
    pos = offset + np.arange(len(heard))
    taps = pos[:, None] + np.arange(-3, 4)
    aligned = np.where((taps >= 0) & (taps < len(reference)), reference[taps.clip(0, len(reference) - 1)], 0)
    indices = (anchors[:, None] + np.arange(WINDOW)).ravel()
    gain = np.linalg.lstsq(aligned[indices], heard[indices], rcond=None)[0]
    fitted = np.sum(aligned * gain, axis=1)
    residual = heard.copy()
    for start in range(0, len(heard), RATE // 100):
        part = slice(start, start + RATE // 100)
        predicted = fitted[part]
        observed = heard[part]
        dot = np.dot(observed, predicted)
        power = max(np.dot(predicted, predicted), 1e-8)
        scale = dot / power
        # A gain drop can leave a quiet but highly correlated echo; silence has no such evidence.
        correlation = dot / np.sqrt(power * max(np.dot(observed, observed), 1e-8))
        if scale >= 0.35 or correlation >= 0.6:
            residual[part] -= predicted * min(scale, 1.5)
    return residual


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

    def residual(self, frames, rate, now, max_age):
        recent = [part for part, until in self.parts if now - until <= max_age]
        if not recent or not frames:
            return None
        residual = speech_residual(np.concatenate(recent), _downsample(np.concatenate(frames), rate))
        return None if residual is None else np.repeat(residual, rate // RATE).astype(np.float32)


def residual_voice(audio, vad, frame_size, threshold):
    """Send only the voiced region of the cleaned audio, with room for quiet consonants."""
    voiced = []
    for start in range(0, len(audio), frame_size):
        frame = audio[start:start + frame_size]
        if len(frame) < frame_size:
            frame = np.pad(frame, (0, frame_size - len(frame)))
        if vad.prob(frame) >= threshold:
            voiced.append(start)
    if len(voiced) < 4:
        return None
    return audio[max(0, voiced[0] - 4 * frame_size):voiced[-1] + 6 * frame_size]
