// APX signs in to a remote MCP server itself (OAuth 2.1, what the MCP spec asks of clients): the SDK finds the
// authorization server, registers APX, and builds the PKCE request; APX keeps the tokens as one of its own secrets and
// takes the browser back on the panel's /oauth/mcp page, which hands the code to `mcp.oauth_finish`.

import { createHash, randomBytes } from "node:crypto";
import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { badRequest } from "../errors.ts";
import { mcpOAuthSecret } from "../secret-names.ts";
import type { Secrets } from "../secrets.ts";
import type { McpDef } from "./config.ts";
import { serviceIcon } from "./service-icon.ts";

/** The panel route a server's sign-in page sends the browser back to. */
const OAUTH_PATH = "/oauth/mcp";
const FLOW_MS = 10 * 60_000;
const DEFAULT_CLIENT = "APX";

/** What APX keeps for one server: its registration with the server, the tokens and the access they were asked for. */
type Stored = {
  redirect?: string;
  client_name?: string;
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  scope?: string;
};

type Who = Pick<McpDef, "scope" | "project_id" | "name" | "url" | "oauth">;

/** One sign-in waiting on the owner's browser: finished once, by its state. */
type Flow = {
  provider: McpAuth;
  serverUrl: string;
  name: string;
  exp: number;
  done(error?: Error): void;
};

export type McpAuth = OAuthClientProvider & {
  /** Settles once the owner finished the sign-in page (tokens saved) or it failed. */
  signedIn(): Promise<void>;
  /** Whether the server sent the owner to a sign-in page in this start. */
  asked: boolean;
  /** Who hears the page to open; after the start, a sign-in lost mid-use. */
  onRedirect: (url: string) => void;
};

