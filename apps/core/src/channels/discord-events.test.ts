// A Gateway event the core cannot take in costs that one event: the connection and the process carry on.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Inbound } from "../domain/channels.ts";
import { waitFor } from "../testkit/wait.ts";
import { discordAdapter } from "./discord.ts";
import { fakeDiscord } from "./fake-discord.test-support.ts";

const TOKEN = "fake-events-token";

test("a message without an author, or one whose storing fails, is dropped and the next one still arrives", async () => {
  const dc = await fakeDiscord(TOKEN);
  const adapter = discordAdapter(
    {
      id: "dc",
      type: "discord",
      label: "Discord",
      enabled: true,
      agent_id: "superagent",
      strangers: "pair",
      concurrency: "steer",
      owner_thread: "home",
    },
    TOKEN,
    dc.urls,
  );
  const got: Inbound[] = [];
  const warned: string[] = [];
  let running = false;
  const ac = new AbortController();
  try {
    await adapter.start({
      receive: (m) => {
        if (m.text === "store fails") throw new Error("SQLITE_BUSY: database is locked");
        got.push(m);
      },
      action: () => {},
      status: (s) => {
        running = s === "running";
      },
      log: { warn: (_f, msg) => warned.push(msg) },
      signal: ac.signal,
    });
    await waitFor(() => running, "the gateway to be ready");
    dc.raw("MESSAGE_CREATE", { id: "1", channel_id: "5", content: "no author" });
    dc.raw("MESSAGE_CREATE", null);
    dc.message({ id: "222", name: "Ana" }, "store fails");
    dc.message({ id: "222", name: "Ana" }, "still here");
    await waitFor(() => got.some((m) => m.text === "still here"), "the message after the bad ones");
    assert.deepEqual(
      got.map((m) => m.text),
      ["still here"],
    );
    assert.deepEqual(warned, ["discord event not taken in"]);
    assert.equal(dc.connections(), 1);
  } finally {
    ac.abort();
    await adapter.stop();
    await dc.close();
  }
});
