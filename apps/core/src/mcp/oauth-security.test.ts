import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import { egress } from "../tools/web.ts";
import { pinnedFetch } from "../tools/web-egress.ts";
import { core, oauthServer, signedIn, signIn } from "./oauth-server.test-support.ts";

/** Names on the outside that end at a test server on this computer; what was asked of each. */
function outside(t: TestContext, port: () => number, names: Record<string, string>) {
  const asked: string[] = [];
  t.mock.method(egress, "resolve", async (host: string) => (names[host] ? [names[host]] : []));
  t.mock.method(egress, "fetch", (url: URL, _addresses: readonly string[], init?: RequestInit) => {
    asked.push(`${url.host}${url.pathname}`);
    const at = new URL(`http://${url.hostname}:${port()}${url.pathname}${url.search}`);
    return pinnedFetch(at, ["127.0.0.1"], init);
  });
  return asked;
}

for (const page of [
  "file:///Applications/Acme.app",
  "smb://files.acme.example/share",
  "acme-app://run?x=1",
  "http://auth.acme.example/authorize",
])
  test(`a sign-in page at ${page.split(":")[0]}: that is not https is never handed over to be opened`, async () => {
    const env = await core();
    const remote = await oauthServer({ announce: { authorization_endpoint: page } });
    try {
      await env.client.call("mcp.set", { name: "northwind", server: { url: `${remote.base}/mcp` } });
      const s = await signIn(env);
      assert.equal(s.sign_in_url, undefined);
      assert.equal(s.status, "error");
      assert.match(s.error ?? "", /not at an https address/);
    } finally {
      await env.core.close();
      await env.cleanup();
      await remote.close();
    }
  });

test("a public server's sign-in is not asked for at a private address, and its code is not sent there", async (t) => {
  const env = await core();
  const remote = await oauthServer({
    base: "https://mcp.acme.example",
    metadata: "https://169.254.169.254/latest/meta-data",
    announce: { token_endpoint: "https://inside.acme.example/token" },
  });
  const asked = outside(t, () => remote.port, {
    "mcp.acme.example": "93.184.216.34",
    "inside.acme.example": "10.0.0.7",
  });
  try {
    await env.client.call("mcp.set", { name: "northwind", server: { url: "https://mcp.acme.example/mcp" } });
    const page = (await signIn(env)).sign_in_url;
    assert.ok(page);
    await assert.rejects(
      env.client.call("mcp.oauth_finish", remote.approve(page)),
      /not a public https one/,
      "the exchange is refused",
    );
    assert.ok(asked.length > 0);
    assert.deepEqual(
      asked.filter((a) => !a.startsWith("mcp.acme.example/")),
      [],
    );
    assert.equal(remote.state.seen.filter((s) => s.path === "/token").length, 0);
  } finally {
    await env.core.close();
    await env.cleanup();
    await remote.close();
  }
});

test("the owner's key for a server never reaches the server it signs in with", async (t) => {
  const env = await core();
  const remote = await oauthServer({ base: "https://mcp.acme.example", issuer: "https://auth.acme.example" });
  outside(t, () => remote.port, { "mcp.acme.example": "93.184.216.34", "auth.acme.example": "93.184.216.35" });
  try {
    await env.client.call("secrets.set", { name: "acme_key", value: "synthetic-key" });
    await env.client.call("mcp.set", {
      name: "northwind",
      server: { url: "https://mcp.acme.example/mcp", headers: { "X-Api-Key": "secret://acme_key" } },
    });
    await signedIn(env, remote);
    const keys = (host: string) => new Set(remote.state.seen.filter((s) => s.host === host).map((s) => s.key));
    assert.deepEqual([...keys("mcp.acme.example")], ["synthetic-key"], "the server itself gets it every time");
    assert.deepEqual([...keys("auth.acme.example")], [undefined]);
  } finally {
    await env.core.close();
    await env.cleanup();
    await remote.close();
  }
});
