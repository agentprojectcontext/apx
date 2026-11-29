"""Sentence streaming and spoken-call closing decisions."""
import contextlib
import threading

from call_words import BYE_HEARD, LEAVING, SENTENCE_END, call_style


def greeting_audio(q, speech):
    """Prepare the greeting unless the device already played it."""
    if q.get("greeted") == "1" or not q.get("greeting"):
        return []
    locale, lang, _ = call_style(q)
    voice = speech.voice(f"{locale}-{'male' if q.get('voice') == 'male' else 'female'}")
    out = []
    speech.mouth.speak(q["greeting"], lang, voice, out.append, threading.Event()).result()
    return out


async def sentences(stream):
    """The reply sentence by sentence; a sentence holding an unclosed tag waits for its end."""
    buf = ""
    async with contextlib.aclosing(stream) as pieces:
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
    """A short goodbye ends the call; a longer one waits for the voice's goodbye back."""
    if BYE_HEARD.search(heard) and len(heard.split()) <= 8:
        return True
    return bool((BYE_HEARD.search(heard) or LEAVING.search(heard)) and BYE_HEARD.search(said))
