# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "fastapi>=0.115",
#   "uvicorn[standard]>=0.32",
#   "numpy>=1.26",
#   "onnxruntime>=1.19",
#   "huggingface_hub>=0.26",
#   "transformers>=5.0.0rc1",
#   "mlx-whisper>=0.4",
#   "mlx-audio==0.5.0",
#   "faster-whisper>=1.1",
#   "soundfile>=0.12",
# ]
# ///
"""APX's own voice (services/voice-engine.ts starts it): calls, voice notes and transcription on this Mac.

A call (transport/voice-call.ts relays it): it hears the owner, answers through the core's model ("think" frames: the
core runs the model the owner chose) and speaks with one of APX's voices. What needs real work it asks the core for
([[task: …]] → an "ask" frame); the core runs the agent called and sends the answer back as a "result" frame, read to
the owner as soon as nobody is talking.

Up from the core: binary 16 kHz mono PCM16, and JSON {"type": "result", n, state, text} or {"type": "thought", id,
text} / {"type": "thought_end", id, error?}. Down to the core: binary 24 kHz mono PCM16, and JSON frames: heard,
said, turn_end, ask (written in the call's thread), think (a model call), partial, interrupted, state, ready, end.

Also: POST /speech {text, voice, lang} → WAV (an agent's voice note), POST /transcribe?lang= <audio bytes> → {text},
and `--prefetch`, which only downloads the models, printing {"received", "total"} lines.
"""
import argparse
import asyncio
import contextlib
import hmac
import json
import os
import sys
import threading
import time
from collections import deque

BORN = time.monotonic()  # how long the engine takes to start is part of the wait a call shows

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402
import uvicorn  # noqa: E402
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect  # noqa: E402
from fastapi.responses import JSONResponse, Response  # noqa: E402

import speech as parts  # noqa: E402
from speech import FRAME, SR_IN, SR_OUT, Speech  # noqa: E402
from hearing import Hearing  # noqa: E402
from playback_echo import PlaybackEcho, residual_voice  # noqa: E402

if os.environ.get("VOICE_SERVICES") == "1":
    from remote_speech import Speech

SECRET = os.environ.get("VOICE_SECRET", "")
OWNER = os.environ.get("VOICE_OWNER", "")

# Turn taking, in 32 ms frames.
VAD_ON, VAD_ON_SPEAKING = 0.5, 0.8  # higher while the voice speaks: what leaks past echo cancelling is not the owner
START_FRAMES, BARGE_FRAMES = 3, 6
EARLY_STT_MS, TURN_CHECK_MS, TURN_MAX_MS = 64, 160, 900
MIN_SPEECH_MS, PARTIAL_EVERY_S = 250, 0.7
PIECE_MIN_S = 2.0  # a mid-thought pause after this much speech hears that piece with the good model meanwhile
REST_ALONE_S = 1.5  # a last bit shorter than this is heard together with the piece before it
FRAME_MS = FRAME / SR_IN * 1000
QUIET_BEFORE_NEWS_S = 0.8

from call_words import (  # noqa: E402
    call_style, clean, interrupted_question, result_note, result_words, without_loop,
    ACCENT, ACK, BYE_HEARD, ECHO_S, END, FAILED, HISTORY,
    HOLD_ON, HOLD_ON_S, LEAVING, NOISE, PROMPT, QUICK, QUICK_BYE,
    ANSWER, QUICK_CONFUSED, SENTENCE_END, SKIP, STT_HINT, TASK, TONGUE, WORD, closing_request,
)

speech: Speech | None = None
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def allowed(secret):
    return bool(SECRET) and hmac.compare_digest(secret or "", SECRET)


async def sentences(stream):
    """The reply sentence by sentence as it streams; a sentence holding an unclosed tag waits for its end."""
    buf = ""
    async with contextlib.aclosing(stream) as pieces:  # closing this closes the model's stream too
        async for piece in pieces:
            buf += piece
            while True:
                m = SENTENCE_END.search(buf)
                if not m or ("[[" in buf[:m.end()] and "]]" not in buf[:m.end()]):
                    break
                out, buf = buf[:m.end()].strip(), buf[m.end():]
                if out:
                    yield out
    if buf.strip():
        yield buf.strip()


