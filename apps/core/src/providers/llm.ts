// The one way the core calls a model API. Walks the models it is given (the router's order), retries what is worth
// retrying and moves down the list for this call only (the next call starts from the top again).
import type { ProviderConfig } from "../config.ts";
import { parseRef } from "../domain/refs.ts";
import type { Secrets } from "../secrets.ts";
import { anthropicMessages } from "./anthropic-messages.ts";
import { chatgptResponses } from "./chatgpt-responses.ts";
import { isGpt62, officialGpt62 } from "./gpt-62.ts";
import { openaiChat } from "./openai-chat.ts";
import type { RefusedKeys } from "./refused-keys.ts";
import {
  type ChatItem,
  type Completion,
  type ModelFailure,
  ProviderError,
  type ToolSpec,
  type Transport,
  type Usage,
} from "./types.ts";
import { imageLimit, readsImages } from "./vision.ts";
import { contextLimits, contextWindow, type WindowLookup } from "./windows.ts";

export type LlmRequest = {
  /**
   * Models to try in order, as "provider/model" (or a provider alone: its configured models). The router decides
   * the order; this gateway only walks it, per call.
   */
  models: string[];
  messages: ChatItem[];
  tools: ToolSpec[];
  signal: AbortSignal;
  onText?: ((soFar: string) => void) | undefined;
  /** What the model says of its reasoning so far (a summary), for models that send one. */
  onThinking?: ((soFar: string) => void) | undefined;
  /** Stable per conversation (a thread id), for providers' prompt caches. */
  cacheKey?: string | undefined;
  maxOutputTokens?: number | undefined;
  /**
   * One try only: no retry, no token renewal, no next model. For a call that must never be sent twice (a Flow's
   * model step); the default keeps every other caller's retries.
   */
  once?: boolean | undefined;
  /** Called synchronously right before the request goes out; throwing stops it from being sent. */
  onDispatch?: (() => void) | undefined;
  /** A reasoning effort for this call only; it lowers the model's own, never raises it. */
  lighter?: string | undefined;
};

/** Reasoning efforts, least first, as the transports that take one name them. */
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh"];

/** The effort a call runs at: `lighter` when it is below the model's own (unset counts as medium). */
function callEffort(own: string | undefined, lighter: string | undefined): string | undefined {
  if (!lighter || !EFFORTS.includes(lighter)) return own;
  const at = EFFORTS.indexOf(own ?? "medium");
  return at === -1 || EFFORTS.indexOf(lighter) < at ? lighter : own;
}

export type Llm = {
  /** Providers that have a key, for health and the UI ("gemini, anthropic"). */
  label(): string;
  contextWindow?: WindowLookup;
  readsImages?(ref: string): boolean | undefined;
  complete(req: LlmRequest): Promise<Completion>;
};

const TRANSPORTS: Record<ProviderConfig["transport"], Transport> = {
  "openai-chat": openaiChat,
  "anthropic-messages": anthropicMessages,
  "chatgpt-responses": chatgptResponses,
};

type Target = { provider: ProviderConfig; model: string; effort?: string | undefined };

/** A provider signed in rather than keyed (oauth:<name>): whether it is, and a fresh token with its headers. */
export type SignIn = {
  has(): boolean;
  credentials(): Promise<{ token: string; headers: Record<string, string> }>;
  /** A fresh token after the API refused the current one. */
  renew?(): Promise<{ token: string; headers: Record<string, string> }>;
};

/** The key reference of a provider that needs none (a local server). */
export const NO_KEY = "none";

/** Tries on one model before the next one: a brief overload or 429 should not end a long job. */
const ATTEMPTS = 4;
/** The first wait between tries; each next one doubles, with jitter, up to RETRY_MAX_MS. */
const RETRY_BASE_MS = 800;
const RETRY_MAX_MS = 8000;
/** A Retry-After this short is waited for on the same model; a longer one moves on. */
const RETRY_AFTER_MAX_MS = 30_000;
/**
 * The longest a model at its usage limit is passed over before it is asked again, whatever reset it gave: the owner may
 * add credit or change plan before then (DECISIONS.md#d-317).
 */
const HOLD_MAX_MS = 5 * 60_000;

/** How long to wait before trying the same model again, or undefined when its limit lifts too late to wait for. */
export function retryWait(err: ProviderError, attempt: number, baseMs: number, now = Date.now()): number | undefined {
  if (err.resetsAt) {
    const until = Date.parse(err.resetsAt) - now;
    if (until > RETRY_AFTER_MAX_MS) return undefined;
    if (until > 0) return until;
  }
  const backoff = Math.min(RETRY_MAX_MS, baseMs * 2 ** attempt);
  return Math.round(backoff / 2 + Math.random() * (backoff / 2));
}

