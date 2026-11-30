import assert from "node:assert/strict";
import { test } from "node:test";
import { callHandlers, type VoiceDeps } from "./calls.ts";

for (const scenario of [
  { engine: "native", installed: false, expected: ["all"] },
  { engine: "native", installed: true, expected: [] },
  { engine: "services", installed: false, expected: [] },
] as const) {
  test(`starting a ${scenario.engine} call with installed=${scenario.installed} provisions only the full local call when needed`, () => {
    const installs: string[] = [];
    let started = false;
    const voice = { gender: "female", locale: "en-US" };
    const deps = {
      native: {
        status: () => ({ enabled: true, calls: true, call_engine: scenario.engine, voice }),
        voice: () => voice,
        install: (part = "mouth") => installs.push(part),
      },
      engine: { installed: () => scenario.installed },
      remote: { machine: () => ({}), running: () => false },
      hasService: () => true,
      calls: {
        hasModel: () => true,
        status: () => ({}),
        start: () => {
          started = true;
          return { thread_id: "call-thread" };
        },
      },
    } as unknown as VoiceDeps;
    const handlers = callHandlers(deps);
    handlers["calls.start"]({ agent_id: "assistant" });
    assert.equal(started, true);
    assert.deepEqual(installs, [...scenario.expected]);
  });
}
