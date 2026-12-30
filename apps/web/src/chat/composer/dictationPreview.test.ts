import assert from "node:assert/strict";
import { test } from "node:test";
import { dictationPreview } from "./dictationPreview.ts";

function fixture() {
  const frames: string[] = [];
  let pending: (() => void) | undefined;
  let reduced = false;
  const preview = dictationPreview(
    (frame) => frames.push(frame),
    () => reduced,
    {
      schedule(fn) {
        assert.equal(pending, undefined);
        pending = fn;
        return 1;
      },
      cancel() {
        pending = undefined;
      },
    },
  );
  return {
    frames,
    preview,
    reduce: () => {
      reduced = true;
    },
    drain() {
      for (let i = 0; pending && i < 24; i++) {
        const frame = pending;
        pending = undefined;
        frame();
      }
      assert.equal(pending, undefined, "typing catches up within a bounded number of frames");
    },
  };
}

test("writes whole graphemes and replaces revised words in one frame", () => {
  const f = fixture();
  f.preview.update("Si\u0301, Escoja el rojo.");
  f.drain();
  assert.equal(f.frames[0], "S");
  assert.equal(f.frames[1], "Si\u0301");
  assert.ok(f.frames.every((frame) => !frame.endsWith("Si")));
  f.frames.length = 0;
  f.preview.update("Si\u0301, Escoja el azul.");
  f.drain();
  assert.deepEqual(f.frames, ["Si\u0301, Escoja el azul."]);
});

test("shorter partials never erase visible words, but a confirmed correction can shorten them", () => {
  const f = fixture();
  f.preview.update("mañana revisamos el proyecto", "confirmed");
  f.preview.update("Mañana revisamos", "local");
  f.drain();
  f.preview.update("Mañana revisamos el proyecto nuevo", "local");
  f.drain();
  f.reduce();
  f.preview.update("Mañana", "local");
  assert.deepEqual(f.frames, ["mañana revisamos el proyecto", "Mañana revisamos el proyecto nuevo"]);
  f.preview.update("Mañana", "confirmed");
  assert.equal(f.frames.at(-1), "Mañana");
});

test("a newer hypothesis replaces pending frames; a long hypothesis catches up", () => {
  const f = fixture();
  f.preview.update("Review the red notebook.");
  const latest = "Review the blue notebook tomorrow. ".repeat(100);
  f.preview.update(latest);
  f.drain();
  assert.equal(f.frames.at(-1), latest);
  assert.equal(f.frames.length, 25);
  for (const frame of f.frames) assert.ok(latest.startsWith(frame));
});

test("stop flushes without waiting, cleanup cancels, and reduced motion never types", () => {
  const f = fixture();
  f.preview.update("Open the notebook.");
  f.preview.flush();
  f.drain();
  assert.equal(f.frames.length, 2);
  assert.equal(f.frames.at(-1), "Open the notebook.");
  f.preview.update("Open the blue one.");
  f.preview.cancel();
  const count = f.frames.length;
  f.drain();
  assert.equal(f.frames.length, count);
  f.reduce();
  f.preview.update("Open the red one.");
  f.drain();
  assert.deepEqual(f.frames.slice(count), ["Open the red one."]);
});
