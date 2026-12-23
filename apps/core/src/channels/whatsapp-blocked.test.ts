// Someone blocked by the private id a message brings is dropped before WhatsApp is asked whose number it is; someone
// blocked by number is dropped once that id is known to be theirs (DECISIONS.md#d-323).
import assert from "node:assert/strict";
import { test } from "node:test";
import { tempDir, waitFor } from "../testkit/platform.ts";
import type { Sender } from "./block-keys.ts";
import { fakeWhatsApp } from "./fake-whatsapp.test-support.ts";
import type { AdapterIO } from "./types.ts";
import { whatsappAdapter } from "./whatsapp.ts";

const GROUP = "120363000000000001@g.us";
const MALLORY = { phone: "5491155550001@s.whatsapp.net", lid: "200000000000001@lid", name: "Mallory" };
const ANA = { phone: "5491155550002@s.whatsapp.net", lid: "200000000000002@lid", name: "Ana" };

for (const [by, address, asked] of [
  ["private id", MALLORY.lid, 0],
  ["number", MALLORY.phone, 2],
] as const)
  test(`blocked by ${by}: dropped in a chat and in a group, with ${asked} lookups`, async (t) => {
    const temp = tempDir("apx-wa-blocked-");
    const wa = fakeWhatsApp();
    const lookups: string[] = [];
    const received: string[] = [];
    const drops: Sender[] = [];
    let running = false;
    let linking = false;
    const adapter = whatsappAdapter({
      dir: temp.path,
      rooms: [GROUP],
      lib: async () => ({
        ...wa.lib,
        makeWASocket(opts) {
          const s = wa.lib.makeWASocket(opts);
          const map = s.signalRepository?.lidMapping;
          const find = map?.getPNForLID;
          if (map && find)
            map.getPNForLID = (lid) => {
              lookups.push(lid);
              return find(lid);
            };
          return s;
        },
      }),
    });
    t.after(async () => {
      await adapter.stop();
      await temp.remove();
    });
    const io: Partial<AdapterIO> = {
      signal: new AbortController().signal,
      receive: (m) => void received.push(m.text),
      action: () => {},
      qr: () => {
        linking = true;
      },
      status: (s) => {
        running = s === "running";
      },
      blocked: (who) => {
        const hit = [who.id, ...(who.also ?? [])].includes(address);
        if (hit) drops.push(who);
        return hit;
      },
    };
    await adapter.start(io as AdapterIO);
    await waitFor(() => linking, "a linking code");
    wa.scan();
    await waitFor(() => running, "linked");

    wa.message(MALLORY, "direct", { noAlt: true });
    wa.message(MALLORY, "in the group", { group: GROUP, noAlt: true });
    await waitFor(() => drops.length === 2, "both dropped");
    assert.equal(lookups.filter((x) => x === MALLORY.lid).length, asked);
    wa.message(ANA, "hello", { noAlt: true });
    await waitFor(() => received.length === 1, "anybody else arrives");
    assert.deepEqual(received, ["hello"]);
  });
