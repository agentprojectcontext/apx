import unittest
from unittest.mock import Mock

import numpy as np

from playback_echo import PlaybackEcho, RATE, residual_voice, speech_residual


class PlaybackEchoTest(unittest.TestCase):
    def test_aligns_a_fragment_of_the_question_but_not_another_speaker(self):
        rng = np.random.default_rng(9)
        playback = rng.uniform(-0.5, 0.5, 3 * RATE)
        echo = PlaybackEcho()
        pcm = (np.repeat(playback, 3) * 32767).astype('<i2').tobytes()
        for start in range(0, len(pcm), 1024):
            echo.record(pcm[start:start + 1024], 24000, 10)
        fragment = playback[11701:15701] * 0.25
        microphone = np.repeat(np.concatenate([np.zeros(279), fragment, np.zeros(806)]), 2)
        microphone += rng.normal(0, 0.006, len(microphone))
        frames = np.array_split(microphone, 10)
        residual = echo.residual(frames, 16000, 11, 8)
        self.assertIsNotNone(residual)
        self.assertLess(np.std(residual[:480]), 0.006)  # no invented playback in the preroll
        self.assertIsNone(echo.residual(frames, 16000, 19, 8))
        self.assertIsNone(echo.residual([np.repeat(rng.uniform(-0.5, 0.5, 4800), 2)], 16000, 11, 8))
        self.assertIsNone(echo.residual([np.zeros(9000)], 16000, 11, 8))

    def test_removes_inverted_distorted_playback_even_with_an_unrelated_noise_window(self):
        rng = np.random.default_rng(17)
        reference = np.convolve(rng.normal(0, 0.25, RATE * 3), [0.5, 0.3, 0.2], mode='same')
        # A loud unrelated window must not make the original playback eligible for transcription.
        fragment = -0.4 * np.convolve(reference[4831:8831], [0.15, 0.7, 0.15], mode='same')
        noise = np.r_[rng.normal(0, 0.003, len(fragment)), rng.normal(0, 0.08, RATE // 4)]
        microphone = np.pad(fragment, (0, RATE // 4)) + noise
        residual = speech_residual(reference[:8831], microphone)
        self.assertLess(np.std(residual[8:3992] - noise[8:3992]), 0.0005)
        np.testing.assert_allclose(residual[-1992:], noise[-1992:], atol=0.001)

    def test_removes_a_quiet_word_after_a_drop_in_playback_gain(self):
        rng = np.random.default_rng(22)
        reference = rng.normal(0, 0.25, RATE * 3)
        fragment = reference[4800:9600].copy()
        fragment[3200:] *= 0.25
        noise = rng.normal(0, 0.003, len(fragment))
        residual = speech_residual(reference, fragment + noise)
        self.assertIsNotNone(residual)
        self.assertLess(np.std(residual[3200:] - noise[3200:]), 0.001)

        voice = np.zeros(len(fragment))
        voice[3200:] = 0.018 * np.sin(2 * np.pi * 173 * np.arange(1600) / RATE)
        with_voice = speech_residual(reference, fragment + noise + voice)
        np.testing.assert_allclose(with_voice[3200:], (noise + voice)[3200:], atol=0.011)
        self.assertLess(np.std((with_voice - noise - voice)[3200:]), 0.002)

    def test_preserves_quiet_signal_overlapping_playback_and_in_a_short_tail(self):
        rng = np.random.default_rng(31)
        reference = rng.normal(0, 0.25, RATE * 3)
        end = 8000
        fragment = reference[4000:end] * 0.4
        # An independent voiced signal 26 dB below the playback, spanning the overlap and a 100 ms tail.
        t = np.arange(1200) / RATE
        voice = 0.006 * np.sin(2 * np.pi * 170 * t) * np.sin(np.pi * t / t[-1])
        microphone = np.pad(fragment, (0, 800))
        microphone[-1200:] += voice
        residual = speech_residual(reference[:end], microphone)
        np.testing.assert_allclose(residual[-800:], voice[-800:], atol=0.0001)
        self.assertLess(np.std(residual[-1200:-800] - voice[:400]), 0.0002)

    def test_residual_requires_voice_but_counts_the_partial_last_frame(self):
        vad = Mock()
        vad.prob.return_value = 0.1
        self.assertIsNone(residual_voice(np.ones(512 * 8), vad, 512, 0.5))
        vad.prob.side_effect = [0.1] * 8 + [0.6] * 4
        audio = np.arange(512 * 11 + 17)
        np.testing.assert_array_equal(residual_voice(audio, vad, 512, 0.5), audio[512 * 4:])
        self.assertEqual(len(vad.prob.call_args.args[0]), 512)
