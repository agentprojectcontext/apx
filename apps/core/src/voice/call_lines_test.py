"""Exercise spoken opening and closing paths without loading speech models."""
import asyncio
import concurrent.futures
import importlib.util
from pathlib import Path
import sys
import unittest
from unittest.mock import AsyncMock, MagicMock, Mock, patch


class CallLines(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        modules = {name: MagicMock() for name in ("numpy", "uvicorn", "fastapi", "fastapi.responses", "speech")}
        modules["speech"].FRAME = 512
        modules["speech"].SR_IN = 16000
        modules["speech"].SR_OUT = 24000
        spec = importlib.util.spec_from_file_location("call_lines_engine", Path(__file__).with_name("engine.py"))
        self.engine = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, modules):
            spec.loader.exec_module(self.engine)
        self.engine.speech = MagicMock()

    def call(self, **extra):
        call = self.engine.Call(Mock(), {
            "locale": "es-AR", "owner": "Little star", "agent": "Acme",
            "greeting": "¿Cómo andás, Little star?",
            "farewell": "Dale, Little star, hablamos.", **extra,
        })
        call.send = AsyncMock()
        call.say = AsyncMock()
        call.hang_up = AsyncMock()
        call.turn_end = Mock()
        call.echo = Mock(return_value=False)
        call.hinted = Mock(return_value=False)
        return call

    async def test_audio_markers_are_once_per_line_and_content_free(self):
        call = self.call()
        call.ws.send_bytes = AsyncMock()
        call.show = Mock()
        call.playback = Mock()
        for chunks, stage in (([b"ab", b"cd"], "audio_sent"), ([], "tts_empty")):
            call.send.reset_mock()
            await self.engine.Call.say(call, "private", ready=chunks)
            self.assertEqual([c.args[0] for c in call.send.await_args_list],
                             [{"type": "tts_start"}, {"type": stage}])

    async def test_transcribing_is_reported_while_final_words_are_pending(self):
        call = self.call(mode="quick")
        words = concurrent.futures.Future()
        task = asyncio.create_task(call.answer([words]))
        await asyncio.sleep(0)  # let answer reach its transcription await
        call.send.assert_awaited_once_with({"type": "state", "state": "transcribing"})
        self.assertFalse(task.done())
        words.set_result(("", None))
        await task
        self.assertEqual(call.send.await_args_list[-1].args[0], {"type": "state", "state": "listening"})

    async def test_final_words_reach_the_call_screen_even_without_a_partial_transcript(self):
        call = self.call(mode="quick")
        seen = []
        async def reply(text, heard):
            seen.extend(args.args[0] for args in call.send.await_args_list)
            await call.send({"type": "state", "state": "thinking"})
        call.reply = reply
        words = concurrent.futures.Future()
        words.set_result(("Revisá mis tareas de mañana", None))
        await call.answer([words])
        self.assertIn({"type": "partial", "text": "Revisá mis tareas de mañana"}, seen)
        frames = [args.args[0] for args in call.send.await_args_list]
        self.assertNotIn({"type": "partial", "text": ""}, frames)

    async def test_acknowledgement_after_a_greeting_is_not_an_accepted_request(self):
        call = self.call(mode="quick")
        await call.greet([b"audio"])
        call.reply = AsyncMock()
        words = concurrent.futures.Future()
        words.set_result(("ok", None))
        await call.answer([words])
        frames = [args.args[0] for args in call.send.await_args_list]
        self.assertIn({"type": "heard", "text": "ok", "accepted": False}, frames)
        call.reply.assert_not_awaited()

    async def test_canceling_a_greeting_finishes_its_speaking_turn(self):
        call = self.call(mode="quick")
        started = asyncio.Event()
        async def speaking(*_):
            started.set()
            await asyncio.Future()
        call.say = speaking
        task = asyncio.create_task(call.greet([b"audio"]))
        await asyncio.wait_for(started.wait(), 5)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        call.turn_end.assert_called_once_with()
        self.assertEqual(call.send.await_args_list[-1].args[0], {"type": "state", "state": "speaking"})
        call.reply = AsyncMock()
        words = concurrent.futures.Future()
        words.set_result(("ok", None))
        await call.answer([words])
        call.reply.assert_not_awaited()
        self.assertEqual(call.send.await_args_list[-1].args[0], {"type": "state", "state": "listening"})

    async def test_greeting_and_task_results_return_to_listening(self):
        call = self.call()
        await call.greet([b"audio"])
        self.assertEqual(call.send.await_args_list[-1].args[0], {"type": "state", "state": "listening"})
        call.send.reset_mock()
        await call.tell(1, "done", "Your tasks are ready.")
        self.assertEqual(call.send.await_args_list[-1].args[0], {"type": "state", "state": "listening"})

    async def test_an_interrupted_greeting_or_result_cannot_reset_a_new_turn(self):
        for operation in ("greet", "tell"):
            with self.subTest(operation=operation):
                call = self.call()
                async def interrupted(*_):
                    call.reply_task = object()
                    await call.send({"type": "state", "state": "transcribing"})
                call.say = interrupted
                if operation == "greet":
                    await call.greet([b"audio"])
                else:
                    await call.tell(1, "done", "Your tasks are ready.")
                self.assertEqual(call.send.await_args_list[-1].args[0], {"type": "state", "state": "transcribing"})

    async def test_closing_while_transcribing_does_not_emit_a_final_turn(self):
        call = self.call(mode="quick")
        words = concurrent.futures.Future()
        task = asyncio.create_task(call.answer([words]))
        await asyncio.sleep(0)
        call.closing = True
        words.set_result(("Please check my tasks", None))
        await task
        self.assertFalse(any(args.args[0]["type"] == "heard" for args in call.send.await_args_list))

    async def test_opening_and_direct_hangup_speak_the_core_lines(self):
        call = self.call()
        await call.greet([b"audio"])
        call.say.assert_awaited_once_with("¿Cómo andás, Little star?", [b"audio"])
        call.say.reset_mock()
        words = concurrent.futures.Future()
        words.set_result(("cortá", None))
        await call.answer([words])
        call.say.assert_awaited_once_with("Dale, Little star, hablamos.")
        call.hang_up.assert_awaited_once_with("goodbye")
        self.assertIn('exactly "Dale, Little star, hablamos."', call.system["content"])
        self.assertNotIn("two-word goodbye", call.system["content"])

    async def test_goodbyes_and_leaving_use_the_selected_closing_without_a_model(self):
        for heard in ("chau", "bye", "tengo que cortar", "me tengo que ir", "adiós", "eso es todo"):
            with self.subTest(heard=heard):
                call = self.call()
                call.reply = AsyncMock()
                words = concurrent.futures.Future()
                words.set_result((heard, None))
                await call.answer([words])
                call.say.assert_awaited_once_with("Dale, Little star, hablamos.")
                call.hang_up.assert_awaited_once_with("goodbye")
                call.reply.assert_not_awaited()

    async def test_selected_lines_reach_the_audio_socket(self):
        call = self.call()
        call.say = self.engine.Call.say.__get__(call)
        call.ws.send_bytes = AsyncMock()
        call.show = Mock()
        await call.greet([b"opening audio"])
        call.ws.send_bytes.assert_awaited_once_with(b"opening audio")
        call.ws.send_bytes.reset_mock()
        spoken = []

        def speak(text, lang, voice, emit, stop):
            spoken.append(text)
            emit(b"closing audio")
            done = concurrent.futures.Future()
            done.set_result(None)
            return done

        self.engine.speech.mouth.speak = speak
        words = concurrent.futures.Future()
        words.set_result(("chau", None))
        await call.answer([words])
        self.assertEqual(spoken, ["Dale, Little star, hablamos."])
        call.ws.send_bytes.assert_awaited_once_with(b"closing audio")
        call.hang_up.assert_awaited_once_with("goodbye")

    async def test_a_goodbye_word_inside_a_request_does_not_end_the_call(self):
        for heard in ("no, chau todavía no", "decile chau a Acme", "bye, what about tomorrow?"):
            with self.subTest(heard=heard):
                call = self.call()
                call.reply = AsyncMock()
                words = concurrent.futures.Future()
                words.set_result((heard, None))
                await call.answer([words])
                call.hang_up.assert_not_awaited()
                call.reply.assert_awaited_once()

    async def test_subminimum_noise_does_not_wait_for_speculative_transcription(self):
        call = self.call(mode="quick")
        call.hearing.send = call.send
        call.vad.prob.return_value = 1
        for _ in range(self.engine.START_FRAMES):
            await call.frame(Mock())
        call.vad.prob.return_value = 0
        self.engine.speech.turn.prob.return_value = 1
        final = concurrent.futures.Future()
        self.engine.speech.ears.final_after.reset_mock()
        self.engine.speech.ears.final_after.return_value = final
        while call.in_speech:
            await call.frame(Mock())
        self.engine.speech.ears.final_after.assert_not_called()
        await asyncio.wait_for(asyncio.gather(*call.hearing.tasks), 5)
        call.send.assert_any_await({"type": "hearing", "active": False})
        self.assertFalse(final.done())

    async def test_close_consumes_a_late_transcription_failure(self):
        import gc
        from hearing import Hearing
        loop = asyncio.get_running_loop()
        errors = []
        previous = loop.get_exception_handler()
        loop.set_exception_handler(lambda _loop, context: errors.append(context))
        try:
            hearing = Hearing(AsyncMock())
            final = concurrent.futures.Future()
            await hearing.start()
            hearing.finish([final])
            entered = asyncio.Event()
            loop.call_soon(entered.set)
            await asyncio.wait_for(entered.wait(), 5)
            tasks = list(hearing.tasks)
            hearing.close()
            await asyncio.wait_for(asyncio.gather(*tasks), 5)
            final.set_exception(RuntimeError("late transcription failure"))
            with self.assertRaisesRegex(RuntimeError, "late transcription failure"):
                await asyncio.wrap_future(final)
            tasks.clear()
            del hearing, final
            gc.collect()
            self.assertEqual(errors, [], "closing must observe errors from shielded transcription wrappers")
        finally:
            loop.set_exception_handler(previous)

    async def test_detected_speech_stays_active_until_the_final_transcription(self):
        call = self.call(mode="quick")
        # The helper is bound before the test replaces send.
        call.hearing.send = call.send
        call.vad.prob.return_value = 1
        call.reply = AsyncMock()
        for _ in range(self.engine.START_FRAMES):
            await call.frame(Mock())
        call.send.assert_awaited_with({"type": "hearing", "active": True})
        final = concurrent.futures.Future()
        self.engine.speech.ears.final_after.return_value = final
        call.speech_frames = 20
        call.seg_voiced = 20
        call.utt = [Mock()] * 20
        await call.commit()
        self.assertTrue(call.hearing.tasks)
        self.assertNotIn(unittest.mock.call({"type": "hearing", "active": False}), call.send.await_args_list)
        final.set_result(("¿Qué tengo hoy?", None))
        await asyncio.wait_for(asyncio.gather(*call.hearing.tasks, call.reply_task), 5)
        call.send.assert_any_await({"type": "heard", "text": "¿Qué tengo hoy?"})
        call.send.assert_any_await({"type": "hearing", "active": False})
        call.reply.assert_awaited_once()

    async def test_overlapping_transcriptions_and_noise_only_clear_activity_when_all_settle(self):
        from hearing import Hearing
        send = AsyncMock()
        hearing = Hearing(send)
        first, second = concurrent.futures.Future(), concurrent.futures.Future()
        await hearing.start()
        hearing.finish([first])
        first_tasks = list(hearing.tasks)
        await hearing.start()
        hearing.finish([second])
        first.set_exception(RuntimeError("transcription failed"))
        await asyncio.wait_for(asyncio.gather(*first_tasks), 5)
        self.assertEqual(hearing.count, 1)
        self.assertEqual(send.await_count, 1, "the other transcription is still active")
        second.set_result(("", None))
        await asyncio.wait_for(asyncio.gather(*hearing.tasks), 5)
        self.assertEqual(send.await_args_list, [
            unittest.mock.call({"type": "hearing", "active": True}),
            unittest.mock.call({"type": "hearing", "active": False}),
        ])
        await hearing.start()
        hearing.finish()
        await asyncio.wait_for(asyncio.gather(*hearing.tasks), 5)
        self.assertEqual(hearing.count, 0)

    async def test_cancelled_answer_does_not_release_pending_transcription_and_close_stops_notifications(self):
        from hearing import Hearing
        send = AsyncMock()
        hearing = Hearing(send)
        final = concurrent.futures.Future()
        await hearing.start()
        hearing.finish([final])
        entered = asyncio.Event()

        async def answer():
            entered.set()
            await asyncio.shield(asyncio.wrap_future(final))

        reply = asyncio.create_task(answer())
        await asyncio.wait_for(entered.wait(), 5)
        reply.cancel()
        await asyncio.gather(reply, return_exceptions=True)
        self.assertFalse(final.cancelled())
        self.assertEqual(hearing.count, 1)
        tasks = list(hearing.tasks)
        hearing.close()
        await asyncio.wait_for(asyncio.gather(*tasks), 5)
        final.set_result(("Another turn needs these words", None))
        self.assertEqual(send.await_args_list, [unittest.mock.call({"type": "hearing", "active": True})])

    async def test_slow_model_speaks_one_filler_then_an_answer_or_a_clear_failure(self):
        for error in (False, True):
            with self.subTest(error=error):
                call = self.call()
                filler_spoken = asyncio.Event()
                think_sent = asyncio.Event()
                frames = []

                async def send(frame):
                    frames.append(frame)
                    if frame["type"] == "think":
                        think_sent.set()

                async def say(text):
                    if text == self.engine.HOLD_ON[call.lang]:
                        filler_spoken.set()
                    return True

                call.send = AsyncMock(side_effect=send)
                call.say = AsyncMock(side_effect=say)
                words = concurrent.futures.Future()
                words.set_result(("Hola", None))
                with patch.object(self.engine, "HOLD_ON_S", 0):
                    answer = asyncio.create_task(call.answer([words]))
                    try:
                        await asyncio.wait_for(think_sent.wait(), 5)
                        await asyncio.wait_for(filler_spoken.wait(), 5)
                        n = next(f["id"] for f in frames if f["type"] == "think")
                        if not error:
                            call.thought({"type": "thought", "id": n, "text": "Hola, ¿cómo estás?"})
                        call.thought({"type": "thought_end", "id": n,
                                      **({"error": "the model did not answer"} if error else {})})
                        await asyncio.wait_for(answer, 5)
                    finally:
                        answer.cancel()
                        await asyncio.gather(answer, return_exceptions=True)
                spoken = [a.args[0] for a in call.say.await_args_list]
                self.assertEqual(spoken, [self.engine.HOLD_ON[call.lang],
                                          self.engine.FAILED[call.lang] if error else "Hola, ¿cómo estás?"])
                self.assertEqual(sum(f["type"] == "hold_on" for f in frames), 1)
                self.assertEqual(sum(f["type"] == "think" for f in frames), 1)
                self.assertEqual(sum(f["type"] == "heard" for f in frames), 1)
                self.assertEqual(call.thoughts, {})
                self.assertEqual(frames[-1], {"type": "state", "state": "listening"})

    async def test_interrupting_a_pending_model_closes_it_without_another_filler(self):
        call = self.call()
        started, stopped = asyncio.Event(), asyncio.Event()
        frames = []

        async def send(frame):
            frames.append(frame)
            if frame["type"] == "think":
                started.set()
            elif frame["type"] == "think_stop":
                stopped.set()

        call.send = AsyncMock(side_effect=send)
        task = asyncio.create_task(call.reply("Hola", "Hola"))
        await asyncio.wait_for(started.wait(), 5)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        await asyncio.wait_for(stopped.wait(), 5)
        self.assertEqual(call.thoughts, {})
        self.assertEqual(call.carry, "Hola")
        self.assertEqual(call.history, [])
        call.say.assert_not_awaited()
        self.assertEqual(sum(f["type"] == "think_stop" for f in frames), 1)

    async def test_preplayed_greeting_is_not_spoken_again(self):
        call = self.call(greeted="1")
        await call.greet([b"audio"])
        call.say.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
