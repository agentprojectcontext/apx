// The model catalog: what each engine can run, asked to the engine itself (never a list in code).
// - providers (built-in harness): GET <base>/models (OpenAI-compatible) or /v1/models (Anthropic);
// - Claude Code: the Agent SDK's supportedModels();
// - Codex: `codex debug models`;
// - ACP agents (OpenCode, Qwen Code…): the models a fresh session offers.
// Results are cached in settings for a day; a refresh asks again.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { CatalogEngine as CatalogEngineSchema, type CatalogEngine as ProtocolCatalogEngine } from "@apx/protocol";
import type { ProviderConfig } from "../config.ts";
import type { Store } from "../domain/store.ts";
import { errorMessage } from "../errors.ts";
import { type AcpAgent, acpAgents, acpEngine, openSession } from "../harness/acp/agents.ts";
import { which } from "../harness/detect.ts";
import { harnessEnv } from "../harness/env.ts";
import { ONESHOT, type OneshotId } from "../harness/oneshot.ts";
import { NO_KEY } from "../providers/llm.ts";
import { localModelIds } from "../providers/local-models.ts";
import type { Secrets } from "../secrets.ts";
import { EMBED_NAME } from "../services/local-embed.ts";
import { codexVersion } from "./codex-version.ts";
import { FREE_ROUTER, starterModel } from "./starter.ts";

const run = promisify(execFile);
const TTL_MS = 24 * 3600_000;

export type CatalogModel = {
  id: string;
  name: string;
  description?: string;
  chat: boolean;
  efforts?: string[];
  default_effort?: string;
};
export type CatalogEngine = ProtocolCatalogEngine;

/**
 * Where an engine's list is kept. The version moves whenever more is read from an engine (efforts were added later),
 * so a list kept by an older APX is asked again instead of hiding what is new for a day.
 */
const cacheKey = (id: string) => `catalog.v2:${id}`;

/** An engine's last fetched model list, kept per engine; none when unset or unreadable. */
export function cachedCatalog(store: Store, id: string): CatalogEngine | undefined {
  const raw = store.settings.get(cacheKey(id));
  if (!raw) return undefined;
  try {
    const r = CatalogEngineSchema.safeParse(JSON.parse(raw));
    return r.success ? { ...r.data, models: classifyModels(r.data.models) } : undefined;
  } catch {
    return undefined;
  }
}

// Ids that name models an agent's turn cannot run on (speech, embeddings, images, music, live audio, guards,
// providers' own agents…); they stay listed but are not offered for agents.
const NOT_CHAT =
  /(embed|tts|audio|speech|transcri|whisper|image|imagen|veo|dall-e|moderation|aqa|realtime|lyria|nano-banana|omni|robotics|computer-use|deep-research|antigravity|guard|orpheus|translate|(^|[-/])live([-/]|$)|(^|[/])gemini-decision-\d+(?:[-:]|$)|(^|[/])flux2-klein(?:[-:]|$)|(^|[/])(?:bge-m3|voyage-(?:code-)?4)(?::[^/]+)?$)/i;

const DECISION_MODEL = /(^|[/])(?:gpt-6-luna-decision|jev-1\.13(?:-free)?|jev-1\.14)(?::[^/]+)?$/i;
const WORLD_MODEL = /(^|[/])genie-4$/i;
const GEMINI_RETIRED = new Set([
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-3.1-flash-lite-preview",
  "gemini-3.5-flash",
  "gemini-3.7-flash",
  "gemini-4-argon",
]);

/** Only world simulation is excluded across sources; discovery heuristics do not override a source's own policy. */
function classifyModels(models: CatalogModel[]): CatalogModel[] {
  return models.map((m) => ({ ...m, chat: m.chat && !WORLD_MODEL.test(m.id) }));
}

/** A model as a provider's list gives it; OpenRouter says what it supports, Groq whether it still runs. */
type Listed = {
  id: string;
  display_name?: string;
  name?: string;
  active?: boolean;
  type?: string;
  modalities?: { output?: string[] };
  capabilities?: { tools?: { supported?: boolean } };
  supported_parameters?: string[];
  architecture?: { output_modalities?: string[] };
};

