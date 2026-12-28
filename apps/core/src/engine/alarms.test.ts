import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ApxError } from "@apx/protocol/client";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

let env: Awaited<ReturnType<typeof startCore>>;
let clock = new Date("2026-12-28T15:00:00Z");
const llm = scriptedLlm((_req, { said, afterTool }) => {
  if (afterTool) return say("done");
  if (said.includes("later"))
    return callTool("a1", "alarm", { text: "Take the bread out", at: "2026-12-28T15:10:00Z" });
  if (said.includes("now")) return callTool("a2", "alarm", { text: "The build ended", on: "phone", insist: true });
  return say("ok");
});

afterEach(async () => {
  await env.core.close();
  await env.cleanup();
});

const start = async () => {
  clock = new Date("2026-12-28T15:00:00Z");
  env = await startCore({ llm, clock: () => clock });
  return env;
};
const tray = async () =>
  (await env.client.call("notifications.list", {})).notifications.filter((n) => n.ref?.startsWith("alarm:"));
const setAt = (text: string, at: string, on: "all" | "phone" | "computer" = "all") =>
  env.client.call("alarms.set", { text, at, on });
/** Moves the clock; a call that sets or stops an alarm looks at what is due. */
const passTo = async (at: string) => {
  clock = new Date(at);
  const { id } = await setAt("later still", new Date(clock.getTime() + 3600_000).toISOString());
  await env.client.call("alarms.dismiss", { id });
};

test("an agent sets a notice in the owner's chat; it is shown once at its time and stops everywhere", async () => {
  await start();
  const seen: string[] = [];
  env.core.bus.on((e) => {
    if (e.type === "alarm.updated" && e.alarm.text !== "later still") seen.push(e.alarm.state);
  });
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: t.id, text: "remind me later" });
  await env.settle(t.id);
  const [alarm] = (await env.client.call("alarms.list", {})).alarms;
  assert.equal(alarm?.text, "Take the bread out");
  assert.equal(alarm?.thread_id, t.id);
  assert.deepEqual(await tray(), []);

  await passTo("2026-12-28T15:10:01Z");
  const [n] = await tray();
  // Read like the agent's own message: who, then the words.
  assert.equal(n?.title, env.core.store.agents.get("superagent")?.name);
  assert.equal(n?.body, "Take the bread out");
  assert.equal(n?.rings, "all");
  assert.equal(n?.insist, undefined);
  await passTo("2026-12-28T15:11:00Z");
  assert.equal((await tray()).length, 1);
  // Its chat open on some screen does not stop it.
  await env.client.call("threads.read", { thread: t.id });
  assert.equal((await tray())[0]?.read_at, undefined);

  await env.client.call("alarms.dismiss", { id: alarm?.id ?? "" });
  assert.ok((await tray())[0]?.read_at);
  assert.deepEqual(seen, ["pending", "rung", "done"]);
});

test("an alarm with no time rings at once until stopped, on the device named", async () => {
  await start();
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: t.id, text: "alert me now" });
  await env.settle(t.id);
  const [n] = await tray();
  assert.equal(n?.title, "The build ended");
  assert.equal(n?.rings, "phone");
  assert.equal(n?.insist, true);
});

test("the owner's own alarm rings in quiet hours; one an agent set by itself is only listed", async () => {
  await start();
  await env.client.call("notices.set", {
    ...(await env.client.call("notices.get", {})),
    quiet_from: "00:00",
    quiet_to: "23:59",
  });
  await setAt("Take the pill", "2026-12-28T15:01:00Z");
  env.core.store.alarms.create({ text: "Look at this", at: "2026-12-28T15:01:00.000Z", on: "all", asked: false });
  await passTo("2026-12-28T15:01:01Z");
  const by = new Map((await tray()).map((n) => [n.title, n.rings]));
  assert.equal(by.get("Take the pill"), "all");
  assert.equal(by.has("Look at this"), true);
  assert.equal(by.get("Look at this"), undefined);
});

test("one whose time passed long ago with APX off is told without ringing", async () => {
  await start();
  await setAt("Call the bank", "2026-12-28T15:05:00Z");
  await passTo("2026-12-28T18:00:00Z");
  const [n] = await tray();
  assert.equal(n?.title, "Call the bank");
  assert.equal(n?.rings, undefined);
});

test("a time gone by or too far is refused", async () => {
  await start();
  const refused = (e: unknown) => e instanceof ApxError && e.code === "bad_request";
  await assert.rejects(setAt("x", "2026-12-28T14:00:00Z"), refused);
  await assert.rejects(setAt("x", "2029-01-01T00:00:00Z"), refused);
});

test("a phone that listens only for alarms is sent nothing else", async () => {
  await start();
  const seen: string[] = [];
  const ws = new WebSocket(`${env.core.url.replace(/^http/, "ws")}/ws`);
  await new Promise<void>((resolve, reject) => {
    ws.onerror = () => reject(new Error("socket"));
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          t: "hello",
          protocol: 1,
          role: "operator",
          client: { name: "phone", version: "1" },
          events: ["alarm.updated"],
        }),
      );
    ws.onmessage = (m) => {
      const f = JSON.parse(String(m.data));
      if (f.t === "welcome") resolve();
      else seen.push(f.type);
    };
  });
  await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await setAt("Call", "2026-12-28T15:30:00Z");
  while (!seen.length) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(seen, ["alarm.updated"]);
  ws.close();
});

test("a chat with somebody outside cannot make the owner's devices ring", async () => {
  await start();
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  const { store } = env.core;
  store.threads.setContext(t.id, { ...store.threads.context(t.id), client: { id: "c", name: "Outside" } } as never);
  await env.client.call("threads.send", { thread: t.id, text: "alert me now" });
  await env.settle(t.id);
  assert.deepEqual(await tray(), []);
});