/** A wait the turn's signal cuts short. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

export function createLlm(opts: {
  /** Read on every call: a provider the owner adds or changes applies to the next one. */
  providers: () => ProviderConfig[];
  secrets: Secrets;
  /** Told which keys a provider refused or took, so the panel can say one no longer works. */
  keys?: RefusedKeys;
  firstByteMs: number | ((provider: ProviderConfig, single: boolean) => number);
  fetchImpl?: typeof fetch;
  retryDelayMs?: number;
  /** Bytes of an image the log references (base64), read only right before a call. */
  media?: (id: string) => MediaBytes | Promise<MediaBytes>;
  /** Sign-ins by key reference ("oauth:chatgpt"). */
  signIns?: Record<string, SignIn>;
  now?: () => number;
}): Llm {
  const { secrets } = opts;
  const now = opts.now ?? Date.now;
  /**
   * Models whose usage limit has not lifted, by ref: later calls go to the next model at once instead of asking it
   * again on every turn, for at most HOLD_MAX_MS; the stop still carries the provider's reset (engine/provider-limit.ts).
   */
  const held = new Map<string, { until: number; error: ProviderError }>();

  function targets(refs: string[]): Target[] {
    return refs.flatMap((ref) => {
      const { engine, model, effort } = parseRef(ref);
      const provider = opts.providers().find((p) => p.id === engine);
      if (!provider) return [];
      return model ? [{ provider, model, effort }] : provider.models.map((m) => ({ provider, model: m }));
    });
  }

  function endpoint(ref: string) {
    const { engine } = parseRef(ref);
    return () => opts.providers().find((p) => p.id === engine);
  }

  return {
    contextWindow: (ref) => contextWindow(ref, endpoint(ref)),
    readsImages: (ref) => readsImages(ref, endpoint(ref)),
    label() {
      const ids = opts
        .providers()
        .filter((p) => p.key === NO_KEY || secrets.has(p.key) || Boolean(opts.signIns?.[p.key]?.has()))
        .map((p) => p.id);
      return ids.length ? ids.join(", ") : "none";
    },
    async complete(req) {
      const all = targets(req.models);
      const list = req.once ? all.slice(0, 1) : all;
      if (!list.length)
        throw new ProviderError(
          "model_gone",
          `no model to run (${req.models.join(", ") || "none chosen"}); pick one in Settings → Engines and models`,
        );
      let last: ProviderError | undefined;
      const limited: ProviderError[] = [];
      // A key or a model the owner must fix: told as such even when another model hit a limit.
      let broken: ProviderError | undefined;
      // A request one model refused (its format, an image too big for it) is that model's alone: it never hides
      // another model's limit, so the stopped turn still resumes at the reset (engine/provider-limit.ts).
      let refused: ProviderError | undefined;
      const skipped = new Set<string>();
      const failed: ModelFailure[] = [];
      let overInput = 0;
      // A model that failed for a passing reason may answer when asked again, even while the others are limited.
      let passing = false;
      const need = tokensOf(req);
      const messages = await withImageBytes(req.messages, opts.media);
      // A model known not to read images refuses a call carrying any: it gets the words alone.
      const wordsOnly = withoutImages(messages);
      // A model that failed after streaming part of an answer must not leave that part on screen.
      let streamed = false;
      const onText =
        req.onText &&
        ((s: string) => {
          streamed = true;
          req.onText?.(s);
        });
      for (const t of list) {
        if (skipped.has(t.provider.id)) continue;
        const ref = `${t.provider.id}/${t.model}`;
        const requestedEffort = callEffort(t.effort, req.lighter);
        const gpt62 =
          officialGpt62(t.provider.base_url, t.model) ||
          (t.provider.transport === "chatgpt-responses" && isGpt62(t.model));
        const effort = gpt62 && (requestedEffort === "none" || requestedEffort === "minimal") ? "low" : requestedEffort;
        const hold = held.get(ref);
        if (hold && hold.until > now()) {
          // What the provider said when it was held, so the owner can tell a real plan limit from a misread one.
          const said = hold.error.message.slice(ref.length + 2, ref.length + 202);
          failed.push({ model: ref, why: `its usage limit has not lifted yet (${said})` });
          limited.push(hold.error);
          continue;
        }
        held.delete(ref);
        const { window, maxInput } = contextLimits(ref, () => t.provider);
        const inputLimit = maxInput ?? window;
        if (inputLimit && need > inputLimit) {
          overInput++;
          const limit = maxInput ? "input limit" : "context";
          failed.push({
            model: ref,
            why: `its ${limit} (${kTokens(inputLimit)}) is smaller than this chat (${kTokens(need)})`,
          });
          continue;
        }
        const imageCap = imageLimit(ref);
        if (
          imageCap !== undefined &&
          messages.reduce((n, m) => n + (m.role === "user" ? (m.images?.length ?? 0) : 0), 0) > imageCap
        ) {
          const why = `accepts at most ${imageCap} images per request; remove an image or choose another model`;
          refused ??= new ProviderError("bad_request", why);
          failed.push({ model: ref, why });
          continue;
        }
        // A local server (Ollama, LM Studio) needs no key; a signed-in plan gets a fresh token per call.
        const signIn = opts.signIns?.[t.provider.key];
        let headers: Record<string, string> | undefined;
        let key: string | undefined;
        if (signIn) {
          try {
            const c = signIn.has() ? await signIn.credentials() : undefined;
            key = c?.token;
            headers = c?.headers;
          } catch (err) {
            last = new ProviderError("auth", `${t.provider.id}: ${err instanceof Error ? err.message : String(err)}`);
            failed.push({ model: ref, why: `signed out (${last.message.slice(t.provider.id.length + 2, 200)})` });
          }
        } else key = t.provider.key === NO_KEY ? "" : secrets.resolve(t.provider.key);
        if (key === undefined || (key === "" && t.provider.key !== NO_KEY)) {
          skipped.add(t.provider.id);
          if (failed.at(-1)?.model !== ref) failed.push({ model: ref, why: signIn ? "not signed in" : "no API key" });
          continue;
        }
        let renewedToken = false;
        const attempts = req.once ? 1 : ATTEMPTS;
        for (let attempt = 0; attempt < attempts; attempt++) {
          req.signal.throwIfAborted();
          req.onDispatch?.();
          try {
            const out = await TRANSPORTS[t.provider.transport]({
              baseUrl: t.provider.base_url,
              key,
              model: t.model,
              effort,
              headers,
              messages: readsImages(ref, () => t.provider) === false ? wordsOnly : messages,
              tools: req.tools,
              signal: req.signal,
              cacheKey: req.cacheKey,
              maxOutputTokens: req.maxOutputTokens,
              onText,
              onThinking: req.onThinking,
              firstByteMs:
                typeof opts.firstByteMs === "number"
                  ? opts.firstByteMs
                  : opts.firstByteMs(t.provider, all.length === 1 && !req.once),
              fetchImpl: opts.fetchImpl ?? fetch,
            });
            if (!signIn && key) opts.keys?.worked(t.provider.id, key);
            if (t.provider.transport === "openai-chat") checkNotCut(out.usage, need);
            return {
              ...out,
              model: ref,
              ...(window !== undefined ? { fallbackWindow: window } : {}),
              ...(effort ? { effort } : {}),
              ...(failed.length ? { failed } : {}),
            };
          } catch (err) {
            if (req.signal.aborted) throw req.signal.reason ?? err;
            last = err instanceof ProviderError ? err : new ProviderError("network", String(err));
            last.message = `${ref}: ${last.message}`;
            // Only a 401 says the key is no good: a 403 can be one request a good key may not make.
            if (last.status === 401 && !signIn && key) opts.keys?.refused(t.provider.id, key);
            // A plan's token can be refused before it says it expires: renew it once and try again.
            if (last.kind === "auth" && signIn?.renew && !renewedToken && !req.once) {
              renewedToken = true;
              try {
                const c = await signIn.renew();
                key = c.token;
                headers = c.headers;
                attempt--;
                continue;
              } catch (renewErr) {
                last.message += ` (sign-in could not be renewed: ${renewErr instanceof Error ? renewErr.message : String(renewErr)})`;
              }
            }
            // Auth and a rejected request rule out the whole provider for this call; quota is often per model
            // (Gemini), so the provider's next model still gets a try.
            if (last.kind === "auth" || last.kind === "bad_request") skipped.add(t.provider.id);
            if (!last.retryable || attempt === attempts - 1) break;
            const wait = retryWait(last, attempt, opts.retryDelayMs ?? RETRY_BASE_MS);
            // A limit that lifts later than a short pause goes to the next model now (engine/provider-limit.ts).
            if (wait === undefined) break;
            await pause(wait, req.signal);
          }
        }
        if (last) failed.push({ model: ref, why: last.message.slice(ref.length + 2, ref.length + 302) });
        if (last?.limit) {
          limited.push(last);
          const until = Math.min(
            last.resetsAt ? Date.parse(last.resetsAt) : Number.POSITIVE_INFINITY,
            now() + HOLD_MAX_MS,
          );
          held.set(ref, { until, error: new ProviderError(last.kind, last.message, last.resetsAt) });
        }
        if (last?.retryable && !last.limit) passing = true;
        if (last && (last.kind === "auth" || last.kind === "model_gone")) broken ??= last;
        if (last?.kind === "bad_request") refused ??= last;
        if (streamed) {
          streamed = false;
          req.onText?.("");
        }
      }
      // Every model's reason, not only the last one's: the owner needs to see why the first choice failed.
      const reasons = failed.map((f) => `${f.model}: ${f.why}`).join("\n");
      if (limited.length && !broken) throw limitError(limited, reasons, passing);
      // Every model passed over because the chat no longer fits it: the chat must shrink, no key is at fault.
      const tooLong = overInput > 0 && overInput === failed.length;
      throw new ProviderError(
        broken?.kind ?? refused?.kind ?? last?.kind ?? (tooLong ? "context" : "auth"),
        reasons || last?.message || "no usable model provider",
      );
    },
  };
}

