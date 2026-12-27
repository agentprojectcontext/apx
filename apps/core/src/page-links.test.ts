// Pages this computer serves to itself, opened from the owner's other devices (DECISIONS.md#d-351).
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createPageLinks } from "./page-links.ts";
import { tempDir } from "./testkit/platform.ts";

function setup(o: { mode?: "local" | "tailscale"; taken?: string[]; answers?: () => Promise<boolean> } = {}) {
  const tmp = tempDir("apx-pages-");
  const calls: string[][] = [];
  const served = new Set(o.taken ?? []);
  const make = () =>
    createPageLinks({
      home: tmp.path,
      mode: () => o.mode ?? "tailscale",
      port: () => 7440,
      answers: o.answers ?? (async () => true),
      tailscale: () => async (args) => {
        if (args[0] === "status") return { ok: true, out: JSON.stringify({ Self: { DNSName: "box.tail0.ts.net." } }) };
        if (args[1] === "status")
          return { ok: true, out: JSON.stringify({ TCP: Object.fromEntries([...served].map((p) => [p, {}])) }) };
        calls.push(args);
        const port = args.find((a) => a.startsWith("--https="))?.slice(8) ?? "";
        if (args.at(-1) === "off") served.delete(port);
        else served.add(port);
        return { ok: true, out: "" };
      },
    });
  return { calls, served, make, pages: make(), done: () => tmp.remove() };
}

test("another device gets the page on the tailnet, once, with its path and fragment", async () => {
  const s = setup();
  const url = "http://127.0.0.1:8763/corexy/armado.html?v=1#punta";
  const there = { url: "https://box.tail0.ts.net:8763/corexy/armado.html?v=1#punta" };
  assert.deepEqual(await s.pages.open(url, false), there);
  assert.deepEqual(await s.pages.open("http://localhost:8763/", false), { url: "https://box.tail0.ts.net:8763/" });
  assert.deepEqual(s.calls, [["serve", "--bg", "--https=8763", "http://127.0.0.1:8763"]]);
  // A core that starts again closes what the one before left.
  await s.make().closeAll();
  assert.deepEqual(s.calls.at(-1), ["serve", "--https=8763", "off"]);
  assert.equal(s.served.size, 0);
  await s.done();
});

test("a port served by something else, public or not, is never reused or closed", async () => {
  const s = setup({ taken: ["443", "8443"] });
  assert.deepEqual(await s.pages.open("http://127.0.0.1:8443/", false), { url: "https://box.tail0.ts.net:10443/" });
  await s.pages.closeAll();
  assert.deepEqual([...s.served], ["443", "8443"]);
  assert.deepEqual(await s.pages.open("http://127.0.0.1:7440/#thread=home", false), {
    url: "https://box.tail0.ts.net/#thread=home",
  });
  await s.done();
});

test("here it opens as written, a page that stopped says so, and without a tailnet it stays on this computer", async () => {
  const s = setup({ mode: "local" });
  assert.deepEqual(await s.pages.open("http://localhost:3000/", true), { url: "http://localhost:3000/" });
  assert.deepEqual(await s.pages.open("http://localhost:3000/", false), { problem: "only_here" });
  assert.deepEqual(await s.pages.open("https://example.com/a", false), { url: "https://example.com/a" });
  assert.deepEqual(s.calls, []);
  await s.done();
  const down = setup({ answers: async () => false });
  assert.deepEqual(await down.pages.open("http://127.0.0.1:8763/", true), { problem: "down" });
  assert.deepEqual(await down.pages.open("http://127.0.0.1:8763/", false), { problem: "down" });
  assert.deepEqual(down.calls, []);
  await down.done();
});

test("a page counts as running when it answers, whatever it says", async () => {
  const tmp = tempDir("apx-pages-");
  const server = http.createServer((_q, r) => r.writeHead(404).end());
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const pages = createPageLinks({ home: tmp.path, mode: () => "local", port: () => 7440, tailscale: () => undefined });
  assert.deepEqual(await pages.open(url, true), { url });
  await new Promise((ok) => server.close(ok));
  assert.deepEqual(await pages.open(url, true), { problem: "down" });
  await tmp.remove();
});
