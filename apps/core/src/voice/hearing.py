"""Keep speech detection active until every transcription of that utterance settles."""
import asyncio


class Hearing:
    def __init__(self, send):
        self.send, self.count, self.tasks, self.closed = send, 0, set(), False

    async def start(self):
        self.count += 1
        if self.count == 1:
            await self.send({"type": "hearing", "active": True})

    def finish(self, futures=()):
        async def drain():
            try:
                # Answer cancellation must not drop transcriptions a newer turn still needs.
                await asyncio.gather(*(asyncio.shield(asyncio.wrap_future(f)) for f in futures),
                                     return_exceptions=True)
                self.count -= 1
                if not self.count and not self.closed:
                    await self.send({"type": "hearing", "active": False})
            except asyncio.CancelledError:
                pass
        task = asyncio.create_task(drain())
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def close(self):
        self.closed = True
        for task in self.tasks:
            task.cancel()