def ends_call(heard, said):
    """A short goodbye ends the call; a longer one, or "I have to go", once the voice said goodbye back."""
    if BYE_HEARD.search(heard) and len(heard.split()) <= 8:
        return True
    return bool((BYE_HEARD.search(heard) or LEAVING.search(heard)) and BYE_HEARD.search(said))


from loading import load_for_call  # noqa: E402

started_in = None


async def keep_speech_warm():
    while True:
        await asyncio.sleep(10)
        if speech and time.monotonic() - speech.last_use > 30:
            await asyncio.to_thread(speech.warm)


async def follow_core():
    """The core that started this engine is gone (it crashed or was killed): leave too, freeing the GPU."""
    pid = int(os.environ.get("VOICE_PARENT_PID") or 0)
    while pid:
        await asyncio.sleep(2)
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            print("[voice] the core is gone, stopping", flush=True)
            os._exit(0)
        except PermissionError:
            pass


@app.on_event("startup")
async def startup():
    global speech, started_in
    asyncio.create_task(follow_core())
    speech = Speech()
    asyncio.create_task(keep_speech_warm())
    started_in = time.monotonic() - BORN
    print("[voice] ready", flush=True)


@app.get("/health")
async def health(request: Request):
    if not allowed(request.headers.get("x-voice-secret")):
        return JSONResponse({"ok": False}, status_code=403)
    return {"ok": speech is not None, **(speech.loaded() if speech else {})}


@app.post("/prepare")
async def prepare(request: Request):
    """The call card opened: what a call uses loads now, so the call begins at once."""
    if not allowed(request.headers.get("x-voice-secret")):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    asyncio.create_task(asyncio.to_thread(speech.for_call))
    return {"ok": True}


@app.post("/speech")
async def speak(request: Request):
    """One line in one of APX's voices, as a WAV: an agent's voice note."""
    if not allowed(request.headers.get("x-voice-secret")):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    body = await request.json()
    text = clean(str(body.get("text") or ""))[:4000]
    if not text:
        return JSONResponse({"error": "no text"}, status_code=400)
    voice = speech.voice(str(body.get("voice") or "es-AR-female"))
    lang = "en" if voice.startswith("en") else "es"
    out = []
    await asyncio.to_thread(lambda: speech.mouth.speak(text, lang, voice, out.append, threading.Event()).result())
    speech.last_use = time.monotonic()
    pcm = b"".join(out)
    return Response(parts.wav(pcm, SR_OUT), media_type="audio/wav")


