import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

/**
 * A remote MCP server behind OAuth, as the spec describes it: 401 with its resource metadata, an authorization server
 * with dynamic registration and PKCE, tokens that expire, and a refresh grant.
 */
export async function oauthServer(
  opts: {
    /** The address it says it has, when a test stands between it and its clients. */
    base?: string;
    /** What its authorization server announces instead of the usual. */
    announce?: Record<string, unknown>;
    /** Its authorization server's own address, when it is another one. */
    issuer?: string;
    /** Where its 401 says the resource metadata is. */
    metadata?: string;
  } = {},
) {
  let base = "";
  const state = {
    registered: [] as Array<Record<string, unknown>>,
    authorizeUrl: undefined as URL | undefined,
    codes: new Map<string, { challenge: string; scope: string }>(),
    valid: new Set<string>(),
    refreshes: 0,
    seen: [] as Array<{ host: string; path: string; key: string | undefined; authorization: string | undefined }>,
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
    state.seen.push({
      host: String(req.headers.host).replace(/:\d+$/, ""),
      path: url.pathname,
      key: req.headers["x-api-key"]?.toString(),
      authorization: req.headers.authorization,
    });
    const issuer = opts.issuer ?? base;
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp")
      return json(res, 200, {
        resource: `${base}/mcp`,
        authorization_servers: [issuer],
        scopes_supported: ["read", "write"],
        resource_name: "Northwind",
      });
    if (url.pathname === "/.well-known/oauth-authorization-server")
      return json(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        registration_endpoint: `${issuer}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        ...opts.announce,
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
          {
            "www-authenticate": `Bearer resource_metadata="${opts.metadata ?? `${base}/.well-known/oauth-protected-resource/mcp`}"`,
          },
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
  const port = (server.address() as AddressInfo).port;
  base = opts.base ?? `http://127.0.0.1:${port}`;
  /** What the owner's browser does on the sign-in page: approve, and come back with the code. */
  const approve = (page: string) => {
    const at = new URL(page);
    state.authorizeUrl = at;
    const code = `code-${state.codes.size + 1}`;
    state.codes.set(code, {
      challenge: at.searchParams.get("code_challenge") ?? "",
      scope: at.searchParams.get("scope") ?? "",
    });
    return { code, state: at.searchParams.get("state") ?? "", iss: opts.issuer ?? base };
  };
  return {
    base,
    port,
    state,
    approve,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((r) => server.close(() => r()));
    },
  };
}

export const core = () => startCore({ llm: scriptedLlm(() => say("ok")) });
type Env = Awaited<ReturnType<typeof core>>;
type Remote = Awaited<ReturnType<typeof oauthServer>>;

export const status = async (env: Env, name = "northwind", project?: string) =>
  (await env.client.call("mcp.list", project ? { project } : {})).servers.find((s) => s.name === name);
export const ready = (env: Env, name = "northwind") =>
  waitFor(async () => (await status(env, name))?.status === "ready", `${name} to be ready`, { ms: 10_000 });
export const signIn = async (env: Env, name = "northwind", project?: string) =>
  (await env.client.call("mcp.signIn", { scope: "global", server: name, ...(project ? { project } : {}) })).server;
/** The whole sign-in, up to a server ready with its tools. */
export async function signedIn(env: Env, remote: Remote, name = "northwind") {
  const page = (await signIn(env, name)).sign_in_url;
  assert.ok(page, "it names a page to open");
  await env.client.call("mcp.oauth_finish", remote.approve(page));
  await ready(env, name);
}
