import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createMcp } from "./manager.ts";
import { oauthServer } from "./oauth-server.test-support.ts";

async function setup() {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  const remote = await oauthServer();
  const quiet = () => {};
  const mcp = createMcp({
    store: env.core.store,
    secrets: env.core.secrets,
    workDir: path.join(env.home, "mcp-oauth"),
    log: { info: quiet, warn: quiet, error: quiet },
    origin: () => "http://127.0.0.1:7999",
  });
  const add = (oauth?: Record<string, string>) => {
    mcp.config.setGlobal("northwind", { url: `${remote.base}/mcp`, ...(oauth ? { oauth } : {}) });
    const d = mcp.find("global", "northwind");
    assert.ok(d);
    return d;
  };
  const status = () => mcp.status().find((s) => s.name === "northwind");
  const cleanup = async () => {
    await mcp.close();
    await remote.close();
    await env.core.close();
    await env.cleanup();
  };
  return { mcp, remote, add, status, cleanup };
}

test("a server behind OAuth asks the owner to sign in, then is ready with the tokens APX keeps", async () => {
  const { mcp, remote, add, status, cleanup } = await setup();
  try {
    const d = add({ client_name: "APX - Northwind" });
    await mcp.signIn(d);
    const asked = status();
    assert.equal(asked?.status, "needs-sign-in");
    assert.ok(asked?.sign_in_url, "it names the page to open");
    assert.equal(asked?.oauth?.signed_in, false);
    const reg = remote.state.registered[0];
    assert.equal(reg?.client_name, "APX - Northwind");
    assert.deepEqual(reg?.redirect_uris, ["http://127.0.0.1:7999/oauth/mcp"]);

    const back = remote.approve(asked.sign_in_url);
    assert.equal(remote.state.authorizeUrl?.searchParams.get("code_challenge_method"), "S256");
    const done = await mcp.oauthFinish(back);
    assert.equal(done.name, "northwind");
    assert.equal(done.service, "Northwind");
    await waitReady(status);
    assert.equal(status()?.tools, 1);
    assert.equal(status()?.oauth?.signed_in, true);
    await assert.rejects(mcp.oauthFinish(back), /no longer waiting/, "a state is used once");
  } finally {
    await cleanup();
  }
});

test("an expired access token is refreshed without asking the owner again", async () => {
  const { mcp, remote, add, status, cleanup } = await setup();
  try {
    const d = add();
    await mcp.signIn(d);
    const page = status()?.sign_in_url;
    assert.ok(page);
    await mcp.oauthFinish(remote.approve(page));
    await waitReady(status);
    // The server forgets every access token it gave: only the refresh token still works.
    remote.state.valid.clear();
    const r = await mcp.test(d);
    assert.equal(r.ok, true, r.error);
    assert.equal(remote.state.refreshes, 1);
    assert.equal(remote.state.registered.length, 1, "the registration is reused");
  } finally {
    await cleanup();
  }
});

test("the scope the owner chose is the one asked for, and a new one asks to sign in again", async () => {
  const { mcp, remote, add, status, cleanup } = await setup();
  try {
    const d = add({ scope: "read" });
    await mcp.signIn(d);
    const page = status()?.sign_in_url;
    assert.ok(page);
    assert.equal(new URL(page).searchParams.get("scope"), "read", "not every scope the server lists");
    await mcp.oauthFinish(remote.approve(page));
    await waitReady(status);

    const wider = add({ scope: "write read" });
    await mcp.drop(wider, true);
    await mcp.signIn(wider);
    const again = status();
    assert.equal(again?.status, "needs-sign-in", "tokens for other access are not used");
    assert.equal(new URL(again?.sign_in_url ?? "").searchParams.get("scope"), "read write");
  } finally {
    await cleanup();
  }
});

test("a sign-in that comes back declined, or from another server, is refused", async () => {
  const { mcp, remote, add, status, cleanup } = await setup();
  try {
    const d = add();
    await mcp.signIn(d);
    const first = remote.approve(status()?.sign_in_url ?? "");
    await assert.rejects(mcp.oauthFinish({ ...first, iss: "https://elsewhere.example.com" }), /another server/);
    await mcp.signIn(d);
    const second = remote.approve(status()?.sign_in_url ?? "");
    await assert.rejects(mcp.oauthFinish({ state: second.state, error: "access_denied" }), /declined/);
    assert.notEqual(status()?.status, "ready");
  } finally {
    await cleanup();
  }
});

test("a server given its own Authorization header is never sent to a sign-in page", async () => {
  const { mcp, remote, status, cleanup } = await setup();
  try {
    mcp.config.setGlobal("northwind", { url: `${remote.base}/mcp`, headers: { Authorization: "Bearer at-none" } });
    const d = mcp.find("global", "northwind");
    assert.ok(d);
    const r = await mcp.test(d);
    assert.equal(r.ok, false);
    assert.equal(status()?.sign_in_url, undefined);
    assert.equal(remote.state.registered.length, 0);
  } finally {
    await cleanup();
  }
});

async function waitReady(status: () => { status: string } | undefined) {
  const until = Date.now() + 10_000;
  while (status()?.status !== "ready") {
    if (Date.now() > until) assert.fail(`not ready: ${status()?.status}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
