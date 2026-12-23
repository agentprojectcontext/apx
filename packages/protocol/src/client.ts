// Client SDK used by terminal, web, desktop, mobile and nodes. Uses only web-standard
// fetch/WebSocket so the same file runs in Node 24, browsers, Electron and React Native.
// It holds no zod: the core validates params and results, so a browser never downloads the schema registry.

import { isLocalSpeechRequest, LOCAL_SPEECH_DEADLINE_MS, PROTOCOL_VERSION } from "./constants.ts";
import type { Actor, ApxErrorShape, ClientRole, EventFrame, ServerFrame, WelcomeFrame } from "./frames.ts";
import type { MethodName, Params, Result } from "./methods.ts";
import { secureRequestKey } from "./request-key.ts";

export {
  AGENT_NAMES,
  ARTIFACT_FILE_EXT,
  BROWSER_TAB_IDLE_MIN,
  CALENDAR_LEAD,
  CHANNEL_DEFAULTS,
  CHECK_EVERY,
  CHROME_VIA,
  channelKindRules,
  DAILY_MEMORY_CALLS,
  DOCUMENT_MAX_BYTES,
  ErrorCode,
  EXTENSION_ARCHIVE_EXT,
  EXTENSION_ARCHIVE_MAX,
  PERSON_RELATIONS,
  PROTOCOL_VERSION,
  pairingLink,
  QUIET_HOURS,
  randomAgentName,
  SUPER_AGENT_ID,
  SURFACE_STATE_MAX,
  supportsAudienceConsult,
  TURN_STEPS,
  UPLOAD_LIMITS,
} from "./constants.ts";

export { draftKeys, secureRequestKey } from "./request-key.ts";

export class ApxError extends Error {
  readonly code: ApxErrorShape["code"];
  readonly detail: unknown;
  readonly retryable: boolean;
  constructor(shape: ApxErrorShape) {
    super(shape.message);
    this.name = "ApxError";
    this.code = shape.code;
    this.detail = shape.detail;
    this.retryable = shape.retryable ?? false;
  }
}

