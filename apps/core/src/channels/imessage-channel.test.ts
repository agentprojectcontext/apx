// iMessage as a channel against a stand-in Messages database and sender: history is never answered, a stranger is
// only listed for the owner, an approved contact gets answers; groups, the owner's own messages and reactions are not
// read; a picture comes along; a restart never replays; off a Mac it refuses to start.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { ChannelType } from "@apx/protocol";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { removeDir, waitFor } from "../testkit/platform.ts";
import { messagesDb } from "./fake-imessage.test-support.ts";
import { imessageAdapter } from "./imessage.ts";
import { type AdapterIO, ChannelRefused } from "./types.ts";

// The protocol may not list imessage yet: the adapter then runs under another type's name.
const TYPE = "imessage" satisfies ChannelType;
const ANA = "+15550000002";

describe("through the channels", () => {
  const llm = scriptedLlm((_req, { said }) => say(`Got it: ${said}`));
  const sent: Array<{ to: string; text: string }> = [];
  const textsTo = (to: string) => sent.filter((s) => s.to === to).map((s) => s.text);
  let env: Awaited<ReturnType<typeof startCore>>;
  let add: ReturnType<typeof messagesDb>;
  let db: string;

  before(async () => {
    env = await startCore({
      llm,
      channelAdapters: {
        [TYPE]: (c, s) =>
          imessageAdapter(c, s, {
            dir: path.join(env.home, "channels", c.id),
            db,
            pollMs: 30,
            platform: "darwin",
            send: async (to, text) => {
              sent.push({ to, text });
            },
          }),
      },
    });
    db = path.join(env.home, "chat.db");
    add = messagesDb(db);
    add(ANA, "an old message, never answered");
    await env.client.call("channels.set", { id: "imessage", channel: { type: TYPE, agent_id: "superagent" } });
    await waitFor(
      async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running",
      "running",
    );
  });
  after(async () => {
    await env.core.close();
    await env.cleanup();
  });

  test("a stranger is only listed; approved, they get answers; groups, own words and reactions are not read", async () => {
    const calls = llm.calls.length;
    add(ANA, "hi, it's Ana");
    await waitFor(
      async () => (await env.client.call("pairing.list", {})).requests.some((r) => r.name === ANA),
      "listed",
    );
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(sent, [], "no code, no answer, history untouched");
    assert.equal(llm.calls.length, calls);

    const code = (await env.client.call("pairing.list", {})).requests.find((r) => r.name === ANA)?.code ?? "";
    await env.client.call("pairing.respond", { code, decision: "contact" });
    add(ANA, "are you there?");
    // A contact's words reach the agent marked as untrusted; the scripted answer repeats them.
    await waitFor(
      () => textsTo(ANA).some((t) => t.startsWith("Got it:") && t.includes("are you there?")),
      "the contact's answer",
    );

    const quiet = llm.calls.length;
    add(ANA, "in the group", { group: true });
    add(ANA, "my own words", { me: true });
    add(ANA, "Loved “are you there?”", { reaction: true });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(llm.calls.length, quiet);
  });
});

describe("the adapter alone", () => {
  let dir: string;
  let add: ReturnType<typeof messagesDb>;
  let db: string;
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "apx-imessage-channel-"));
    db = path.join(dir, "Library", "Messages", "chat.db");
    fs.mkdirSync(path.dirname(db), { recursive: true });
    add = messagesDb(db);
  });
  after(() => removeDir(dir));

  const config = { id: "imessage", type: "signal", label: "iMessage", agent_id: "superagent" } as Parameters<
    typeof imessageAdapter
  >[0];
  const io = (got: Array<{ text: string; files?: unknown[] }>): AdapterIO => ({
    receive: (m) => got.push({ text: m.text, ...(m.files ? { files: m.files } : {}) }),
    action: () => {},
    status: () => {},
    signal: new AbortController().signal,
  });
  const adapter = () =>
    imessageAdapter(config, undefined, { dir: path.join(dir, "state"), db, pollMs: 20, platform: "darwin" });

  test("a picture comes along from Messages' attachments, other files are named; a restart never replays", async () => {
    const pic = path.join(dir, "Library", "Messages", "Attachments", "cat.png");
    fs.mkdirSync(path.dirname(pic), { recursive: true });
    fs.writeFileSync(pic, "png-bytes");
    const got: Array<{ text: string; files?: unknown[] }> = [];
    const a = adapter();
    await a.start(io(got));
    add(ANA, "￼", { file: { path: "~/Library/Messages/Attachments/cat.png", mime: "image/png" } });
    add(ANA, "a photo￼", { file: { path: "~/Library/Messages/Attachments/x.heic", mime: "image/heic" } });
    await waitFor(() => got.length === 2, "two in");
    assert.deepEqual(got, [
      { text: "", files: [{ name: "cat.png", mime: "image/png", data: Buffer.from("png-bytes").toString("base64") }] },
      { text: "a photo\n[attachments not kept: x.heic (image/heic)]" },
    ]);
    await a.stop();

    const again: typeof got = [];
    const b = adapter();
    await b.start(io(again));
    add(ANA, "new one");
    await waitFor(() => again.length === 1, "only the new one");
    assert.deepEqual(again, [{ text: "new one" }]);
    await b.stop();
  });

  test("off a Mac it refuses to start", async () => {
    const a = imessageAdapter(config, undefined, { dir: path.join(dir, "x"), db, platform: "linux" });
    await assert.rejects(a.start(io([])), ChannelRefused);
  });
});
