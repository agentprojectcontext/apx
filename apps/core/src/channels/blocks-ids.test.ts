// Blocking someone who wrote, by the id the app knows them by (DECISIONS.md#d-323), and which contacts a block reaches.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { createBlocks } from "./blocks.ts";
import type { ChannelConfig } from "./types.ts";

const cfg = (id: string, type: string) => ({ id, type, label: id, enabled: true, agent_id: "a" }) as ChannelConfig;

function setup(...configs: ChannelConfig[]) {
  const home = tempDir("apx-block-ids-");
  const db = openDb(home.path);
  const store = createStore(db, createBus());
  const none = () => {
    throw new Error("not used here");
  };
  const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
  const blocks = createBlocks({ store, log, call: none as never, configs: () => configs, pairingRef: (c) => c });
  const done = () => {
    db.close();
    void home.remove();
  };
  return { store, blocks, done };
}

test("someone who wrote is blocked by their id, also where digits alone read as a username", () => {
  const { blocks, done } = setup(cfg("tw", "twitch"));
  try {
    assert.deepEqual(blocks.add("tw", ["660"], true).refused, []);
    assert.ok(blocks.blocked("tw", "660"), "the one who wrote");
    assert.ok(!blocks.drops(cfg("tw", "twitch"), { id: "777", handle: "660" }), "not another named so");
  } finally {
    done();
  }
});

test("a block says which contacts' addresses it reaches, however it was typed", () => {
  const { store, blocks, done } = setup(cfg("wa", "whatsapp"));
  try {
    const p = store.persons.create({ name: "Ana", role: "contact" });
    for (const n of ["5491100000001", "5491100000002"])
      store.persons.link(p.id, { channel: "wa", external_id: `${n}@s.whatsapp.net` });
    const [block] = blocks.add("wa", ["+5491100000001"]).blocks;
    assert.deepEqual(blocks.covers("wa"), { "5491100000001@s.whatsapp.net": block?.id });
  } finally {
    done();
  }
});

test("blocking someone who waits for an answer and letting them in again leaves them waiting", () => {
  const { store, blocks, done } = setup(cfg("wa", "whatsapp"));
  try {
    const p = store.persons.create({ name: "Leo", role: "contact", unreviewed: true });
    store.persons.link(p.id, { channel: "wa", external_id: "5491100000003@s.whatsapp.net" });
    blocks.person(p.id, true);
    blocks.person(p.id, false);
    const now = store.persons.get(p.id);
    assert.deepEqual([now?.role, now?.unreviewed, now?.muted], ["contact", true, true]);
  } finally {
    done();
  }
});