/** Methods whose server deadline exceeds the default: the client must wait longer than the server (rule 9). */
function clientDeadline(method: string, params: unknown, fallback: number): number {
  if (method === "media.get" && (params as { variant?: string })?.variant === "preview") return 75000;
  if (method === "environments.control") return 20_000;
  if (method === "environments.command") return 60_000;
  if (method === "engines.usage") return 35_000;
  if (method === "channels.email_history") return 100_000;
  if (method === "browser.handoff") return ((params as { timeout_s?: number })?.timeout_s ?? 300) * 1000 + 20_000;
  if (method === "browser.import_cookies") return 130_000;
  // Opening a tab in the owner's Chrome may start Chrome first and wait for its extension (the server: about 30 s).
  if (method === "browser.open" && (params as { chrome?: unknown })?.chrome === true) return 40_000;
  if (method === "mcp.call") return 180_000;
  if (method === "mcp.describe" || method === "mcp.tools" || method === "mcp.test" || method === "mcp.signIn")
    return 45_000;
  if (method === "system.import_v1") return 60_000;
  // Importing skills may clone a repository (the server gives up at 60 s).
  if (method === "skills.preview" || method === "skills.import") return 90_000;
  // An update installs dependencies and builds the panel; a check fetches from the remote.
  if (method === "system.update") return 25 * 60_000;
  if (method === "system.updates" || method === "system.update_prepare") return 120_000;
  // A tool called by an external harness can run as long as the longest tool (ask_owner waits up to 16 min).
  if (method === "harness.call") return 17 * 60_000;
  // Listing models may start each agent CLI to ask it.
  if (method === "models.list") return 150_000;
  // Summarizing waits on an auxiliary model call of up to 90 s.
  if (method === "threads.compact") return 120_000;
  // A side question waits on one model call of up to 60 s.
  if (method === "threads.aside") return 75_000;
  // A homelab GPU may queue an image for minutes (the server gives up at 11); speech at 2.
  if (method === "media.image") return 12 * 60_000;
  if (method === "media.speak") return isLocalSpeechRequest(params) ? LOCAL_SPEECH_DEADLINE_MS + 30_000 : 150_000;
  if (method === "media.transcribe") return 190_000;
  // Base64 uploads need time to cross a slow connection to a remote core.
  if (method === "media.upload") return 120_000;
  // A widget's video can be 15 MB, base64 over a slow link to a remote core.
  if (method === "surfaces.media") return 120_000;
  // An artifact's fetch waits up to 30 s on the outside API; a bundle may carry a 50 MB database.
  if (method === "surfaces.fetch") return 45_000;
  if (method === "surfaces.export" || method === "surfaces.import") return 180_000;
  // A 20 MB .apxext over a slow link, or one the core downloads (server: 60 s) and checks against the catalog (10 s).
  if (method === "extensions.inspect" || method === "extensions.install" || method === "extensions.pack")
    return 120_000;
  // Reading a catalog clones its repository and checks each plugin's license (server: 90 s per git step).
  if (method === "extensions.catalog_add" || method === "extensions.catalog_sync") return 240_000;
  // A companion app (an .apk) may be 20 MB, base64.
  if (method === "extensions.companion_file") return 120_000;
  // A 20 MB export over a slow link to a remote core; the server stops importing at 90 s.
  if (method === "instance.preview_import" || method === "instance.import") return 150_000;
  // Indexing every note by meaning may take a while on a local model.
  if (method === "memory.reindex") return 10 * 60_000;
  // Listing reads every session's head; importing copies whole histories and their images.
  if (method === "sessions.projects") return 60_000;
  if (method === "sessions.import") return 5 * 60_000;
  // A Hermes import copies its skills too (skills.import's budget).
  if (method === "hermes.preview" || method === "hermes.import") return 90_000;
  // A long chat is read in stretches by the auxiliary model; the server stops taking notes at 8 min.
  if (method === "sessions.digest") return 11 * 60_000;
  // The owner's phone is asked again under each of a chat's addresses, then each file is downloaded (server: 150 s).
  if (method === "channels.recover") return 170_000;
  // The public address may wait 15 s for ngrok, or on three Tailscale commands of up to 5 s each.
  if (method === "webhooks.set") return 45_000;
  if (method === "access.set") return 30_000;
  // Compacting a big store rewrites the whole database file once (the core blocks while it runs).
  if (method === "storage.compact") return 30 * 60_000;
  // Counting and removing old files walks the commands' output folder (the core stops it at 30 s).
  if (method === "storage.old" || method === "storage.old.clear" || method === "storage.uploads.clear") return 120_000;
  if (method === "runs.wait") return ((params as { timeout_s?: number })?.timeout_s ?? 60) * 1000 + 10_000;
  return fallback;
}

export interface SocketTransport {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void, options?: { once?: boolean }): void;
  addEventListener(type: "open" | "error" | "close", listener: () => void, options?: { once?: boolean }): void;
}

/** What the client reads from an HTTP answer, so a native transport can stand in for `fetch`. */
export type ClientReply = Pick<Response, "status" | "json" | "ok" | "arrayBuffer"> & {
  headers: Pick<Headers, "get">;
};

export type ClientOptions = {
  /** Base URL of the core, e.g. http://127.0.0.1:7440 */
  url: string;
  token?: string;
  client?: { name: string; version: string };
  timeoutMs?: number;
  /** Native runtimes inject their secure UUID source instead of a browser crypto global. */
  requestKey?: () => string;
  /** A native transport that rejects redirects during device enrollment. */
  post?: (
    url: string,
    request: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
  ) => Promise<ClientReply>;
  /** Native nodes can inject a transport that tears down a revoked connection immediately. */
  socketFactory?: (url: string) => SocketTransport;
  /** "agent" for clients driven by a model (e.g. `apx mcp`): they never get the human's controls. */
  actor?: Actor;
  /** An outside app's client token (clients.create): it acts as a model, limited to its scopes. */
  clientToken?: string;
  /** Cancels calls and live sockets of this client, on top of each call's own deadline. */
  signal?: AbortSignal;
};

