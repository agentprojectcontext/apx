import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from speech import Ears


def recognizer(text):
    model = Mock()
    model.transcribe.return_value = ([SimpleNamespace(text=text)], None)
    return model


class Dictation(unittest.TestCase):
    def setUp(self):
        self.ears = Ears('final', 'draft')
        self.make = Mock()
        models = patch.dict('sys.modules', {'faster_whisper': SimpleNamespace(WhisperModel=self.make)})
        models.start()
        self.addCleanup(models.stop)

    def test_reuses_metal_for_dictation_but_not_call_captions(self):
        gpu, cpu = recognizer('draft'), recognizer('call')
        self.make.side_effect = [gpu, cpu]
        for _ in range(2):
            self.assertEqual(self.ears.partial(b'audio').result(), 'draft')
        self.make.assert_called_once_with('draft', device='mps', compute_type='float16', local_files_only=True)
        self.assertIsNone(gpu.transcribe.call_args.kwargs['language'])
        self.assertEqual(self.ears.partial(b'call', 'en', 'prompt').result(), 'call')
        self.assertEqual(cpu.transcribe.call_args.kwargs['initial_prompt'], 'prompt')

    def test_unsupported_backend_retries_same_audio_once_on_cpu(self):
        cpu = recognizer('hola')
        self.make.side_effect = [ValueError('unsupported device'), cpu]
        for _ in range(2):
            self.assertEqual(self.ears.partial(b'audio', 'es').result(), 'hola')
        self.assertEqual(self.make.call_count, 2)
        self.assertEqual(cpu.transcribe.call_args.kwargs['language'], 'es')

    def test_short_uncertain_preview_skips_decoding_and_recovers_with_more_speech(self):
        def unexpected():
            raise AssertionError('should not decode an uncertain draft')
            yield
        model = self.make.return_value
        model.transcribe.side_effect = [
            (unexpected(), SimpleNamespace(language='ta', language_probability=0.52)),
            ([SimpleNamespace(text='voy a probar')], SimpleNamespace(language='es', language_probability=0.72)),
            ([SimpleNamespace(text='hello')], SimpleNamespace(language='en', language_probability=0.97)),
        ]
        self.assertEqual(self.ears.partial(bytes(28000)).result(), '')
        self.assertEqual(self.ears.partial(bytes(43200)).result(), 'voy a probar')
        self.assertEqual(self.ears.partial(bytes(28000)).result(), 'hello')
        self.assertTrue(all(c.kwargs['language'] is None for c in model.transcribe.call_args_list))
        self.assertTrue(self.ears.metal_preview)

    def test_cpu_preserves_explicit_language_and_captions_even_at_low_confidence(self):
        model = self.make.return_value
        self.ears.metal_preview = False
        model.transcribe.return_value = ([SimpleNamespace(text='hola')], SimpleNamespace(language_probability=0.31))
        self.assertEqual(self.ears.partial(bytes(32000)).result(), '')
        self.assertEqual(self.ears.partial(bytes(32000), 'es').result(), 'hola')
        self.assertEqual(self.ears.partial(bytes(32000), None, 'call').result(), 'hola')

    def test_late_device_error_drops_the_incomplete_hypothesis(self):
        def broken():
            yield SimpleNamespace(text='stale')
            raise RuntimeError('device unavailable')
        gpu = recognizer('')
        gpu.transcribe.return_value = (broken(), None)
        self.make.side_effect = [gpu, recognizer('fresh')]
        self.assertEqual(self.ears.partial(b'audio').result(), 'fresh')
        self.assertFalse(self.ears.metal_preview)
