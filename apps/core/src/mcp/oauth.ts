// APX signs in to a remote MCP server itself (OAuth 2.1, what the MCP spec asks of clients): the SDK finds the
// authorization server, registers APX, and builds the PKCE request; APX keeps the tokens as one of its own secrets and
// takes the browser back on the panel's /oauth/mcp page, which hands the code to `mcp.oauth_finish`.

import { createHash, randomBytes } from "node:crypto";
import { signInAddress } from "@apx/protocol/browser-urls";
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
import { serverFetch } from "./egress.ts";
import { serviceIcon } from "./service-icon.ts";

/** The panel route a server's sign-in page sends the browser back to. */
const OAUTH_PATH = "/oauth/mcp";
const FLOW_MS = 10 * 60_000;
const DEFAULT_CLIENT = "APX";

/** What APX keeps for one server: its registration with the server, the tokens and the access they were asked for. */
type Stored = {
  /** Whose sign-in this is, so it can go when that server does. */
  server?: SignInServer;
  redirect?: string;
  client_name?: string;
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  scope?: string;
};

export type SignInServer = Pick<McpDef, "scope" | "project_id" | "name" | "values_of" | "extension_id">;
/** A server at the address it runs at now, its variables and settings filled in. */
type Who = SignInServer & Pick<McpDef, "oauth"> & { address: string };

/** One sign-in waiting on the owner's browser: finished once, by its state. */
type Flow = {
  provider: McpAuth;
  address: string;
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
  /** What every request to the server and for its sign-in goes through. */
  fetch: typeof fetch;
};

export function createMcpOAuth(deps: {
  secrets: Secrets;
  /** This core's own loopback address. */
  origin: () => string;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const flows = new Map<string, Flow>();
  const discovery = new Map<string, OAuthDiscoveryState>();

  /** One secret per server, values and address it really runs at: moved elsewhere, it signs in again. */
  const secretOf = (d: Who) =>
    mcpOAuthSecret(
      createHash("sha256")
        .update(JSON.stringify([d.scope, d.project_id ?? "", d.values_of ?? "", d.name, d.address]))
        .digest("hex")
        .slice(0, 16),
    );
  const read = (key: string): Stored => {
    const raw = deps.secrets.resolve(`secret://${key}`);
    if (!raw) return {};
    try {
      return JSON.parse(raw) as Stored;
    } catch {
      return {};
    }
  };
  const drop = (key: string) => {
    discovery.delete(key);
    if (deps.secrets.has(`secret://${key}`)) deps.secrets.set(key, null);
  };
  const redirect = () => `${deps.origin().replace(/\/$/, "")}${OAUTH_PATH}`;
  const clientName = (d: Who) => d.oauth?.client_name ?? DEFAULT_CLIENT;
  const scopeOf = (d: Who) => d.oauth?.scope ?? "";
  const sweep = () => {
    for (const [state, f] of flows) if (f.exp < now()) flows.delete(state);
  };

  /**
   * The OAuth client for one start of a server; `onRedirect` hears the sign-in page when one is needed. `headers` are
   * the owner's own for the server.
   */
  function provider(d: Who, headers: Record<string, string>, onRedirect: (url: string) => void): McpAuth {
    let verifier = "";
    let state = "";
    let settle!: { ok: () => void; fail: (e: Error) => void };
    const finished = new Promise<void>((ok, fail) => {
      settle = { ok, fail };
    });
    finished.catch(() => {});
    const key = secretOf(d);
    const { scope: at, project_id, name, values_of, extension_id } = d;
    const server: SignInServer = { scope: at, project_id, name, values_of, extension_id };
    const write = (next: Stored) => deps.secrets.set(key, JSON.stringify({ ...next, server }));
    const p: McpAuth = {
      asked: false,
      onRedirect,
      fetch: serverFetch(d.address, headers),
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
        const s = read(key);
        return s.redirect === redirect() && s.client_name === clientName(d) ? s.client : undefined;
      },
      saveClientInformation(client) {
        const { tokens: _t, ...rest } = read(key);
        write({ ...rest, client, redirect: redirect(), client_name: clientName(d) });
      },
      // Tokens asked for other access are not used: the owner changed the scope, so they sign in again.
      tokens() {
        const s = read(key);
        return (s.scope ?? "") === scopeOf(d) ? s.tokens : undefined;
      },
      saveTokens(tokens) {
        write({ ...read(key), tokens, scope: scopeOf(d) });
      },
      redirectToAuthorization(url) {
        // The page is the server's word, and it is opened by the system: anything but the web would run something.
        if (!signInAddress(d.address)) throw new Error("APX signs in only to a server at an https address");
        if (!signInAddress(url)) throw new Error("The server's sign-in page is not at an https address: not opened");
        sweep();
        p.asked = true;
        flows.set(state || (url.searchParams.get("state") ?? ""), {
          provider: p,
          address: d.address,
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
        const s = read(key);
        if (what === "all") deps.secrets.set(key, null);
        else if (what === "client") write({ ...s, client: undefined, tokens: undefined });
        else if (what === "tokens") write({ ...s, tokens: undefined });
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
      const s = read(secretOf(d));
      if (!d.oauth && !s.client && !s.tokens) return undefined;
      return {
        signed_in: Boolean(s.tokens) && (s.scope ?? "") === scopeOf(d),
        ...(scopeOf(d) ? { scope: scopeOf(d) } : {}),
        client_name: clientName(d),
      };
    },
    /**
     * Forgets the sign-ins no server uses: `now` says where a server runs today, "gone" when there is none, or
     * undefined when it cannot be told (its project's folder is away), which keeps them.
     */
    forgetUnused(now: (server: SignInServer) => Who | "gone" | undefined) {
      for (const { name: key } of deps.secrets.list()) {
        if (!key.startsWith(mcpOAuthSecret("")) || !deps.secrets.has(`secret://${key}`)) continue;
        const { server } = read(key);
        const at = server ? now(server) : "gone";
        if (at && (at === "gone" || secretOf(at) !== key)) drop(key);
      }
    },
    /**
     * The browser came back: the code is exchanged for tokens here, and the start waiting on it goes on by itself.
     * `exchange` is the SDK's own (auth()), passed in so this module never loads the SDK at import.
     */
    async finish(
      p: { state: string; code?: string | undefined; error?: string | undefined; iss?: string | undefined },
      exchange: (provider: McpAuth, address: string, code: string) => Promise<void>,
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
        await exchange(flow.provider, flow.address, p.code);
      } catch (err) {
        const error = new Error(`The server did not take the sign-in: ${err instanceof Error ? err.message : err}`);
        flow.done(error);
        throw badRequest(error.message);
      }
      flow.done();
      const service = issuer?.resourceMetadata?.resource_name;
      const icon = await serviceIcon(flow.address, flow.provider.fetch).catch(() => undefined);
      return { name: flow.name, ...(service ? { service } : {}), ...(icon ? { icon } : {}) };
    },
  };
}
