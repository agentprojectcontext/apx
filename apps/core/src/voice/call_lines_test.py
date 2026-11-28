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

    async def test_preplayed_greeting_is_not_spoken_again(self):
        call = self.call(greeted="1")
        await call.greet([b"audio"])
        call.say.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