export function createMcpOAuth(deps: {
  secrets: Secrets;
  /** This core's own loopback address. */
  origin: () => string;
  now?: () => number;
  fetch?: typeof fetch;
}) {
  const now = deps.now ?? Date.now;
  const flows = new Map<string, Flow>();
  const discovery = new Map<string, OAuthDiscoveryState>();

  /** One secret per server and address: a server moved elsewhere signs in again. */
  const secretOf = (d: Who) =>
    mcpOAuthSecret(
      createHash("sha256")
        .update(JSON.stringify([d.scope, d.project_id ?? "", d.name, d.url ?? ""]))
        .digest("hex")
        .slice(0, 16),
    );
  const read = (d: Who): Stored => {
    const raw = deps.secrets.resolve(`secret://${secretOf(d)}`);
    if (!raw) return {};
    try {
      return JSON.parse(raw) as Stored;
    } catch {
      return {};
    }
  };
  const write = (d: Who, next: Stored) => deps.secrets.set(secretOf(d), JSON.stringify(next));
  const redirect = () => `${deps.origin().replace(/\/$/, "")}${OAUTH_PATH}`;
  const clientName = (d: Who) => d.oauth?.client_name ?? DEFAULT_CLIENT;
  const scopeOf = (d: Who) => d.oauth?.scope ?? "";
  const sweep = () => {
    for (const [state, f] of flows) if (f.exp < now()) flows.delete(state);
  };

  /** The OAuth client for one start of a server; `onRedirect` hears the sign-in page when one is needed. */
  function provider(d: Who, serverUrl: string, onRedirect: (url: string) => void): McpAuth {
    let verifier = "";
    let state = "";
    let settle!: { ok: () => void; fail: (e: Error) => void };
    const finished = new Promise<void>((ok, fail) => {
      settle = { ok, fail };
    });
    finished.catch(() => {});
    const key = secretOf(d);
    const p: McpAuth = {
      asked: false,
      onRedirect,
      signedIn: () => finished,
      get redirectUrl() {
        return redirect();
      },
      get clientMetadata(): OAuthClientMetadata {
        return {
          client_name: clientName(d),
          redirect_uris: [redirect()],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          ...(scopeOf(d) ? { scope: scopeOf(d) } : {}),
        };
      },
      state() {
        state = randomBytes(24).toString("base64url");
        return state;
      },
      // A registration made for another return address or under another name is made again.
      clientInformation() {
        const s = read(d);
        return s.redirect === redirect() && s.client_name === clientName(d) ? s.client : undefined;
      },
      saveClientInformation(client) {
        const { tokens: _t, ...rest } = read(d);
        write(d, { ...rest, client, redirect: redirect(), client_name: clientName(d) });
      },
      // Tokens asked for other access are not used: the owner changed the scope, so they sign in again.
      tokens() {
        const s = read(d);
        return (s.scope ?? "") === scopeOf(d) ? s.tokens : undefined;
      },
      saveTokens(tokens) {
        write(d, { ...read(d), tokens, scope: scopeOf(d) });
      },
      redirectToAuthorization(url) {
        sweep();
        p.asked = true;
        flows.set(state || (url.searchParams.get("state") ?? ""), {
          provider: p,
          serverUrl,
          name: d.name,
          exp: now() + FLOW_MS,
          done: (error) => (error ? settle.fail(error) : settle.ok()),
        });
        // The SDK asks for every scope the server lists; the owner's choice wins when they made one.
        if (scopeOf(d)) url.searchParams.set("scope", scopeOf(d));
        p.onRedirect(url.toString());
      },
      saveCodeVerifier(v) {
        verifier = v;
      },
      codeVerifier() {
        if (!verifier) throw new Error("no sign-in under way");
        return verifier;
      },
      saveDiscoveryState(s) {
        discovery.set(key, s);
      },
      discoveryState() {
        return discovery.get(key);
      },
      invalidateCredentials(what) {
        const s = read(d);
        if (what === "all") deps.secrets.set(key, null);
        else if (what === "client") write(d, { ...s, client: undefined, tokens: undefined });
        else if (what === "tokens") write(d, { ...s, tokens: undefined });
        else if (what === "discovery") discovery.delete(key);
      },
    };
    return p;
  }

  return {
    redirect,
    provider,
    /** Whether APX holds a sign-in for this server (tokens for the access it asks now). */
    status(d: Who): { signed_in: boolean; scope?: string; client_name?: string } | undefined {
      const s = read(d);
      if (!d.oauth && !s.client && !s.tokens) return undefined;
      return {
        signed_in: Boolean(s.tokens) && (s.scope ?? "") === scopeOf(d),
        ...(scopeOf(d) ? { scope: scopeOf(d) } : {}),
        client_name: clientName(d),
      };
    },
    /** Forgets a server's sign-in (removed, or the owner signs out). */
    forget(d: Who) {
      discovery.delete(secretOf(d));
      if (deps.secrets.has(`secret://${secretOf(d)}`)) deps.secrets.set(secretOf(d), null);
    },
    /**
     * The browser came back: the code is exchanged for tokens here, and the start waiting on it goes on by itself.
     * `exchange` is the SDK's own (auth()), passed in so this module never loads the SDK at import.
     */
    async finish(
      p: { state: string; code?: string | undefined; error?: string | undefined; iss?: string | undefined },
      exchange: (provider: McpAuth, serverUrl: string, code: string) => Promise<void>,
    ): Promise<{ name: string; service?: string; icon?: string }> {
      sweep();
      const flow = flows.get(p.state);
      if (!flow) throw badRequest("This sign-in is no longer waiting: start it again from APX");
      flows.delete(p.state);
      if (p.error || !p.code) {
        const error = new Error(
          p.error === "access_denied" ? "You declined the sign-in" : "The sign-in did not finish",
        );
        flow.done(error);
        throw badRequest(error.message);
      }
      // The answer must come from the server this request went to (RFC 9207), when it says who it is.
      const issuer = flow.provider.discoveryState?.() as OAuthDiscoveryState | undefined;
      const expected = issuer?.authorizationServerMetadata?.issuer;
      if (p.iss && expected && p.iss.replace(/\/$/, "") !== expected.replace(/\/$/, "")) {
        const error = new Error("The sign-in came back from another server");
        flow.done(error);
        throw badRequest(error.message);
      }
      try {
        await exchange(flow.provider, flow.serverUrl, p.code);
      } catch (err) {
        const error = new Error(`The server did not take the sign-in: ${err instanceof Error ? err.message : err}`);
        flow.done(error);
        throw badRequest(error.message);
      }
      flow.done();
      const service = issuer?.resourceMetadata?.resource_name;
      const icon = await serviceIcon(flow.serverUrl, deps.fetch).catch(() => undefined);
      return { name: flow.name, ...(service ? { service } : {}), ...(icon ? { icon } : {}) };
    },
  };
}
