import assert from "node:assert/strict";
import { test } from "node:test";
import { FOLD_AFTER, foldWhenIdle } from "./foldWhenIdle.ts";

/** A clock whose seconds pass when told. */
function clock() {
  let run: (() => void) | undefined;
  return {
    setInterval: (next: () => void) => {
      run = next;
      return 1;
    },
    clearInterval: () => {
      run = undefined;
    },
    pass: (seconds: number) => {
      for (let i = 0; i < seconds; i++) run?.();
    },
    ticking: () => run !== undefined,
  };
}

test("it folds once, after enough seconds in a row without use, and stops counting", () => {
  const c = clock();
  let folds = 0;
  foldWhenIdle(
    () => false,
    () => folds++,
    c,
  );
  c.pass(FOLD_AFTER - 1);
  assert.equal(folds, 0);
  c.pass(1);
  assert.equal(folds, 1);
  assert.equal(c.ticking(), false);
});

test("any use starts the count again", () => {
  const c = clock();
  let busy = false;
  let folds = 0;
  foldWhenIdle(
    () => busy,
    () => folds++,
    c,
  );
  c.pass(FOLD_AFTER - 1);
  busy = true;
  c.pass(FOLD_AFTER * 3);
  busy = false;
  c.pass(FOLD_AFTER - 1);
  assert.equal(folds, 0);
  c.pass(1);
  assert.equal(folds, 1);
});

test("folded by hand, nothing is left counting", () => {
  const c = clock();
  foldWhenIdle(
    () => false,
    () => assert.fail("folded after it was stopped"),
    c,
  )();
  c.pass(FOLD_AFTER * 2);
});
