"""Call speech routing without a microphone, models, or outside services."""
import asyncio
import concurrent.futures
import time
import unittest
from collections import deque
from unittest.mock import AsyncMock, MagicMock, Mock, patch

from call_words import without_loop


class App:
    def __init__(self, **_):
        pass

    def route(self, _):
        return lambda fn: fn

    on_event = get = post = websocket = route


with patch.dict("sys.modules", {
    "fastapi": Mock(FastAPI=App),
    "fastapi.responses": Mock(),
    "numpy": Mock(),
    "uvicorn": Mock(),
    "speech": Mock(FRAME=512, SR_IN=16000, SR_OUT=24000, Speech=MagicMock()),
}):
    import engine
    from engine import Call


class SpokenQuestions(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.call = Call.__new__(Call)
        self.call.closing = self.call.ending = False
        self.call.reply_task = None
        self.call.greeting = "Hello."
        self.call.lang = "en"
        self.call.owner = "The owner"
        self.call.system = {"role": "system", "content": "Call test"}
        self.call.style = "en"
        self.call.gender = "female"
        self.call.quick = True
        self.call.tasks = {1: ("Do the first step", 0)}
        self.call.news = deque()
        self.call.question = None
        self.call.utterance_input = None
        self.call.playing_until = 0
        self.call.in_speech = False
        self.call.history = []
        self.call.send = AsyncMock()
        self.call.say = AsyncMock(return_value=True)
        self.call.turn_end = Mock()

    def test_a_transcription_loop_does_not_erase_the_request_or_short_emphasis(self):
        clean = "Sí, sí. Prelavado y después Automático."
        noise = "c'est, " * 12
        self.assertEqual(without_loop(clean + " " + noise), clean)
        self.assertEqual(without_loop(noise), "")
        self.assertEqual(without_loop(clean), clean)
        self.assertEqual(without_loop(clean + " " + "a se hiru n'aa " * 7), clean)

    async def test_only_a_spoken_question_can_route_original_words(self):
        async def think(_):
            yield "[[answer: 1]]"

        self.call.think = think
        await self.call.tell(1, "question", "Which program first?", input_id="card-1")
        self.call.say.assert_awaited_once_with("Which program first?")
        self.call.send.assert_any_await({"type": "question_read", "n": 1, "input": "card-1"})
        await self.call.reply("Prewash first.", "Prewash first.")
        self.call.send.assert_any_await({"type": "answer", "n": 1, "input": "card-1", "heard": "Prewash first."})
        self.assertEqual(self.call.question, (1, "card-1"))
        self.call.say.assert_awaited_once()

    async def test_a_spoken_choice_is_not_discarded_as_echo_of_the_question(self):
        self.call.hinted = Mock(return_value=False)
        self.call.said = deque([(set("prewash or automatic".split()), time.monotonic())])
        self.call.question = (1, "card-1")
        self.call.carry = ""
        self.call.history = [{"role": "assistant", "content": "Prewash or Automatic?"}]
        self.call.reply = AsyncMock()
        choice = concurrent.futures.Future()
        choice.set_result(("Prewash",))
        await self.call.answer([choice])
        self.call.send.assert_any_await({"type": "heard", "text": "Prewash"})
        self.call.reply.assert_awaited_once_with("Prewash", "Prewash")

    async def test_a_short_acknowledgement_answers_the_pending_question_without_becoming_a_cancel(self):
        self.call.hinted = Mock(return_value=False)
        self.call.said = deque()
        self.call.question = (1, "card-1")
        self.call.carry = ""
        self.call.history = [{"role": "assistant", "content": "Is the fictitious step ready?"}]
        self.call.reply = AsyncMock()
        choice = concurrent.futures.Future()
        choice.set_result(("Done.",))
        await self.call.answer([choice])
        self.call.send.assert_any_await({"type": "heard", "text": "Done."})
        self.call.reply.assert_awaited_once_with("Done.", "Done.")
        self.assertEqual(self.call.question, (1, "card-1"))

    async def test_short_answers_to_a_multi_sentence_clarification_are_not_acknowledgements(self):
        self.call.tasks = {}
        self.call.hinted = Mock(return_value=False)
        self.call.said = deque()
        self.call.carry = ""
        self.call.history = [{"role": "assistant", "content": "Should I check it? Say yes or no."}]
        self.call.reply = AsyncMock()
        for text in ("Yes.", "Done.", "Sí.", "Listo."):
            self.call.send.reset_mock()
            self.call.reply.reset_mock()
            choice = concurrent.futures.Future()
            choice.set_result((text,))
            await self.call.answer([choice])
            self.call.send.assert_any_await({"type": "heard", "text": text})
            self.call.reply.assert_awaited_once_with(text, text)
        self.assertIsNone(self.call.question)

    async def test_the_microphones_echo_is_not_an_owner_answer(self):
        self.call.hinted = Mock(return_value=False)
        self.call.said = deque([(set("which program first".split()), time.monotonic())])
        self.call.question = (1, "card-1")
        self.call.reply = AsyncMock()
        echoed = concurrent.futures.Future()
        echoed.set_result(("Which program first?",))
        await self.call.answer([echoed])
        self.call.reply.assert_not_called()
        self.assertFalse(any(c.args[0]["type"] == "heard" for c in self.call.send.await_args_list))
        self.assertEqual(self.call.question, (1, "card-1"))

    async def test_echo_pcm_closes_hearing_without_dispatching_a_spoken_choice(self):
        self.call.question = (1, "card-1")
        self.call.utt = [object()]
        self.call.seg = 0
        self.call.seg_voiced = self.call.speech_frames = 30
        self.call.pieces = []
        self.call.barged = False
        self.call.preroll = deque()
        self.call.playback = Mock()
        self.call.playback.residual.return_value = []  # playback aligned; no speech left to transcribe
        self.call.hearing = Mock()
        self.call.stt = concurrent.futures.Future()
        self.call.stt.set_result(("Ready",))
        self.call.answer = AsyncMock()
        with patch.object(engine, "speech"), patch.object(engine, "residual_voice", return_value=None):
            await self.call.commit()
        self.call.hearing.finish.assert_called_once()
        self.call.send.assert_any_await({"type": "state", "state": "listening"})
        self.call.answer.assert_not_called()
        self.assertEqual(self.call.question, (1, "card-1"))

    async def test_a_mixed_turn_transcribes_only_the_residual_not_the_raw_echo(self):
        self.call.question = (1, "card-1")
        self.call.utt = [object()] * 30
        self.call.seg = 15
        self.call.seg_voiced = 15
        self.call.speech_frames = 30
        self.call.barged = False
        self.call.preroll = deque()
        self.call.playback = Mock()
        residual = object()
        self.call.playback.residual.return_value = residual
        self.call.hearing = Mock()
        self.call.hint = ""
        self.call.reply_task = None
        self.call.speaking = Mock(return_value=False)
        raw, clean = concurrent.futures.Future(), concurrent.futures.Future()
        raw.set_result(("Ready",))
        clean.set_result(("Not yet",))
        self.call.stt = raw
        self.call.pieces = [([], raw)]
        self.call.answer = AsyncMock()
        with patch.object(engine, "speech") as speech, patch.object(engine, "residual_voice", return_value=residual):
            speech.ears.final_after.return_value = clean
            await self.call.commit()
            await self.call.reply_task
            speech.ears.final_after.assert_called_once_with(residual, "en", "", [])
        self.call.answer.assert_awaited_once_with([clean], False, None)

    async def test_joining_words_keeps_the_earliest_capture_boundary(self):
        first, last = concurrent.futures.Future(), concurrent.futures.Future()
        first.set_result(("Earlier words",))
        last.set_result(("and more",))
        self.call.unheard, self.call.unheard_input = [first], None
        self.call.utterance_input = "card-1"
        self.call.answered = False
        self.call.utt = [object()] * 30
        self.call.seg = 0
        self.call.seg_voiced = self.call.speech_frames = 30
        self.call.pieces = []
        self.call.barged = False
        self.call.preroll = deque()
        self.call.hearing = Mock()
        self.call.speaking = Mock(return_value=False)
        self.call.stt = last
        self.call.answer = AsyncMock()
        pending = asyncio.get_running_loop().create_future()
        self.call.reply_task = pending
        with patch.object(engine, "speech"):
            await self.call.commit()
        await self.call.reply_task
        self.assertTrue(pending.cancelled())
        self.call.answer.assert_awaited_once_with([first, last], True, None)

    async def test_question_arming_between_vad_frames_cannot_relabel_started_audio(self):
        self.call.run = 0
        self.call.preroll = deque()
        self.call.vad = Mock()
        self.call.vad.prob.return_value = 1
        self.call.speaking = Mock(return_value=False)
        self.call.hearing = Mock(start=AsyncMock())
        await self.call.frame(object())
        self.call.question = (1, "card-1")
        for _ in range(engine.START_FRAMES - 1):
            await self.call.frame(object())
        self.assertTrue(self.call.in_speech)
        self.assertIsNone(self.call.utterance_input)
        self.call.in_speech, self.call.run = False, 0
        await self.call.frame(object())
        self.assertEqual(self.call.utterance_input, "card-1")

    async def test_pending_transcription_keeps_the_question_present_when_audio_started(self):
        for captured in (None, "previous-card", "card-1"):
            self.call.question = None
            self.call.utterance_input = captured
            self.call.utt = [object()] * 30
            self.call.seg = 0
            self.call.seg_voiced = self.call.speech_frames = 30
            self.call.pieces = []
            self.call.barged = False
            self.call.preroll = deque()
            self.call.hearing = Mock()
            self.call.hint = ""
            self.call.reply_task = None
            self.call.speaking = Mock(return_value=True)
            self.call.echo = self.call.hinted = Mock(return_value=False)
            self.call.barge_in = Mock()
            self.call.reply = AsyncMock()
            self.call.said = deque()
            self.call.carry = ""
            final = concurrent.futures.Future()
            self.call.stt = final
            heard = asyncio.Event()
            frames = []

            async def send(frame):
                frames.append(frame)
                if frame["type"] == "heard":
                    heard.set()

            self.call.send = send
            with patch.object(engine, "speech"):
                await self.call.commit()
            await self.call.tell(1, "question", "Which program first?", input_id="card-1")
            final.set_result(("Prewash",))
            await asyncio.wait_for(heard.wait(), 2)
            await self.call.reply_task
            transcript = next(f for f in frames if f["type"] == "heard")
            self.assertEqual(transcript.get("input"), captured)
            self.assertTrue(any(f["type"] == "question_read" for f in frames))

    async def test_overlapping_speech_cannot_arm_the_question(self):
        self.call.in_speech = True
        await self.call.tell(1, "question", "Which program first?", input_id="card-1")
        self.assertIsNone(self.call.question)
        self.assertFalse(any(c.args[0]["type"] == "question_read" for c in self.call.send.await_args_list))
        self.assertEqual(self.call.news[0][:2], (1, "app"))

    async def test_interrupting_playback_does_not_arm_the_question(self):
        audio_sent = asyncio.Event()

        async def say(_):
            audio_sent.set()
            return True

        self.call.say = say
        self.call.playing_until = float("inf")
        playing = asyncio.create_task(self.call.tell(1, "question", "Which program first?", input_id="cut"))
        await asyncio.wait_for(audio_sent.wait(), 2)
        playing.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await playing
        self.assertIsNone(self.call.question)
        self.assertEqual(self.call.news[0][:2], (1, "app"))
        self.assertIn("cut off", self.call.news[0][2])
        self.assertFalse(any(c.args[0]["type"] == "question_read" for c in self.call.send.await_args_list))

    async def test_visual_notice_and_unspoken_question_do_not_arm_an_answer(self):
        await self.call.tell(1, "app", "Open the card in this request.", input_id="ignored")
        self.assertIsNone(self.call.question)
        self.call.say.return_value = False
        await self.call.tell(1, "question", "Which program first?", input_id="no-audio")
        self.assertIsNone(self.call.question)
        self.assertFalse(any(c.args[0]["type"] == "question_read" for c in self.call.send.await_args_list))


if __name__ == "__main__":
    unittest.main()