/**
 * Some model of the chain hit its provider's limit, none answered and nothing needs the owner's fix: the work waits
 * for a limit to lift. It can go on at the earliest reset any of them gave.
 */
function limitError(limited: ProviderError[], reasons: string, passing: boolean): ProviderError {
  const kind = limited.some((e) => e.kind === "quota") ? "quota" : "rate_limit";
  const resets = limited.flatMap((e) => (e.resetsAt ? [e.resetsAt] : [])).sort();
  return new ProviderError(kind, reasons, resets[0], passing);
}

/**
 * A rough token count of a call (four characters each), enough to tell a 60k chat from a 4k window. Encrypted
 * reasoning is left out: its base64 runs to megabytes in a long turn, while the provider reads it as far fewer tokens.
 */
function tokensOf(req: LlmRequest): number {
  const words = JSON.stringify(req.messages, (k, v) => (k === "encrypted_content" ? undefined : v));
  return Math.ceil((words.length + JSON.stringify(req.tools).length) / 4);
}

const kTokens = (n: number) => `${Math.round(n / 1000)}k tokens`;

/**
 * A local server (Ollama) cuts a prompt longer than its context length without saying so: the model then answers
 * without the system prompt or the tools. The cut reports exactly its context length (4096, 8192…) as the input, far
 * below what was sent. Any other small figure is a prompt cache counting only new tokens, not a cut.
 */