/** An agent's turn needs text out and, when the provider says what a model supports, tool calls. */
function runsTurns(m: Listed, id: string): boolean {
  if (NOT_CHAT.test(id) || DECISION_MODEL.test(id) || WORLD_MODEL.test(id)) return false;
  if (m.type && /^(decision|embedding|image|audio|video|speech|rerank)$/i.test(m.type)) return false;
  if (m.capabilities?.tools?.supported === false) return false;
  if (m.supported_parameters && !m.supported_parameters.includes("tools")) return false;
  return [m.architecture?.output_modalities, m.modalities?.output].every((out) => !out || out.includes("text"));
}

/** A provider's list as the catalog keeps it: models it says are switched off are left out. */
export function fromProviderList(data: ReadonlyArray<Listed>): CatalogModel[] {
  return data
    .filter((m) => m.active !== false)
    .map((m) => {
      const id = m.id.replace(/^models\//, "");
      return { id, name: m.display_name ?? m.name ?? id, chat: runsTurns(m, id) };
    });
}

async function providerModels(p: ProviderConfig, key: string, fetchImpl: typeof fetch): Promise<CatalogModel[]> {
  const base = p.base_url.replace(/\/$/, "");
  const res =
    p.transport === "anthropic-messages"
      ? await fetchImpl(`${base}/v1/models?limit=100`, {
          headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
          signal: AbortSignal.timeout(10_000),
        })
      : await fetchImpl(`${base}/models`, {
          headers: { authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(10_000),
        });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return fromProviderList(((await res.json()) as { data?: Listed[] }).data ?? []);
}

async function claudeModels(): Promise<CatalogModel[]> {
  const bin = await which("claude");
  if (!bin) throw new Error("not installed");
  const ac = new AbortController();
  // Streaming-input mode with no message: the session starts, answers the catalog question and is closed.
  const idle = (async function* () {
    await new Promise<void>((resolve) => ac.signal.addEventListener("abort", () => resolve(), { once: true }));
  })();
  // Loaded here, not at startup: the SDK is large and only this question needs it.
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  const q = query({
    prompt: idle as AsyncIterable<never>,
    options: { abortController: ac, pathToClaudeCodeExecutable: bin, settingSources: [], env: harnessEnv("claude") },
  });
  try {
    const list = await Promise.race([
      q.supportedModels(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 30_000)),
    ]);
    // `value` is what the SDK accepts (an alias like "default" or a model id); the resolved id goes in the description.
    return list.map((m) => ({
      id: m.value,
      name: m.displayName,
      ...(m.description || m.resolvedModel
        ? {
            description: [m.description, m.resolvedModel && m.resolvedModel !== m.value ? `→ ${m.resolvedModel}` : ""]
              .filter(Boolean)
              .join(" "),
          }
        : {}),
      chat: true,
      ...(m.supportsEffort && m.supportedEffortLevels?.length ? { efforts: [...m.supportedEffortLevels] } : {}),
    }));
  } finally {
    ac.abort();
  }
}

/** A model as Codex's list gives it (`codex debug models`, or the plan's own /models). */
type CodexListed = {
  slug: string;
  display_name?: string;
  description?: string;
  visibility?: string;
  priority?: number;
  supported_reasoning_levels?: Array<{ effort?: string }>;
  default_reasoning_level?: string;
};

function fromCodexList(models: CodexListed[] | undefined): CatalogModel[] {
  return (models ?? [])
    .filter((m) => m.visibility !== "hide")
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999))
    .map((m) => ({
      id: m.slug,
      name: m.display_name ?? m.slug,
      ...(m.description ? { description: m.description } : {}),
      chat: true,
      ...(m.supported_reasoning_levels?.length
        ? { efforts: m.supported_reasoning_levels.flatMap((l) => (l.effort ? [l.effort] : [])) }
        : {}),
      ...(m.default_reasoning_level ? { default_effort: m.default_reasoning_level } : {}),
    }));
}

