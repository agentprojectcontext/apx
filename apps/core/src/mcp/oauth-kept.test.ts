import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { projectSecretName } from "../secrets.ts";
import { removeDir, tempDir } from "../testkit/platform.ts";
import { core, oauthServer, signedIn, signIn, status } from "./oauth-server.test-support.ts";

/** Takes a folder elsewhere by copy: Windows refuses to rename one whose `.apx/` the core is watching. */
async function carry(from: string, to: string): Promise<void> {
  fs.cpSync(from, to, { recursive: true });
  await removeDir(from);
}

const kept = (env: Awaited<ReturnType<typeof core>>) =>
  env.core.secrets.list().filter((s) => s.name.startsWith("mcp-oauth-")).length;

test("a server whose variable now points elsewhere signs in again: the first one's tokens stay out of it", async () => {
  const env = await core();
  const first = await oauthServer();
  const second = await oauthServer();
  try {
    await env.client.call("secrets.set", { name: "acme_host", value: first.base });
    await env.client.call("mcp.set", { name: "northwind", server: { url: "secret://acme_host/mcp" } });
    await signedIn(env, first);
    await env.client.call("secrets.set", { name: "acme_host", value: second.base });
    assert.equal((await status(env))?.oauth?.signed_in ?? false, false);
    const s = await signIn(env);
    assert.equal(s.status, "needs-sign-in");
    assert.ok(s.sign_in_url?.startsWith(second.base), "discovery is not reused either");
    assert.equal(second.state.registered.length, 1);
    assert.deepEqual(
      second.state.seen.filter((x) => x.authorization),
      [],
      "no token of the first server reaches the second",
    );
  } finally {
    await env.core.close();
    await env.cleanup();
    await first.close();
    await second.close();
  }
});

test("a project's own value for a server's address has a sign-in of its own", async () => {
  const env = await core();
  const shared = await oauthServer();
  const own = await oauthServer();
  const folder = tempDir("apx-oauth-project-");
  try {
    const { project } = await env.client.call("projects.register", { path: folder.path, init: true });
    await env.client.call("secrets.set", { name: "acme_host", value: shared.base });
    await env.client.call("mcp.set", { name: "northwind", server: { url: "secret://acme_host/mcp" } });
    await signedIn(env, shared);
    env.core.secrets.set(projectSecretName(project.id, "acme_host"), own.base);
    const s = await signIn(env, "northwind", project.id);
    assert.ok(s.sign_in_url?.startsWith(own.base));
    assert.deepEqual(
      own.state.seen.filter((x) => x.authorization),
      [],
    );
    assert.equal((await status(env))?.oauth?.signed_in, true, "the shared one is still signed in");
  } finally {
    await env.core.close();
    await env.cleanup();
    await shared.close();
    await own.close();
    await folder.remove();
  }
});

test("a sign-in goes when its server is removed or moves to another address", async () => {
  const env = await core();
  const remote = await oauthServer();
  try {
    const server = { url: `${remote.base}/mcp` };
    await env.client.call("mcp.set", { name: "northwind", server });
    await signedIn(env, remote);
    assert.equal(kept(env), 1);
    await env.client.call("mcp.set", { name: "northwind", server: { ...server, enabled: false } });
    assert.equal(kept(env), 1, "turned off, it keeps its sign-in");
    await env.client.call("mcp.set", { name: "northwind", server: { url: `${remote.base}/other` } });
    assert.equal(kept(env), 0);

    await env.client.call("mcp.set", { name: "northwind", server });
    await signedIn(env, remote);
    await env.client.call("mcp.set", { name: "northwind", server: null });
    assert.equal(kept(env), 0);
    // One nobody can tell the owner of (its record is not one APX writes now) goes too.
    env.core.secrets.set("mcp-oauth-0123456789abcdef", JSON.stringify({ tokens: { access_token: "x" } }));
    await env.client.call("mcp.set", { name: "other", server });
    assert.equal(kept(env), 0);
  } finally {
    await env.core.close();
    await env.cleanup();
    await remote.close();
  }
});

test("a project's sign-in stays while its folder is away, and goes with the project", async () => {
  const env = await core();
  const remote = await oauthServer();
  const folder = tempDir("apx-oauth-away-");
  const away = `${folder.path}-away`;
  try {
    const { project } = await env.client.call("projects.register", { path: folder.path, init: true });
    await env.client.call("mcp.set", { name: "northwind", project: project.id, server: { url: `${remote.base}/mcp` } });
    const target = { scope: "project" as const, server: "northwind", project: project.id };
    const page = (await env.client.call("mcp.signIn", target)).server.sign_in_url;
    assert.ok(page);
    await env.client.call("mcp.oauth_finish", remote.approve(page));
    const touch = () => env.client.call("mcp.set", { name: "unrelated", server: null });
    await carry(folder.path, away);
    await touch();
    assert.equal(kept(env), 1);
    await carry(away, folder.path);
    await env.client.call("projects.unregister", { project: project.id });
    await touch();
    assert.equal(kept(env), 0);
  } finally {
    await env.core.close();
    await env.cleanup();
    await remote.close();
    await folder.remove();
  }
});

test("an extension's sign-in outlives turning it off, and goes when a setting moves it or it is removed", async () => {
  const env = await core();
  const remote = await oauthServer();
  const source = tempDir("apx-oauth-extension-");
  try {
    fs.writeFileSync(
      path.join(source.path, "apx-extension.json"),
      JSON.stringify({
        manifest: 2,
        id: "acme_shop",
        name: "Acme",
        version: "1.0.0",
        settings: [{ name: "address", label: "Address", type: "string", required: true }],
        mcp: { shop: { url: "setting://address/mcp" } },
      }),
    );
    await env.client.call("extensions.install", { path: source.path });
    const move = (address: string) => env.client.call("extensions.settings", { id: "acme_shop", values: { address } });
    await move(remote.base);
    await env.client.call("extensions.enable", { id: "acme_shop", enabled: true });
    const page = async () => {
      const at = (await env.client.call("extensions.list", {})).extensions.find((e) => e.id === "acme_shop");
      const { server } = await env.client.call("mcp.signIn", {
        scope: "global",
        server: "acme_shop-shop",
        connection_generation: at?.connection_generation,
      });
      assert.ok(server.sign_in_url, server.error);
      return server.sign_in_url;
    };
    await env.client.call("mcp.oauth_finish", remote.approve(await page()));
    assert.equal(kept(env), 1);
    await env.client.call("extensions.enable", { id: "acme_shop", enabled: false });
    assert.equal(kept(env), 1);
    await env.client.call("extensions.enable", { id: "acme_shop", enabled: true });
    await move("https://mcp.acme.example");
    assert.equal(kept(env), 0);
    await move(remote.base);
    await env.client.call("mcp.oauth_finish", remote.approve(await page()));
    assert.equal(kept(env), 1);
    await env.client.call("extensions.remove", { id: "acme_shop" });
    assert.equal(kept(env), 0);
  } finally {
    await env.core.close();
    await env.cleanup();
    await remote.close();
    await source.remove();
  }
});
