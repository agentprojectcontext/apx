import assert from "node:assert/strict";
import test from "node:test";
import { callReport } from "./call-report.ts";

test("only the latest call's fixed stages and numeric timing are shared", () => {
  const detail = JSON.stringify({ call: "private", turn: 2, elapsedMs: 34, token: "secret" });
  assert.equal(
    callReport([
      { msg: "call started", detail },
      { msg: "call interrupted", detail: JSON.stringify({ call: "other", elapsedMs: 14 }) },
      { msg: "call wait phrase", detail },
      { msg: "call secret", detail },
      { msg: "call first audio sent", detail: '{"call":"private","elapsedMs":"secret"}' },
      { msg: "call ended", detail: '{"call":"private","elapsedMs":45}' },
      { msg: "call ended", detail: "{" },
    ]),
    "APX call\n0ms started\n34ms #2 wait phrase\n45ms ended",
  );
  assert.equal(callReport([{ msg: "call started" }]), "");
});