async function codexModels(): Promise<CatalogModel[]> {
  const bin = await which("codex");
  if (!bin) throw new Error("not installed");
  const { stdout } = await run(bin, ["debug", "models"], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
  return fromCodexList((JSON.parse(stdout) as { models?: CodexListed[] }).models);
}

/**
 * The plan's models, asked to the plan itself (the list Codex fetches). The server hides models newer than the
 * client says it is, so it is told the Codex version installed here, or a recent one.
 */
async function planModels(base: string, creds: PlanCredentials, fetchImpl: typeof fetch): Promise<CatalogModel[]> {
  const res = await fetchImpl(`${base.replace(/\/$/, "")}/models?client_version=${await codexVersion()}`, {
    headers: { authorization: `Bearer ${creds.token}`, accept: "application/json", ...creds.headers },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return fromCodexList(((await res.json()) as { models?: CodexListed[] }).models);
}

/** Opens a session in an empty folder only to read the models it offers, then closes it. */
async function acpModels(agent: AcpAgent, home: string): Promise<CatalogModel[]> {
  const binary = await which(agent.command);
  if (!binary) throw new Error("not installed");
  const cwd = path.join(home, "work");
  fs.mkdirSync(cwd, { recursive: true });
  const s = await openSession(agent, { binary, cwd });
  try {
    return s.models.map((m) => ({ id: m.id, name: m.name, chat: true }));
  } finally {
    await s.close();
  }
}

/** A signed-in plan's token and the headers its API wants. */
export type PlanCredentials = { token: string; headers: Record<string, string> };

export type Catalog = ReturnType<typeof createCatalog>;

export function createCatalog(deps: {
  store: Store;
  secrets: Secrets;
  providers: () => ProviderConfig[];
  home: string;
  fetchImpl?: typeof fetch;
  /** Tests replace the CLI-backed lists. */
  harnessLists?: Partial<Record<"claude" | "codex", () => Promise<CatalogModel[]>>>;
  acpList?: (agent: AcpAgent) => Promise<CatalogModel[]>;
  /** Looks for model apps on this computer not found yet, before the list is read. */
  discover?: () => Promise<void>;
  /** Signed-in plans by key reference: their models are asked to the plan with its sign-in. */
  signIns?: Record<string, { has(): boolean; credentials(): Promise<PlanCredentials> }>;
}) {
  const { store, secrets } = deps;
  const inflight = new Map<string, Promise<CatalogEngine>>();

  const cached = (id: string) => cachedCatalog(store, id);

  async function load(base: Omit<CatalogEngine, "models" | "available">, list: () => Promise<CatalogModel[]>) {
    try {
      const models = classifyModels(await list());
      const entry: CatalogEngine = { ...base, available: true, models, fetched_at: new Date().toISOString() };
      store.settings.set(cacheKey(base.id), JSON.stringify(entry));
      return entry;
    } catch (err) {
      const prev = cached(base.id);
      const why = errorMessage(err);
      // A local app that was closed: its models stay listed, so an agent using one still shows it, but unavailable.
      if (base.local) return { ...base, available: false, models: prev?.models ?? [] };
      // A failed refresh keeps the last good list, marked stale.
      return prev?.models.length
        ? {
            ...prev,
            access: base.access,
            detail: `could not refresh (${why}); showing the list from ${prev.fetched_at}`,
          }
        : { ...base, available: false, detail: why, models: [] };
    }
  }

  function engines(): Array<{
    base: Omit<CatalogEngine, "models" | "available">;
    list: () => Promise<CatalogModel[]>;
  }> {
    const out: Array<{ base: Omit<CatalogEngine, "models" | "available">; list: () => Promise<CatalogModel[]> }> = [
      {
        base: { id: "claude", kind: "harness", label: "Claude Code" },
        list: deps.harnessLists?.claude ?? claudeModels,
      },
      { base: { id: "codex", kind: "harness", label: "Codex" }, list: deps.harnessLists?.codex ?? codexModels },
      ...(Object.keys(ONESHOT) as OneshotId[]).map((id) => ({
        base: { id, kind: "harness" as const, label: ONESHOT[id].label },
        list: async () => {
          if (!(await which(ONESHOT[id].binary))) throw new Error(`${ONESHOT[id].binary} is not installed`);
          return [{ id: "default", name: "CLI default", chat: true }];
        },
      })),
      ...acpAgents(store).map((a) => ({
        base: { id: acpEngine(a), kind: "harness" as const, label: a.label },
        list: () => (deps.acpList ? deps.acpList(a) : acpModels(a, deps.home)),
      })),
    ];
    for (const p of deps.providers()) {
      out.push({
        base: {
          id: p.id,
          kind: "provider",
          access: deps.signIns?.[p.key] || p.transport === "chatgpt-responses" ? "plan" : "api",
          label: p.label || p.id,
          ...(p.local ? { local: true } : {}),
        },
        list: async () => {
          // Embedding-only models on a local app go under the non-chat ones, as memory's setup tells them apart.
          if (p.local && !p.models.length)
            return (await localModelIds(p.base_url, deps.fetchImpl)).map((id) => ({
              id,
              name: id,
              chat: !NOT_CHAT.test(id) && !EMBED_NAME.test(id),
            }));
          const signIn = deps.signIns?.[p.key];
          if (signIn) {
            if (!signIn.has()) throw new Error("not signed in");
            return planModels(p.base_url, await signIn.credentials(), deps.fetchImpl ?? fetch);
          }
          const key = p.key === NO_KEY ? "" : secrets.resolve(p.key);
          if (key === undefined || (key === "" && p.key !== NO_KEY)) throw new Error(`no key (${p.key})`);
          // A provider configured with an explicit list (e.g. a local gateway) is taken as given.
          if (p.models.length) return p.models.map((id) => ({ id, name: id, chat: true }));
          return providerModels(p, key, deps.fetchImpl ?? fetch);
        },
      });
    }
    return out;
  }

  return {
    /** Every engine with its models. Uses the cache unless `refresh` or the cache is older than a day. */
    async list(refresh = false): Promise<CatalogEngine[]> {
      await deps.discover?.();
      const listed = await Promise.all(
        engines().map(({ base, list }) => {
          const hit = cached(base.id);
          const fresh = hit?.fetched_at && Date.now() - Date.parse(hit.fetched_at) < TTL_MS;
          // A local app answers at once or not at all: asked each time, so one opened or closed shows right away.
          if (!refresh && fresh && hit && !base.local) return { ...hit, access: base.access };
          const key = base.id;
          const running = inflight.get(key);
          if (running) return running;
          const p = load(base, list).finally(() => inflight.delete(key));
          inflight.set(key, p);
          return p;
        }),
      );
      return listed.map((e) => {
        if (e.kind !== "provider") return e;
        const provider = deps.providers().find((p) => p.id === e.id);
        // Apply Gemini retirements on read, including fresh and stale caches. See MODEL_CATALOGS.md#gemini-shutdowns.
        if (
          provider?.transport === "openai-chat" &&
          !provider.local &&
          !provider.models.length &&
          provider.base_url.replace(/\/$/, "") === "https://generativelanguage.googleapis.com/v1beta/openai"
        ) {
          e = {
            ...e,
            models: e.models.map((m) => (GEMINI_RETIRED.has(m.id) ? { ...m, chat: false } : m)),
          };
          if (e.starter && GEMINI_RETIRED.has(e.starter)) delete e.starter;
        }
        // Batch catalog variants serve asynchronous requests. See MODEL_CATALOGS.md#openrouter-batch-variants.
        if (
          provider?.transport === "openai-chat" &&
          !provider.local &&
          !provider.models.length &&
          provider.base_url.replace(/\/$/, "") === "https://openrouter.ai/api/v1"
        ) {
          e = {
            ...e,
            models: e.models.map((m) => (m.id.split(":").slice(1).includes("batch") ? { ...m, chat: false } : m)),
          };
          if (e.starter?.split(":").slice(1).includes("batch")) delete e.starter;
        }
        // A list the owner gave (a local gateway) is in their order: its first model is the one they use.
        const own = provider?.models.find((id) => e.models.some((m) => m.id === id && m.chat));
        const starter = own ?? starterModel(e.models);
        // The provider's free router heads its list, where the owner looks first.
        const models = [...e.models].sort((a, b) => Number(FREE_ROUTER.test(b.id)) - Number(FREE_ROUTER.test(a.id)));
        return starter ? { ...e, models, starter } : { ...e, models };
      });
    },
  };
}
