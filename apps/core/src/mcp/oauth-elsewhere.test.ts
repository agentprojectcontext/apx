import assert from "node:assert/strict";
import { test } from "node:test";
import { core, oauthServer, ready, signIn, status } from "./oauth-server.test-support.ts";

test("the address a sign-in ended on in another device's browser finishes it here", async () => {
  const env = await core();
  const remote = await oauthServer();
  try {
    await env.client.call("mcp.set", { name: "northwind", server: { url: `${remote.base}/mcp` } });
    const page = (await signIn(env)).sign_in_url;
    assert.ok(page);
    const { code, state, iss } = remote.approve(page);
    const back = new URL(new URL(page).searchParams.get("redirect_uri") ?? "");
    assert.equal(back.pathname, "/oauth/mcp");
    const finish = (params: Record<string, string>) =>
      env.client.call("mcp.finishSignIn", {
        scope: "global",
        server: "northwind",
        url: `${back.href}?${new URLSearchParams(params)}`,
      });
    await assert.rejects(finish({ code, state: "forged" }), /not the address/);
    await finish({ code, state, iss });
    await ready(env);
    assert.equal((await status(env))?.oauth?.signed_in, true);
  } finally {
    await env.core.close();
    await env.cleanup();
    await remote.close();
  }
});

test("a declined sign-in pasted from another device says so", async () => {
  const env = await core();
  const remote = await oauthServer();
  try {
    await env.client.call("mcp.set", { name: "northwind", server: { url: `${remote.base}/mcp` } });
    const page = (await signIn(env)).sign_in_url;
    assert.ok(page);
    const back = new URL(page).searchParams.get("redirect_uri");
    const url = `${back}?error=access_denied&state=${new URL(page).searchParams.get("state")}`;
    await assert.rejects(
      env.client.call("mcp.finishSignIn", { scope: "global", server: "northwind", url }),
      /declined/,
    );
  } finally {
    await env.core.close();
    await env.cleanup();
    await remote.close();
  }
});