function checkNotCut(usage: Usage | undefined, need: number): void {
  const n = usage?.input ?? 0;
  const contextSized = n >= 2048 && (n & (n - 1)) === 0;
  if (!contextSized || need < 8_000 || n * 3 > need) return;
  throw new ProviderError(
    "context",
    `the server read only ${kTokens(n)} of this chat (${kTokens(need)}): raise its context length`,
  );
}

function withoutImages(messages: ChatItem[]): ChatItem[] {
  return messages.map((m) => {
    if (m.role !== "user" || !m.images) return m;
    const { images: _i, ...rest } = m;
    return rest;
  });
}

/** Images a call carries at most: the newest ones; older ones stay named in their message's text. */
const MAX_CALL_IMAGES = 4;

type MediaBytes = { mime: string; data: string } | undefined;

/**
 * Images travel as references in the log; their bytes join only this call, newest first up to the cap (an image no
 * longer on disk is dropped).
 */
async function withImageBytes(
  messages: ChatItem[],
  media: ((id: string) => MediaBytes | Promise<MediaBytes>) | undefined,
): Promise<ChatItem[]> {
  let room = MAX_CALL_IMAGES;
  const out: ChatItem[] = [];
  for (const m of messages.toReversed()) {
    if (m.role !== "user" || !m.images?.length) {
      out.push(m);
      continue;
    }
    const images = [];
    for (const i of m.images.toReversed()) {
      if (room <= 0) break;
      const got = await media?.(i.media_id);
      if (!got) continue;
      room--;
      images.push({ ...i, mime: got.mime, data: got.data });
    }
    out.push({ ...m, images: images.toReversed() });
  }
  return out.toReversed();
}
