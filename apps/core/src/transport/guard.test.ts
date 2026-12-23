import assert from "node:assert/strict";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { testConfig } from "../config.ts";
import { createCore } from "../server.ts";
import { removeDir } from "../testkit/platform.ts";
import { refuse } from "./guard.ts";

let core: Awaited<ReturnType<typeof createCore>>;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "apx-guard-"));
const dist = fs.mkdtempSync(path.join(os.tmpdir(), "apx-dist-"));

before(async () => {
  fs.writeFileSync(path.join(dist, "index.html"), "<p>panel</p>");
  fs.mkdirSync(`${dist}-old`, { recursive: true });
  fs.writeFileSync(`${dist}-old/secret.txt`, "nope");
  core = await createCore(testConfig({ home, webDist: dist }), { quiet: true });
});
after(async () => {
  await core.close();
  for (const d of [home, dist, `${dist}-old`]) await removeDir(d);
});

const rpc = (headers: Record<string, string>, body = "{}") =>
  fetch(`${core.url}/rpc/system.ping`, { method: "POST", headers, body });

test("a foreign web page cannot call the RPC endpoint", async () => {
  assert.equal((await rpc({ origin: "https://evil.example", "content-type": "application/json" })).status, 403);
  // "Simple" cross-site posts (no preflight) are refused by content type.
  assert.equal((await rpc({ "content-type": "text/plain" })).status, 415);
  assert.equal((await rpc({ "content-type": "application/json" })).status, 200);
});

test("a foreign web page cannot open the socket", async () => {
  const ws = new WebSocket(`${core.url.replace("http", "ws")}/ws`, {
    headers: { origin: "https://evil.example" },
  } as never);
  const outcome = await new Promise<string>((resolve) => {
    ws.addEventListener("open", () => resolve("open"));
    ws.addEventListener("error", () => resolve("refused"));
  });
  assert.equal(outcome, "refused");
});

test("panel HTML permits only same-origin and the APX Chrome extension to frame it", async () => {
  for (const pathname of ["/", "/?quick", "/index.html", "/nonexistent-panel-route"]) {
    const response = await fetch(`${core.url}${pathname}`);
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get("content-security-policy"),
      "frame-ancestors 'self' chrome-extension://jiffjibeffjmombaholpgbnfdajpfigm",
    );
    assert.equal(response.headers.get("x-frame-options"), null);
  }
});

test("a page a sign-in comes back to is not kept, and its address is told to nobody", async () => {
  for (const pathname of ["/oauth/mcp?code=c1&state=s1", "/oauth/tiendanube"]) {
    const response = await fetch(`${core.url}${pathname}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer", pathname);
    assert.equal(response.headers.get("cache-control"), "no-store", pathname);
  }
});

test("malformed paths do not crash the core and cannot escape the panel folder", async () => {
  assert.equal((await fetch(`${core.url}/%`)).status, 404);
  const escaped = await fetch(`${core.url}/..%2f${path.basename(dist)}-old%2fsecret.txt`);
  assert.notEqual(await escaped.text(), "nope");
  assert.equal((await fetch(`${core.url}/health`)).status, 200);
});

test("without a token, a request a proxy forwarded (tailscale serve) is refused", async () => {
  const json = { "content-type": "application/json" };
  assert.equal((await rpc({ ...json, "x-forwarded-for": "100.64.0.7" })).status, 403);
  assert.equal((await rpc({ ...json, "tailscale-user-login": "user@example.com" })).status, 403);
  assert.equal((await rpc(json)).status, 200);
});

test("only the exact core token passes, in the header or the query", () => {
  const token = "core-token-for-tests";
  const gate = { allowedOrigins: new Set<string>(), token };
  const ask = (authorization?: string, query?: string | null) =>
    refuse({ headers: { ...(authorization === undefined ? {} : { authorization }) } } as IncomingMessage, gate, query);
  assert.equal(ask(`Bearer ${token}`), undefined);
  assert.equal(ask(undefined, token), undefined);
  assert.equal(ask("Bearer wrong", token), undefined);
  const wrong = [
    "core-token-for-testz",
    token.slice(0, -1),
    token.slice(1),
    `${token}x`,
    token.toUpperCase(),
    ` ${token}`,
    "é".repeat(token.length),
    "",
  ];
  for (const value of wrong) {
    assert.equal(ask(`Bearer ${value}`), "missing or bad token", `header: ${value}`);
    assert.equal(ask(undefined, value), "missing or bad token", `query: ${value}`);
  }
  assert.equal(ask(token), "missing or bad token", "the scheme is required");
  assert.equal(ask(undefined, null), "missing or bad token");
  assert.equal(ask(), "missing or bad token");
});