@app.post("/transcribe")
async def transcribe(request: Request):
    """What a recording says (16 kHz mono PCM16, decoded by the core): a voice note the owner sent. `draft=1` hears it
    with the small CPU whisper instead, for words shown while it still records: it never waits behind the good one."""
    if not allowed(request.headers.get("x-voice-secret")):
        return JSONResponse({"error": "forbidden"}, status_code=403)
    data = await request.body()
    pcm = np.frombuffer(data[: len(data) // 2 * 2], dtype=np.int16).astype(np.float32) / 32768
    lang = request.query_params.get("lang") or None
    ears = await asyncio.to_thread(lambda: speech.ears)  # loading it never holds the event loop
    if request.query_params.get("draft") == "1":
        text, heard = await asyncio.wrap_future(ears.partial(pcm, lang, None)), lang
    else:
        text, heard = await asyncio.wrap_future(ears.final(pcm, lang, None))
    speech.last_use = time.monotonic()
    return {"text": text, "language": heard}


# ---- one call ----

def greeting_audio(q):
    """The greeting (its words come from the core), spoken in the call's voice before the call is answered. None when
    the device already played it: the call listens at once."""
    if q.get("greeted") == "1" or not q.get("greeting"):
        return []
    locale, lang, _ = call_style(q)
    voice = speech.voice(f"{locale}-{'male' if q.get('voice') == 'male' else 'female'}")
    out = []
    speech.mouth.speak(q["greeting"], lang, voice, out.append, threading.Event()).result()
    return out


class Call:
    def __init__(self, ws, q):
        self.ws, self.owner, self.name = ws, q.get("owner", ""), q.get("agent") or "APX"
        self.locale, self.lang, self.style = call_style(q)
        self.hint = STT_HINT.format(names=q.get("names") or self.name)
        self.gender = "male" if q.get("voice") == "male" else "female"
        self.voice = speech.voice(f"{self.locale}-{self.gender}")
        self.vad = speech.vad.stream()
        owner = self.owner or "the owner"
        self.quick = q.get("mode") == "quick"
        self.greeting, self.greeted = q.get("greeting") or "", q.get("greeted") == "1"
        self.farewell = q.get("farewell") or QUICK_BYE[self.lang]
        self.system = {"role": "system", "content": PROMPT.format(
            name=self.name, owner=owner, farewell=self.farewell, accent=ACCENT[self.style],
            who=q.get("who") or f"{owner}'s personal assistant in APX",
            reach=q.get("reach") or f"{owner}'s projects, agents, memory, mail, calendar, web and tools")
            + (QUICK.format(owner=owner, confused=q.get("confused") or QUICK_CONFUSED[self.lang]) if self.quick else "")}
        self.ending = False
        self.closing = False  # the core ended a quick request: its last line plays, nothing more is heard
        self.thoughts, self.thought_n = {}, 0
        self.answered = False  # the voice began answering what is in `unheard`
        self.pieces, self.seg, self.seg_voiced = [], 0, 0  # what is heard of the words being said, where the rest begins
        self.said = deque(maxlen=6)  # (words, when it finished) of the voice's last lines
        self.playback = PlaybackEcho()
        self.shown = None  # the last step of the chain that shows lines' words as their audio plays
        self.lines = []  # the lines still being shown, cut by an interruption
        self.history, self.tasks, self.news = [], {}, deque()
        self.question = None
        self.pending = np.zeros(0, dtype=np.float32)
        self.preroll, self.utt = deque(maxlen=8), []
        self.in_speech, self.run, self.silence, self.speech_frames = False, 0, 0, 0
        self.stt, self.checked, self.barged, self.partial_at, self.partial_task = None, False, False, 0.0, None
        self.reply_task, self.stop = None, threading.Event()
        self.playing_until, self.last_voice = 0.0, time.monotonic()
        self.n, self.unheard, self.carry = 0, [], ""
        self.hearing = Hearing(self.send)

    async def send(self, frame):
        await self.ws.send_text(json.dumps(frame, ensure_ascii=False))

    def speaking(self):
        """Audio of the voice still playing at the owner's end (what an interruption cuts)."""
        return time.monotonic() < self.playing_until

    def busy(self):
        """Answering or speaking: news waits for it."""
        return (self.reply_task and not self.reply_task.done()) or self.speaking()

    def then(self, step):
        """Runs `step` after what is being shown: words and turn ends reach the chat in the order they are heard."""
        prev = self.shown

        async def run():
            if prev:
                try:
                    await prev
                except BaseException:
                    pass
            try:
                await step()
            except Exception as e:
                print(f"[voice] show: {e!r}", flush=True)

        self.shown = asyncio.create_task(run())
        return self.shown

    def show(self, text, start, line):
        """A line's words, shown as its audio plays at the owner's end; its end is known once it is made."""
        words = text.split()

        async def step():
            shown = 0
            while not line["cut"]:
                now, end = time.monotonic(), line["end"]
                guess = end or start + max(0.5, len(text) * 0.065)
                n = len(words) if end and now >= end else int(len(words) * min(0.95, max(0, now - start) / (guess - start)))
                if n > shown:
                    shown = n
                    await self.send({"type": "saying", "text": " ".join(words[:n])})
                if end and now >= end:
                    break
                await asyncio.sleep(0.12)
            self.lines = [x for x in self.lines if x is not line]
            said = text if not line["cut"] else " ".join(words[:shown])
            if said:
                await self.send({"type": "said", "text": said})

        self.lines.append(line)
        return self.then(step)

    async def say(self, text, ready=None):
        """Speaks one line: its audio goes down as it is made (or as `ready` holds it), its words show as it plays."""
        loop, q = asyncio.get_running_loop(), asyncio.Queue()
        self.stop = threading.Event()
        if ready is not None:
            for b in [*ready, None]:
                q.put_nowait(b)
        else:
            fut = speech.mouth.speak(text, self.lang, self.voice, lambda b: loop.call_soon_threadsafe(q.put_nowait, b),
                                     self.stop)
            fut.add_done_callback(lambda _: loop.call_soon_threadsafe(q.put_nowait, None))
        line = {"end": None, "cut": False}
        started = False
        try:
            while (b := await q.get()) is not None:
                now = time.monotonic()
                if not started:
                    started = True
                    self.show(text, max(now, self.playing_until), line)
                self.playing_until = max(now, self.playing_until) + len(b) / 2 / SR_OUT
                self.playback.record(b, SR_OUT, self.playing_until)
                await self.ws.send_bytes(b)
        finally:
            self.stop.set()
            speech.last_use = time.monotonic()
            line["end"] = self.playing_until
            self.said.append((set(WORD.findall(text.lower())), self.playing_until))
        return started

    def turn_end(self):
        """The turn ends in the chat once its last words showed."""
        return self.then(lambda: self.send({"type": "turn_end"}))

    def hinted(self, heard):
        """Whisper wrote its glossary back over silence."""
        words = WORD.findall(heard.lower())
        return bool(words) and all(w in self.hint.lower() for w in words)

    def echo(self, heard):
        """The microphone picked up the voice itself (speakers, no headphones): nearly every word heard was just said."""
        words = WORD.findall(heard.lower())
        if not words:
            return False
        now = time.monotonic()
        for said, until in self.said:
            if self.question and time.monotonic() >= until and set(words) < said:
                continue
            if now - until < ECHO_S and sum(w in said for w in words) >= max(1, round(len(words) * 0.75)):
                return True
        return False

    def note(self):
        running = [f'- task {n} "{t}": running for {int(time.monotonic() - s)} s, no answer yet (never guess it)'
                   for n, (t, s) in self.tasks.items()]
        tasks = "Background tasks:\n" + "\n".join(running) if running else "No background tasks."
        tongue = TONGUE[self.style]
        question = f" Spoken question awaiting an answer for request {self.question[0]}." if self.question else ""
        return f"(Note. Call language: {tongue}. Your voice: {self.gender}. {tasks}{question})"

    async def think(self, messages):
        """The reply as the core's model streams it: the core runs the model the owner chose for calls."""
        self.thought_n += 1
        k, q = self.thought_n, asyncio.Queue()
        self.thoughts[k] = q
        ended = False
        try:
            await self.send({"type": "think", "id": k, "messages": messages})
            while True:
                kind, text = await q.get()
                if kind == "end":
                    ended = True
                    if text:
                        raise RuntimeError(text)
                    return
                yield text
        finally:
            self.thoughts.pop(k, None)
            if not ended:  # a reply cut short (the owner went on) stops its model call too
                asyncio.ensure_future(self.send({"type": "think_stop", "id": k}))

    def thought(self, f):
        q = self.thoughts.get(int(f.get("id") or 0))
        if q:
            q.put_nowait(("end", f.get("error") or "") if f["type"] == "thought_end" else ("text", f.get("text", "")))

    async def greet(self, audio):
        line = self.greeting
        if line:
            self.history.append({"role": "assistant", "content": line})
        if self.greeted or not line or not audio:  # the device said it already: what was said meanwhile is heard next
            await self.send({"type": "state", "state": "listening"})
            return
        await self.send({"type": "state", "state": "speaking"})
        await self.say(line, audio)  # made while the call loaded: it plays as soon as the call is answered
        self.turn_end()

    async def reply(self, text, heard):
        self.history.append({"role": "user", "content": f"{text}\n{self.note()}"})
        # A long call keeps its last exchanges: the whole history is sent again with every reply.
        self.history = self.history[-HISTORY:]
        messages = [self.system, *self.history]
        await self.send({"type": "state", "state": "thinking"})
        spoken, skipped, hang_up, routed = [], False, False, False
        self.carry = ""
        holding = {"speaking": False}
        filler = asyncio.create_task(self.hold_on(holding))

        async def settle_filler():  # a line already being said ends; one not begun never is
            if not filler.done():
                await filler if holding["speaking"] else filler.cancel()

        try:
            # Closed right away when the reply is cut, so the core stops the model call at once.
            async with contextlib.aclosing(sentences(self.think(messages))) as lines:
                async for raw in lines:
                    if SKIP.search(raw):
                        skipped, raw = True, SKIP.sub("", raw)
                    if END.search(raw):
                        hang_up, raw = True, END.sub("", raw)
                    answer = ANSWER.search(raw)
                    if answer:
                        n = int(answer.group(1))
                        if not routed and self.question and n == self.question[0]:
                            routed = True
                            await self.send({"type": "answer", "n": n, "input": self.question[1], "heard": heard})
                        skipped = True
                        continue
                    task = TASK.search(raw)
                    if task and not routed:
                        routed = True
                        self.n += 1
                        self.tasks[self.n] = (task.group(1).strip(), time.monotonic())
                        await self.send({"type": "ask", "n": self.n, "task": task.group(1).strip()})
                    line = clean(TASK.sub("", raw))
                    if not line:
                        continue
                    await settle_filler()
                    if not spoken:
                        await self.send({"type": "state", "state": "speaking"})
                    await self.say(line)
                    spoken.append(line)
                    self.answered = True
        except asyncio.CancelledError:
            filler.cancel()
            if not spoken:  # the owner went on before a word was said: their words join the next turn
                self.history.pop()
                self.carry = text
                raise
            self.history.append({"role": "assistant", "content": " ".join(spoken) + " …"})
            raise
        except Exception:
            filler.cancel()  # a reply that failed says so once, with no "give me a second" after it
            raise
        else:
            await settle_filler()
            said = " ".join(spoken)
            self.history.append({"role": "assistant", "content": said or ("[[skip]]" if skipped else "…")})
        finally:
            self.turn_end()
        said = " ".join(spoken).strip()
        # A quick request goes on after an answer: the core ends it (the owner's goodbye, silence, confusion).
        if hang_up or (not self.quick and spoken and ends_call(heard, said)):
            await self.hang_up("goodbye")

    def finish(self, reason, text):
        """The core ended a quick request: the voice stops, says its last line (if any) and hangs up."""
        if self.closing or self.ending:
            return
        self.closing = True
        self.barge_in()
        self.news.clear()

        async def run():
            if text:
                await self.send({"type": "state", "state": "speaking"})
                await self.say(text)
                self.turn_end()
            await self.hang_up(reason)

        self.reply_task = asyncio.create_task(run())

    async def hang_up(self, reason):
        """Ends the call once the voice's last line played at the owner's end."""
        if self.ending:
            return
        self.ending = True
        await asyncio.sleep(max(0.0, self.playing_until - time.monotonic()) + 0.4)
        await self.send({"type": "end", "reason": reason})

    async def hold_on(self, holding):
        await asyncio.sleep(HOLD_ON_S)
        holding["speaking"] = True
        await self.send({"type": "state", "state": "speaking"})
        await self.say(HOLD_ON[self.lang])

    async def tell(self, n, state, text, by="", input_id=""):
        """A task's answer, read as it came: no model in between, so nothing waits and nothing is made up."""
        # "working": the agent handed it on and says so; the task stays running until its result comes.
        if self.question and self.question[0] == n:
            self.question = None
        task = (self.tasks.get(n) if state in ("working", "question", "app") else self.tasks.pop(n, None)) or ("", 0)
        task = task[0]
        answer = clean(text)
        lines = result_words(self.lang, state, answer, by)
        spoken = []
        try:
            await self.send({"type": "state", "state": "speaking"})
            for line in lines:
                if await self.say(line):
                    spoken.append(line)
            if state == "question" and input_id:
                await asyncio.sleep(max(0, self.playing_until - time.monotonic()))
                if answer and len(spoken) == len(lines) and not self.in_speech:
                    self.question = (n, input_id)
                    await self.send({"type": "question_read", "n": n, "input": input_id})
                else:
                    self.news.appendleft((n, *interrupted_question(self.lang), "", ""))
        except asyncio.CancelledError:
            if state == "question" and input_id:
                self.news.appendleft((n, *interrupted_question(self.lang), "", ""))
            raise
        finally:
            self.history.append({"role": "user", "content": result_note(self.owner, n, task, state, answer)})
            self.history.append({"role": "assistant", "content": " ".join(spoken) or "…"})
            self.turn_end()

    def maybe_tell(self):
        if not self.news or self.closing or self.in_speech or self.busy() or time.monotonic() - self.last_voice < QUIET_BEFORE_NEWS_S:
            return
        self.reply_task = asyncio.create_task(self.tell(*self.news.popleft()))

    def barge_in(self):
        self.barged = True
        for line in self.lines:  # what was not heard is not shown either
            line["cut"] = True
        self.stop.set()
        if self.reply_task and not self.reply_task.done():
            self.reply_task.cancel()
        self.playing_until = time.monotonic()

    async def feed(self, data):
        a = np.frombuffer(data[: len(data) // 2 * 2], dtype=np.int16).astype(np.float32) / 32768
        self.pending = np.concatenate([self.pending, a])
        while len(self.pending) >= FRAME:
            frame, self.pending = self.pending[:FRAME], self.pending[FRAME:]
            await self.frame(frame)

    async def frame(self, frame):
        if self.closing:  # the last line plays out; what the microphone hears now is not answered
            return
        p = self.vad.prob(frame)
        talking = self.speaking()
        voiced = p >= (VAD_ON_SPEAKING if talking else VAD_ON)
        now = time.monotonic()
        if not self.in_speech:
            self.preroll.append(frame)
            self.run = self.run + 1 if voiced else 0
            if self.run >= START_FRAMES:
                self.in_speech, self.utt, self.silence = True, list(self.preroll), 0
                self.speech_frames, self.checked, self.barged, self.stt, self.partial_at = self.run, False, False, None, 0
                self.pieces, self.seg, self.seg_voiced = [], 0, self.run
                self.last_voice = now
                await self.hearing.start()
            return
        self.utt.append(frame)
        if voiced:
            self.speech_frames += 1
            self.seg_voiced += 1
            self.run = self.run + 1 if self.silence == 0 else 1
            if self.silence:
                self.silence, self.checked, self.stt = 0, False, None
            self.last_voice = now
            if talking and not self.barged and self.run >= BARGE_FRAMES:
                self.barge_in()
                await self.send({"type": "interrupted"})
            self.maybe_partial(talking)
            return
        self.silence += 1
        quiet = self.silence * FRAME_MS
        if quiet >= EARLY_STT_MS and self.stt is None and self.seg_voiced * FRAME_MS >= MIN_SPEECH_MS:
            self.stt = speech.ears.final_after(np.concatenate(self.utt[self.seg:]), self.lang, self.hint, self.before())
        if quiet >= TURN_CHECK_MS and not self.checked:
            self.checked = True
            p_end = await asyncio.to_thread(speech.turn.prob, np.concatenate(self.utt))
            if p_end >= 0.5:
                return await self.commit()
            rest = self.utt[self.seg:]
            if self.stt and len(rest) * FRAME / SR_IN >= PIECE_MIN_S:
                # A pause mid-thought: what was heard so far is kept, and at the end only the last bit is left to hear.
                self.pieces.append((rest, self.stt))
                self.seg, self.stt, self.seg_voiced = len(self.utt), False, 0
        if quiet >= TURN_MAX_MS:
            await self.commit()

    def maybe_partial(self, talking):
        if (talking and not self.barged) or (self.partial_task and not self.partial_task.done()):
            return
        heard_s = len(self.utt) * FRAME / SR_IN
        if heard_s - self.partial_at < PARTIAL_EVERY_S or len(self.utt) <= self.seg:
            return
        self.partial_at = heard_s
        self.partial_task = asyncio.create_task(self.partial(np.concatenate(self.utt[self.seg:])))

    def before(self):
        """What the owner said before the piece being heard, not answered yet: its context."""
        return [*self.unheard, *(f for _, f in self.pieces)]

    async def partial(self, audio):
        """The good model's pieces so far, then the quick one's guess at the rest."""
        try:
            text = await asyncio.wrap_future(speech.ears.partial(audio, self.lang, self.hint))
        except Exception:
            return
        done = " ".join(f.result()[0] for _, f in self.pieces if f.done() and not f.exception())
        text = without_loop(" ".join(t for t in (done, text) if t and not NOISE.search(t)).strip())
        if text and self.in_speech:
            await self.send({"type": "partial", "text": text})

    async def commit(self):
        stt, barged, speech_ms = self.stt, self.barged, self.speech_frames * FRAME_MS
        frames, rest, pieces, rest_voiced_ms = self.utt, self.utt[self.seg:], self.pieces, self.seg_voiced * FRAME_MS
        self.in_speech, self.utt, self.run, self.stt, self.pieces, self.seg = False, [], 0, None, [], 0
        self.preroll.clear()
        residual = (self.playback.residual(frames, SR_IN, time.monotonic(), ECHO_S)
                    if speech_ms >= MIN_SPEECH_MS and self.question else None)
        raw = [*(f for _, f in pieces), *([stt] if stt else [])] if residual is not None else []
        cleaned = residual_voice(residual, speech.vad.stream(), FRAME, VAD_ON) if residual is not None else None
        if speech_ms < MIN_SPEECH_MS or (residual is not None and cleaned is None):
            self.hearing.finish(raw or ([stt] if stt else []))
            await self.send({"type": "partial", "text": ""})
            if residual is not None:
                await self.send({"type": "state", "state": "listening"})
            return
        # Raw partials may include the question's own words. Only the residual can supply an answer.
        over = self.speaking() and not barged
        rest_s = len(rest) * FRAME / SR_IN
        if cleaned is not None:
            pieces, stt = [], speech.ears.final_after(cleaned, self.lang, self.hint, [])
        elif rest_voiced_ms < MIN_SPEECH_MS:
            stt = None  # after the last piece only silence came: nothing more to hear
        elif pieces and rest_s < REST_ALONE_S:
            # Heard alone, a short last bit comes out as nonsense: it goes with the piece before it.
            last, _ = pieces.pop()
            stt = speech.ears.final_after(np.concatenate([*last, *rest]), self.lang, self.hint,
                                          [*self.unheard, *(f for _, f in pieces)])
        elif not stt and rest_s * 1000 >= MIN_SPEECH_MS:
            stt = speech.ears.final_after(np.concatenate(rest), self.lang, self.hint,
                                          [*self.unheard, *(f for _, f in pieces)])
        heard = [*(f for _, f in pieces), *([stt] if stt else [])]
        self.hearing.finish([*raw, *heard])
        if over:
            # The voice keeps talking while these words are heard; only words that are not its echo stop it.
            asyncio.create_task(self.overheard(heard))
            return
        # The owner went on before the voice answered this request: what they said is one request, one message.
        going_on = bool(self.reply_task and not self.reply_task.done() and self.unheard and not self.answered)
        self.unheard = [*self.unheard, *heard] if going_on else heard
        if self.reply_task and not self.reply_task.done():
            self.reply_task.cancel()
        self.reply_task = asyncio.create_task(self.answer(self.unheard, going_on))

    async def overheard(self, heard):
        texts = []
        for f in heard:
            try:
                texts.append((await asyncio.wrap_future(f))[0].strip())
            except Exception:
                pass
        text = without_loop(" ".join(t for t in texts if t))
        if not text or NOISE.search(text) or self.echo(text) or self.hinted(text):
            await self.send({"type": "partial", "text": ""})
            return
        self.barge_in()
        await self.send({"type": "interrupted"})
        if self.reply_task and not self.reply_task.done():
            self.reply_task.cancel()
        self.unheard = heard
        self.reply_task = asyncio.create_task(self.answer(heard))

    async def answer(self, stts, whole=False):
        """`whole`: the words heard again as one with what came before, which they replace."""
        self.answered = False
        texts = []
        for f in stts:
            try:  # shielded: a newer turn takes over these same transcriptions
                texts.append((await asyncio.shield(asyncio.wrap_future(f)))[0].strip())
            except asyncio.CancelledError:
                raise
            except Exception as e:
                print(f"[voice] stt: {e!r}", flush=True)
        self.unheard = []
        new = without_loop(" ".join(t for t in texts if t))
        if self.hinted(new):
            new = ""
        if not new or NOISE.search(new) or self.echo(new):
            await self.send({"type": "partial", "text": ""})  # what showed as being said goes
            await self.send({"type": "state", "state": "listening"})
            return
        if whole:
            self.carry = ""
        await self.send({"type": "heard", "text": new, **({"whole": True} if whole else {})})
        await self.send({"type": "partial", "text": ""})
        text, self.carry = " ".join(t for t in (self.carry, new) if t), ""
        # A quick request's goodbye is the core's to hear: it answers "heard" with "end".
        if not self.quick and len(text.split()) <= 12 and closing_request(text, self.name):
            self.history.append({"role": "user", "content": text})
            await self.send({"type": "state", "state": "speaking"})
            await self.say(self.farewell)
            self.turn_end()
            await self.hang_up("goodbye")
            return
        last = next((m["content"] for m in reversed(self.history) if m["role"] == "assistant"), "")
        # An acknowledgement asks for nothing, unless it answers a question ("¿lo busco?" "dale").
        if ACK.match(text) and not self.question and (self.tasks or not last.rstrip().endswith("?")):
            self.history += [{"role": "user", "content": f"{text}\n{self.note()}"}, {"role": "assistant", "content": "[[skip]]"}]
            await self.send({"type": "state", "state": "listening"})
            return
        try:
            await self.reply(text, new)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            print(f"[voice] reply: {e!r}", flush=True)
            await self.say(FAILED[self.lang])
        await self.send({"type": "state", "state": "listening"})

    def typed(self, text):
        """Words the owner typed in the call's chat (already written there): answered aloud like words said."""
        if self.closing:
            return
        self.barge_in()
        if self.reply_task and not self.reply_task.done():
            self.reply_task.cancel()

        async def run():
            try:
                await self.reply(text, text)
            except asyncio.CancelledError:
                raise
            except Exception as e:
                print(f"[voice] typed: {e!r}", flush=True)
                await self.say(FAILED[self.lang])
            await self.send({"type": "state", "state": "listening"})

        self.reply_task = asyncio.create_task(run())

    async def watch(self):
        while True:
            await asyncio.sleep(0.2)
            self.maybe_tell()


@app.websocket("/call")
async def call(ws: WebSocket):
    if not allowed(ws.headers.get("x-voice-secret")) or speech is None:
        await ws.close(code=1008)
        return
    await ws.accept()
    q, c, watcher = ws.query_params, None, None
    bridge = speech.bind(ws) if hasattr(speech, "bind") else None

    async def receive():
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                return
            if msg.get("bytes") and c:
                await c.feed(msg["bytes"])
            elif msg.get("text"):
                f = json.loads(msg["text"])
                if f.get("type") == "service_result" and bridge:
                    bridge.receive(f)
                elif c:
                    if f.get("type") == "result":
                        c.news.append((int(f["n"]), f.get("state", "done"), f.get("text", ""), f.get("by") or "", f.get("input") or ""))
                    elif f.get("type") in ("thought", "thought_end"):
                        c.thought(f)
                    elif f.get("type") == "answer_received" and c.question and c.question[1] == f.get("input"):
                        c.question = None
                    elif f.get("type") == "typed" and str(f.get("text") or "").strip():
                        c.typed(str(f["text"]).strip())
                    elif f.get("type") == "end":
                        c.finish(str(f.get("reason") or "goodbye"), str(f.get("text") or ""))

    reader = asyncio.create_task(receive())
    preparation = asyncio.create_task(load_for_call(speech, lambda f: ws.send_json(f), lambda: greeting_audio(q), started_in))
    try:
        done, _ = await asyncio.wait([reader, preparation], return_when=asyncio.FIRST_COMPLETED)
        if reader in done:
            return
        _, hello = await preparation
        c = Call(ws, q)
        await c.send({"type": "ready"})
        watcher = asyncio.create_task(c.watch())
        c.reply_task = asyncio.create_task(c.greet(hello))
        await reader
    except WebSocketDisconnect:
        pass
    finally:
        reader.cancel()
        preparation.cancel()
        if watcher:
            watcher.cancel()
        if c:
            c.hearing.close()
            c.barge_in()
        if bridge:
            bridge.close()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int)
    ap.add_argument("--prefetch", action="store_true")
    ap.add_argument("--part", choices=("all", "ears"), default="all")
    a = ap.parse_args()
    if a.prefetch:
        parts.prefetch(lambda got, total: print(json.dumps({"received": got, "total": total}), flush=True), a.part)
        sys.exit(0)
    uvicorn.run(app, host="127.0.0.1", port=a.port, log_level="warning", ws_max_size=8 << 20)
