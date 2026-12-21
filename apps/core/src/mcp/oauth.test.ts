import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { createMcp } from "./manager.ts";

/**
 * A remote MCP server behind OAuth, as the spec describes it: 401 with its resource metadata, an authorization server
 * with dynamic registration and PKCE, tokens that expire, and a refresh grant.
 */
async function oauthServer() {
  let base = "";
  const state = {
    registered: [] as Array<Record<string, unknown>>,
    authorizeUrl: undefined as URL | undefined,
    codes: new Map<string, { challenge: string; scope: string }>(),
    valid: new Set<string>(),
    refreshes: 0,
  };
  let n = 0;
  const json = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", base);
    let body = "";
    for await (const chunk of req) body += chunk;
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp")
      return json(res, 200, {
        resource: `${base}/mcp`,
        authorization_servers: [base],
        scopes_supported: ["read", "write"],
        resource_name: "Northwind",
      });
    if (url.pathname === "/.well-known/oauth-authorization-server")
      return json(res, 200, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    if (url.pathname === "/register") {
      const meta = JSON.parse(body) as Record<string, unknown>;
      state.registered.push(meta);
      return json(res, 201, { ...meta, client_id: `client-${state.registered.length}` });
    }
    if (url.pathname === "/token") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "authorization_code") {
        const code = state.codes.get(form.get("code") ?? "");
        const challenge = createHash("sha256")
          .update(form.get("code_verifier") ?? "")
          .digest("base64url");
        if (!code || code.challenge !== challenge) return json(res, 400, { error: "invalid_grant" });
        const access = `at-${++n}`;
        state.valid.add(access);
        return json(res, 200, {
          access_token: access,
          token_type: "Bearer",
          expires_in: 3600,
          refresh_token: "rt-1",
          scope: code.scope,
        });
      }
      if (form.get("grant_type") === "refresh_token" && form.get("refresh_token") === "rt-1") {
        state.refreshes++;
        const access = `at-${++n}`;
        state.valid.add(access);
        return json(res, 200, { access_token: access, token_type: "Bearer", expires_in: 3600 });
      }
      return json(res, 400, { error: "invalid_grant" });
    }
    if (url.pathname === "/mcp") {
      const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      if (!state.valid.has(token))
        return json(
          res,
          401,
          { error: "unauthorized" },
          { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` },
        );
      if (req.method !== "POST") {
        res.writeHead(405);
        return res.end();
      }
      const msg = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string } };
      if (msg.id === undefined) {
        res.writeHead(202);
        return res.end();
      }
      const result =
        msg.method === "initialize"
          ? {
              protocolVersion: msg.params?.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: "northwind", version: "1" },
            }
          : { tools: [{ name: "read_page", inputSchema: { type: "object" } }] };
      return json(res, 200, { jsonrpc: "2.0", id: msg.id, result });
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** What the owner's browser does on the sign-in page: approve, and come back with the code. */
  const approve = (page: string) => {
    const at = new URL(page);
    state.authorizeUrl = at;
    const code = `code-${state.codes.size + 1}`;
    state.codes.set(code, {
      challenge: at.searchParams.get("code_challenge") ?? "",
      scope: at.searchParams.get("scope") ?? "",
    });
    return { code, state: at.searchParams.get("state") ?? "", iss: base };
  };
  return { base, state, approve, close: () => new Promise<void>((r) => server.close(() => r())) };
}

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