/**
 * Reads safe to send again after the connection reset before an answer: no effect, nothing one-time. Named by
 * convention so the client needs no registry; a test checks that no method with an effect matches.
 */
/** The call may have reached the core, but its answer never came back: only the same key may ask again. */
export const answerLost = (error: unknown) => !(error instanceof ApxError);

export const isRepeatableRead = (method: string) => /\.(get|list|pending|status|search)$/.test(method);

export class ApxClient {
  readonly #opts: Required<Omit<ClientOptions, "token" | "clientToken" | "signal">> & {
    token?: string;
    clientToken?: string;
    signal?: AbortSignal;
  };

  constructor(opts: ClientOptions) {
    this.#opts = {
      client: { name: "apx-client", version: "0.0.0" },
      timeoutMs: 15_000,
      actor: "human",
      requestKey: secureRequestKey,
      post: (url, request) => fetch(url, request),
      socketFactory: (url) => new WebSocket(url),
      ...opts,
      url: opts.url.replace(/\/$/, ""),
    };
  }

  /** The same client, its calls also cancelled by `signal` (a console aborting the command it is waiting on). */
  withSignal(signal: AbortSignal): ApxClient {
    return new ApxClient({
      ...this.#opts,
      signal: this.#opts.signal ? AbortSignal.any([this.#opts.signal, signal]) : signal,
    });
  }

  /** Request/response over HTTP. Same handlers as the socket: POST /rpc/<method>. */
  async call<M extends MethodName>(method: M, params: Params<M>, idem?: string): Promise<Result<M>> {
    const res = await this.#request(method, params, idem);
    const body = (await res.json()) as { ok: boolean; result?: unknown; error?: ApxErrorShape };
    if (!body.ok || body.error) {
      throw new ApxError(body.error ?? { code: "internal", message: `HTTP ${res.status}` });
    }
    return body.result as Result<M>;
  }

  async #request<M extends MethodName>(method: M, params: Params<M>, idem?: string, binary = false) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (binary) headers.accept = "application/octet-stream";
    if (this.#opts.token) headers.authorization = `Bearer ${this.#opts.token}`;
    if (this.#opts.actor === "agent") headers["x-apx-actor"] = "agent";
    if (this.#opts.clientToken) headers["x-apx-client"] = this.#opts.clientToken;
    // Every call carries a key: the core uses it only for methods with effects, so the client needs no registry.
    headers["idempotency-key"] = idem ?? this.#opts.requestKey();
    const deadline = AbortSignal.timeout(clientDeadline(method, params, this.#opts.timeoutMs));
    const url = `${this.#opts.url}/rpc/${method}`;
    const request = {
      method: "POST",
      headers,
      body: JSON.stringify(params ?? {}),
      signal: this.#opts.signal ? AbortSignal.any([this.#opts.signal, deadline]) : deadline,
    };
    let res: ClientReply;
    try {
      res = await this.#opts.post(url, request);
    } catch (error) {
      const code = (error as { cause?: { code?: unknown } } | undefined)?.cause?.code;
      // Only a read is safe to repeat here; effects and one-time results must never be replayed.
      if (!isRepeatableRead(method) || request.signal.aborted || (code !== "ECONNRESET" && code !== "UND_ERR_SOCKET"))
        throw error;
      res = await this.#opts.post(url, request);
    }
    return res;
  }

  /** Only retry the current block, never replay a write to the consumer. */
  async downloadMedia(
    id: string,
    write: (chunk: Uint8Array<ArrayBuffer> | string, total: number) => void,
    variant?: "poster" | "preview",
  ) {
    let offset = 0;
    let total: number | undefined;
    for (;;) {
      let part: { chunk: Uint8Array<ArrayBuffer>; bytes: number; mime: string } | undefined;
      try {
        part = await this.#mediaBlock(id, offset, total, variant);
      } catch (error) {
        if (error instanceof ApxError || this.#opts.signal?.aborted) throw error;
        part = await this.#mediaBlock(id, offset, total, variant);
      }
      if (!part) {
        if (variant) throw new Error("Preview unsupported");
        const legacy = await this.call("media.get", { id });
        write(legacy.data, legacy.bytes);
        return { bytes: legacy.bytes, mime: legacy.mime };
      }
      write(part.chunk, part.bytes);
      offset += part.chunk.length;
      total = part.bytes;
      if (offset === total) return { bytes: total, mime: part.mime };
    }
  }

  async #mediaBlock(id: string, offset: number, total: number | undefined, variant?: "poster" | "preview") {
    const res = await this.#request("media.get", { id, offset, variant }, undefined, true);
    if (!res.ok || res.headers.get("content-type") !== "application/octet-stream") {
      const { error } = (await res.json()) as { error?: ApxErrorShape };
      if (!offset && error?.code === "bad_request" && error.message === "invalid params") return undefined;
      throw new ApxError(error ?? { code: "internal", message: "File unavailable" });
    }
    const bytes = Number(res.headers.get("x-apx-size") ?? NaN);
    const chunk = new Uint8Array(await res.arrayBuffer());
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < offset ||
      (total !== undefined && total !== bytes) ||
      res.headers.get("x-apx-offset") !== String(offset) ||
      chunk.length !== Math.min(variant ? 256 * 1024 : 1024 * 1024, bytes - offset)
    )
      throw new Error("Incomplete download");
    return { chunk, bytes, mime: decodeURIComponent(res.headers.get("x-apx-type") ?? "application/octet-stream") };
  }

  /**
   * An effect call whose answer may be lost on the way (the deadline passed, the connection dropped) is asked again
   * with the same key: the core joins the call still running or answers from the one that finished, never runs it
   * twice. A refusal from the core is not repeated.
   */
  async callOnce<M extends MethodName>(method: M, params: Params<M>, key: string, tries = 3): Promise<Result<M>> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.call(method, params, key);
      } catch (error) {
        if (!answerLost(error) || this.#opts.signal?.aborted || attempt >= tries) throw error;
      }
    }
  }

  /** Opens a live socket (hello → welcome), then req/res + events over one connection. */
  async connect(role: ClientRole = "operator", caps: string[] = []): Promise<ApxSocket> {
    const signal = this.#opts.signal;
    signal?.throwIfAborted();
    const token = this.#opts.token ? `?token=${encodeURIComponent(this.#opts.token)}` : "";
    const wsUrl = `${this.#opts.url.replace(/^http/, "ws")}/ws${token}`;
    const socket = new ApxSocket(wsUrl, this.#opts.timeoutMs, this.#opts.requestKey, this.#opts.socketFactory);
    const abort = () => socket.close();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      await socket.open({
        t: "hello",
        protocol: PROTOCOL_VERSION,
        client: this.#opts.client,
        role,
        caps,
        actor: this.#opts.actor,
      });
      signal?.throwIfAborted();
      void socket.closed.then(() => signal?.removeEventListener("abort", abort));
      return socket;
    } catch (error) {
      signal?.removeEventListener("abort", abort);
      socket.close();
      signal?.throwIfAborted();
      throw error;
    }
  }
}

