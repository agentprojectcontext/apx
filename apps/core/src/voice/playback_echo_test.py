import unittest

import numpy as np

from playback_echo import PlaybackEcho, RATE


class PlaybackEchoTest(unittest.TestCase):
    def test_rejects_a_fragment_of_the_question_but_not_another_speaker(self):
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
        self.assertTrue(echo.matches(frames, 16000, 11, 8))
        self.assertFalse(echo.matches(frames, 16000, 19, 8))
        speaker = np.repeat(rng.uniform(-0.5, 0.5, 4800), 2)
        self.assertFalse(echo.matches([speaker], 16000, 11, 8))
        self.assertFalse(echo.matches([np.zeros(9000)], 16000, 11, 8))
