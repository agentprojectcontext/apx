import assert from "node:assert/strict";
import { test } from "node:test";
import { hush, ring as ringAlarm, ringsHere } from "./alarmRing.ts";

const ring = (id: string, play: () => void) => ringAlarm({ id, insist: true } as never, play);

test("an alarm sounds until it is stopped, once per alarm, and never past a minute", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  let plays = 0;
  const play = () => void plays++;
  ring("a", play);
  ring("a", play);
  assert.equal(plays, 1);
  t.mock.timers.tick(4_000);
  assert.equal(plays, 3);
  hush("a");
  t.mock.timers.tick(10_000);
  assert.equal(plays, 3);
  ring("b", play);
  t.mock.timers.tick(120_000);
  const after = plays;
  t.mock.timers.tick(120_000);
  assert.equal(plays, after);
});

test("only one meant for this computer rings here", () => {
  assert.deepEqual(
    [{ rings: "all" }, { rings: "computer" }, { rings: "phone" }, {}].map((n) => ringsHere(n as never)),
    [true, true, false, false],
  );
});

test("a notice sounds once, and its card goes by itself", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  let plays = 0;
  ringAlarm({ id: "once" } as never, () => void plays++);
  t.mock.timers.tick(60_000);
  assert.equal(plays, 1);
  // Gone: the same one may be told again.
  ringAlarm({ id: "once" } as never, () => void plays++);
  assert.equal(plays, 2);
});
