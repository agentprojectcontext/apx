import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import { egress } from "../tools/web.ts";
import { serverFetch } from "./egress.ts";

const PUBLIC = "93.184.216.34";

/** A network of names; what connects, and to which addresses. */
function network(t: TestContext, names: Record<string, string[]>) {
  const connected: Array<{ url: string; addresses: string[]; key: string | null }> = [];
  t.mock.method(egress, "resolve", async (host: string) => names[host] ?? []);
  t.mock.method(egress, "fetch", async (url: URL, addresses: readonly string[], init: RequestInit = {}) => {
    connected.push({ url: url.href, addresses: [...addresses], key: new Headers(init.headers).get("x-api-key") });
    return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/next" } });
  });
  return { names, connected };
}

test("a public server cannot send requests to this computer, its network or cloud metadata", async (t) => {
  const { connected } = network(t, {
    "mcp.acme.example": [PUBLIC],
    "auth.acme.example": ["93.184.216.35"],
    "inside.acme.example": ["10.0.0.7"],
    "half.acme.example": [PUBLIC, "127.0.0.1"],
  });
  const send = serverFetch("https://mcp.acme.example/mcp");
  for (const url of [
    "https://inside.acme.example/token",
    "https://half.acme.example/token",
    "https://127.0.0.1/token",
    "https://[::1]/token",
    "https://[::ffff:127.0.0.1]/token",
    "https://169.254.169.254/latest/meta-data",
    "https://192.168.1.1/register",
    "https://100.64.0.9/register",
    "http://auth.acme.example/token",
    "http://localhost:3000/token",
    "file:///etc/hosts",
  ])
    await assert.rejects(send(url, { method: "POST" }), /not a public https one/, url);
  assert.deepEqual(connected, []);
  await send("https://auth.acme.example/token");
  assert.deepEqual(connected, [{ url: "https://auth.acme.example/token", addresses: ["93.184.216.35"], key: null }]);
});

test("a redirect is handed back, never followed", async (t) => {
  const { connected } = network(t, { "mcp.acme.example": [PUBLIC] });
  const res = await serverFetch("https://mcp.acme.example/mcp")("https://mcp.acme.example/mcp");
  assert.equal(res.status, 302);
  assert.equal(connected.length, 1);
});

test("a server's name that starts answering with a private address is not followed there", async (t) => {
  const { names, connected } = network(t, { "mcp.acme.example": [PUBLIC], "inside.acme.example": ["10.0.0.7"] });
  const send = serverFetch("http://mcp.acme.example/mcp");
  await send("http://mcp.acme.example/mcp");
  names["mcp.acme.example"] = ["10.0.0.7"];
  await assert.rejects(send("http://mcp.acme.example/register"), /private address/);
  await assert.rejects(send("https://inside.acme.example/token"), /not a public https one/);
  // One that also answers from outside is reached only there.
  names["mcp.acme.example"] = ["10.0.0.7", PUBLIC];
  await send("http://mcp.acme.example/mcp");
  assert.deepEqual(
    connected.map((c) => c.addresses),
    [[PUBLIC], [PUBLIC]],
  );
});

test("the owner's server on their network or this computer signs in there, never at a link-local address", async (t) => {
  const { connected } = network(t, {
    "nas.home.example": ["192.168.1.5"],
    "auth.home.example": ["192.168.1.6"],
    localhost: ["::1", "127.0.0.1"],
  });
  const lan = serverFetch("https://nas.home.example/mcp");
  await lan("https://auth.home.example/token");
  await assert.rejects(lan("http://auth.home.example/token"), /not a public https one/);
  await assert.rejects(lan("https://127.0.0.1/token"), /not a public https one/);
  await assert.rejects(lan("https://169.254.169.254/token"), /not a public https one/);
  const here = serverFetch("http://localhost:3000/mcp");
  await here("http://127.0.0.1:4000/token");
  await assert.rejects(here("https://169.254.169.254/token"), /not a public https one/);
  assert.equal(connected.length, 2);
});

test("the owner's headers go to the server they were given for, and nowhere else", async (t) => {
  const { connected } = network(t, { "mcp.acme.example": [PUBLIC], "auth.acme.example": [PUBLIC] });
  const send = serverFetch("http://mcp.acme.example/mcp", { "X-Api-Key": "k-1" });
  await send("http://mcp.acme.example/mcp");
  await send("https://mcp.acme.example/mcp");
  await send("https://mcp.acme.example:8443/mcp");
  await send("https://auth.acme.example/token");
  assert.deepEqual(
    connected.map((c) => c.key),
    ["k-1", "k-1", null, null],
  );
});