const FRAME_TYPES = new Set(["welcome", "req", "res", "event"]);

/** The frame's kind is checked, not its whole shape: the core is the side that validates. */
function parseFrame(data: string): ServerFrame | undefined {
  try {
    const f = JSON.parse(data) as { t?: unknown };
    return f && typeof f === "object" && FRAME_TYPES.has(f.t as string) ? (f as ServerFrame) : undefined;
  } catch {
    return undefined;
  }
}

export type RequestHandler = (method: string, params: unknown) => Promise<unknown>;

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export class ApxSocket {
  #ws: SocketTransport | undefined;
  #seq = 0;
  #pending = new Map<string, Pending>();
  #listeners = new Set<(event: EventFrame) => void>();
  #handler: RequestHandler | undefined;
  #eventSeq = 0;
  welcome: WelcomeFrame | undefined;
  readonly url: string;
  readonly timeoutMs: number;
  readonly #requestKey: () => string;

  readonly #socketFactory: (url: string) => SocketTransport;

  constructor(
    url: string,
    timeoutMs: number,
    requestKey = secureRequestKey,
    socketFactory = (url: string): SocketTransport => new WebSocket(url),
  ) {
    this.url = url;
    this.timeoutMs = timeoutMs;
    this.#requestKey = requestKey;
    this.#socketFactory = socketFactory;
  }

  open(hello: unknown): Promise<WelcomeFrame> {
    return new Promise((resolve, reject) => {
      const ws = this.#socketFactory(this.url);
      this.#ws = ws;
      const timer = setTimeout(() => {
        reject(new Error("welcome timeout"));
        ws.close();
      }, this.timeoutMs);
      ws.addEventListener("open", () => ws.send(JSON.stringify(hello)));
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("socket error"));
        ws.close();
      });
      ws.addEventListener("close", () => {
        clearTimeout(timer);
        if (!this.welcome) reject(new Error("socket closed before welcome"));
        this.#failAll(new Error("socket closed"));
      });
      ws.addEventListener("message", (msg) => {
        const f = parseFrame(String(msg.data));
        if (!f) return;
        if (f.t === "welcome") {
          clearTimeout(timer);
          this.welcome = f;
          resolve(f);
        } else if (f.t === "res") {
          const p = this.#pending.get(f.id);
          if (!p) return;
          this.#pending.delete(f.id);
          clearTimeout(p.timer);
          if (f.ok) p.resolve(f.result);
          else p.reject(new ApxError(f.error));
        } else if (f.t === "req") {
          void this.#serve(f.id, f.method, f.params);
        } else {
          for (const l of this.#listeners) l(f);
        }
      });
    });
  }

  async call<M extends MethodName>(method: M, params: Params<M>, idem?: string): Promise<Result<M>> {
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error("socket not open");
    const id = `r${++this.#seq}`;
    const requestKey = idem ?? this.#requestKey();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.#pending.delete(id);
          reject(new ApxError({ code: "timeout", message: `${method} timed out` }));
        },
        clientDeadline(method, params, this.timeoutMs),
      );
      this.#pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ t: "req", id, method, params, idem: requestKey }));
    });
    return raw as Result<M>;
  }

  /** Node role: answer requests the core sends to this client (e.g. browser.* for a "browser" node). */
  onRequest(handler: RequestHandler): void {
    this.#handler = handler;
  }

  /** Node role: push an event (tab updated, control changed…). */
  emit(stream: string, type: string, payload: unknown): void {
    this.#ws?.send(JSON.stringify({ t: "event", stream, seq: ++this.#eventSeq, type, payload }));
  }

  get closed(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.#ws || this.#ws.readyState === WebSocket.CLOSED) resolve();
      else this.#ws.addEventListener("close", () => resolve(), { once: true });
    });
  }

  async #serve(id: string, method: string, params: unknown): Promise<void> {
    let body: object;
    if (!this.#handler) {
      body = { ok: false, error: { code: "unknown_method", message: `client does not serve ${method}` } };
    } else {
      try {
        body = { ok: true, result: await this.#handler(method, params) };
      } catch (err) {
        body = {
          ok: false,
          error:
            err instanceof ApxError
              ? { code: err.code, message: err.message }
              : { code: "internal", message: err instanceof Error ? err.message : String(err) },
        };
      }
    }
    this.#ws?.send(JSON.stringify({ t: "res", id, ...body }));
  }

  onEvent(listener: (event: EventFrame) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  close(): void {
    this.#ws?.close();
  }

  #failAll(err: Error): void {
    for (const p of this.#pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.#pending.clear();
  }
}
