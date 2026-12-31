// Shared test helpers: a temp home, a scripted model and a way to wait for a thread to settle.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Autonomy, Message, Params, PendingInput } from "@apx/protocol";
import { ApxClient } from "@apx/protocol/client";
import type { TailscaleRun } from "../access.ts";
import type { ReadProjectFiles } from "../apc/project-reader.ts";
import type { AdapterFactory } from "../channels/types.ts";
import { type ProviderConfig, testConfig } from "../config.ts";
import type { DesktopOps } from "../desktop.ts";
import type { ComputerConfig } from "../environments/computer.ts";
import type { Harness } from "../harness/index.ts";
import type { IMessageOps } from "../imessage.ts";
import type { Llm, LlmRequest } from "../providers/llm.ts";
import type { AssistantItem, Completion } from "../providers/types.ts";
import type { NgrokStart } from "../public-tunnel.ts";
import type { ReleaseSource } from "../release-notes.ts";
import type { OwnersChrome } from "../rpc/browser.ts";
import { type CoreOptions, createCore } from "../server.ts";
import type { TelemetrySink } from "../telemetry-sink.ts";
import { removeDir, waitFor } from "../testkit/platform.ts";
import { scratchRoot } from "../tools/folders.ts";
import type { Tool } from "../tools/types.ts";
import type { RunTimers } from "./engine.ts";
import type { InputWaits } from "./inputs.ts";
import { MEANT_SYSTEM } from "./owner-meant.ts";

export type Script = (
  req: LlmRequest,
  ctx: { system: string; said: string; afterTool: boolean },
) => Promise<Partial<Completion> & { message: AssistantItem }> | (Partial<Completion> & { message: AssistantItem });

export function scriptedLlm(script: Script): Llm & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  return {
    calls,
    label: () => "fake/fake-1",
    async complete(req) {
      calls.push({ ...req, messages: [...req.messages] });
      const system = String(req.messages[0]?.content ?? "");
      // What was said in the last user item, without the per-turn context header (time, roster). APX's own notes
      // mid-turn (a picture of the screen after a tool) are not the owner speaking.
      const note = (m: (typeof req.messages)[number]) =>
        m.role === "user" && String(m.content).startsWith("<system_note>");
      const raw = String([...req.messages].reverse().find((m) => m.role === "user" && !note(m))?.content ?? "");
      const said = raw.startsWith("[context:") ? raw.slice(raw.indexOf("\n\n") + 2) : raw;
      const lastReal = req.messages.findLast((m) => !note(m));
      const afterTool = lastReal?.role === "tool";
      const out = await script(req, { system, said, afterTool });
      if (out.message.content) req.onText?.(String(out.message.content));
      return { model: "fake/fake-1", finish: out.message.tool_calls?.length ? "tool_calls" : "stop", ...out };
    },
  };
}

const CLAIMED = 'claims="your owner"';

/**
 * For a channel where the owner's words reach the super-agent first (DECISIONS.md#d-144): the check says go ahead, and
 * the chat's turn on its answer sees the owner's words as `said` and as its last message, as a direct message's did.
 */
export function throughOwnerCheck(script: Script): Script {
  return (req, ctx) => {
    if (ctx.afterTool) return script(req, ctx);
    if (ctx.said.includes(CLAIMED) && ctx.said.includes("Judge first")) return say("It is the owner: go ahead.");
    if (!ctx.said.includes("<delegation_result")) return script(req, ctx);
    const kept = req.messages.findLast((m) => m.role === "user" && String(m.content).includes(CLAIMED));
    const body = /\n([\s\S]*)\n<\/channel_message>/.exec(String(kept?.content ?? ""))?.[1];
    if (body === undefined) return script(req, ctx);
    const at = req.messages.findLastIndex((m) => m.role === "user" && !String(m.content).startsWith("<system_note>"));
    const messages = req.messages.map((m, i) => (i === at ? { role: "user" as const, content: body } : m));
    return script({ ...req, messages }, { ...ctx, said: body });
  };
}

export const say = (content: string): { message: AssistantItem } => ({ message: { role: "assistant", content } });

/** The tools a model call may use: those it was sent, and APX's own that tool_search names (DECISIONS.md#d-233). */
export function offeredIn(call: Pick<LlmRequest, "tools"> | undefined): string[] {
  const tools = call?.tools ?? [];
  const search = tools.find((t) => t.function.name === "tool_search")?.function.description ?? "";
  const groups = /by use\. ([^.]+)\./.exec(search)?.[1]?.split("; ") ?? [];
  const named = groups.flatMap((g) => g.slice(g.indexOf(": ") + 2).split(", "));
  return [...tools.map((t) => t.function.name), ...named];
}
/** The tools that start work apart (DECISIONS.md#d-322). */
const APART = ["delegate", "workflow", "start_session", "task_create", "task_update"];
/**
 * A scripted model's call. What it starts apart the scripted owner asked for, and it says so, unless a test of that
 * very gate gives `asked` itself.
 */
export const callTool = (id: string, name: string, args: object): { message: AssistantItem } => ({
  message: {
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id,
        type: "function",
        function: { name, arguments: JSON.stringify(APART.includes(name) ? { asked: true, ...args } : args) },
      },
    ],
  },
});

/** A call the model makes on its own: nobody asked for it unless it says so. */
export const unasked = (id: string, name: string, args: object) =>
  callTool(id, name, APART.includes(name) ? { asked: false, ...args } : args);

/** The scripted model with a light one beside it, which reads by `means` whether the owner told it to do something. */
const withReader = (llm: Llm, means: (asked: string) => boolean): Llm => ({
  ...llm,
  complete: async (req) => {
    if (req.messages[0]?.content !== MEANT_SYSTEM)
      return req.tools?.length ? llm.complete(req) : { ...say(""), ...READER };
    const run = means(String(req.messages.at(-1)?.content));
    return { ...say(JSON.stringify({ decision: run ? "run" : "ask" })), ...READER };
  },
});
const READER = { model: "fake/fake-1", finish: "stop" } as const;

type StartCoreOptions = {
  token?: string;
  /** Errands' place search; a fake so no test reaches OpenStreetMap. */
  carPlaces?: CoreOptions["carPlaces"];
  /** The new super-agent's mode, as a fresh install sets it (default: none, the project's). */
  superAgentAutonomy?: Autonomy;
  computer?: ComputerConfig;
  ffmpeg?: CoreOptions["ffmpeg"];
  llm: Llm;
  home?: string;
  /** Known port for browser fixtures whose origin must be allowed before the core starts. */
  port?: number;
  harnesses?: Partial<Record<Harness["id"], Harness>>;
  outside?: CoreOptions["outside"];
  extraTools?: Tool[];
  fileReader?: import("../services/file-reader.ts").FileReaderOptions;
  /** Lets the scripted model also answer auxiliary calls (titles, summaries); off by default. */
  aux?: boolean;
  /** A light model that reads whether the owner told it to do an action, from the action and their words. */
  means?: (asked: string) => boolean;
  /** Enable background extraction and consolidation only in tests that exercise them. */
  memoryMaintenance?: boolean;
  channelAdapters?: Record<string, AdapterFactory>;
  channelRetryMs?: readonly number[];
  roomBurstMs?: number;
  roomTimers?: RunTimers;
  followUpTimers?: RunTimers;
  suggestBurstMs?: number;
  suggestTimers?: RunTimers;
  inputWaits?: InputWaits;
  inputTimers?: RunTimers;
  engineIdleMs?: number;
  turnIdleMs?: number;
  a2aCapMs?: number;
  runTimers?: RunTimers;
  fanoutTimers?: RunTimers;
  projectWatchTimers?: RunTimers;
  /** Whether the Mac slept since a moment; never, unless a test says so. */
  sleptSince?: (since: number) => boolean;
  /** How the core holds the Mac awake; by default nothing is spawned. */
  keepAwake?: (cmd: string, args: string[]) => { kill(): boolean; once(event: "exit", listener: () => void): unknown };
  desktop?: DesktopOps;
  /** The owner's Chrome started for a turn; by default nothing is started and nothing is waited for. */
  ownersChrome?: OwnersChrome;
  /** Messages on a Mac; none by default, so a test never reads the machine's own. */
  imessage?: IMessageOps | null;
  /** The owner is asked to switch every project to one agent. */
  oneAgent?: boolean;
  /** The tailscale CLI (by default one that is not connected, never the machine's) and ngrok. */
  tailscale?: TailscaleRun;
  ngrok?: NgrokStart;
  clock?: () => Date;
  /** Serve a built panel for isolated browser verification. */
  webDist?: string;
  unseenAfterMs?: number;
  /** Where push notices go (a stand-in Expo push service). */
  expoPushUrl?: string;
  /** Built-in model APIs beside "fake" (as config.ts gives a real install). */
  providers?: ProviderConfig[];
  /** A stand-in Google (sign-in and REST APIs under one address). */
  googleApi?: string;
  /** The Google OAuth client the core ships, as `client_id:client_secret` (none: a build without one). */
  googleClient?: string;
  asanaFetch?: typeof fetch;
  accountClient?: string;
  publicArtifactFetch?: typeof fetch;
  /** The extension catalog's address and what answers it and extension downloads. */
  marketplaceIndex?: string;
  extensionFetch?: typeof fetch;
  /** Answers an integration's account check (GitHub's server); by default it refuses nothing and is never the net. */
  integrationFetch?: typeof fetch;
  /** Where telemetry goes (a recorder); none sends nothing, like any test core. */
  telemetrySink?: TelemetrySink;
  /** The release this core starts on and its notes; none tells nothing. */
  releases?: ReleaseSource;
  /** Loopback servers a test's Flow HTTP steps may reach (`127.0.0.1:port`). */
  flowHttpAllow?: string[];
  /** Reads a project folder at start instead of the worker threads (a test holds one or answers it). */
  projectRead?: ReadProjectFiles;
};

export async function startCore(opts: StartCoreOptions) {
  const home = opts.home ?? fs.mkdtempSync(path.join(os.tmpdir(), "apx-engine-"));
  // A provider named "fake" so refs like "fake/fake-1" are valid; the scripted model answers for it.
  const providers = [
    { id: "fake", transport: "openai-chat" as const, base_url: "http://fake.test", key: "none", models: [] },
    ...(opts.providers ?? []),
  ];
  const core = await createCore(
    testConfig({
      home,
      providers,
      ...(opts.token ? { token: opts.token } : {}),
      ...(opts.superAgentAutonomy ? { superAgentAutonomy: opts.superAgentAutonomy } : {}),
      ...(opts.port !== undefined ? { port: opts.port } : {}),
      ...(opts.googleApi ? { googleApi: opts.googleApi } : {}),
      ...(opts.googleClient ? { googleClient: opts.googleClient } : {}),
      ...(opts.accountClient ? { accountClient: opts.accountClient } : {}),
      ...(opts.expoPushUrl ? { expoPushUrl: opts.expoPushUrl } : {}),
      ...(opts.flowHttpAllow ? { flowHttpAllow: opts.flowHttpAllow } : {}),
      ...(opts.oneAgent ? { oneAgent: true } : {}),
      ...(opts.webDist ? { webDist: opts.webDist } : {}),
      ...(opts.marketplaceIndex ? { marketplaceIndex: opts.marketplaceIndex } : {}),
    }),
    {
      quiet: true,
      // A fixed host, so limits and the free-memory check do not depend on the machine running the tests.
      ...(opts.computer
        ? {
            computer: {
              host: { memoryBytes: 16 * 1024 ** 3, cpus: 8 },
              freeMemory: async () => 12 * 1024 ** 3,
              ...opts.computer,
            },
          }
        : {}),
      ...(opts.asanaFetch ? { asanaFetch: opts.asanaFetch } : {}),
      ...(opts.carPlaces ? { carPlaces: opts.carPlaces } : {}),
      ...(opts.publicArtifactFetch ? { publicArtifactFetch: opts.publicArtifactFetch } : {}),
      ...(opts.extensionFetch ? { extensionFetch: opts.extensionFetch } : {}),
      integrationFetch: opts.integrationFetch ?? (async () => new Response("{}", { status: 200 })),
      llm: opts.means ? withReader(opts.llm, opts.means) : opts.llm,
      ffmpeg: opts.ffmpeg,
      ...(opts.harnesses ? { harnesses: opts.harnesses } : {}),
      ...(opts.outside ? { outside: opts.outside } : {}),
      ...(opts.extraTools ? { extraTools: opts.extraTools } : {}),
      ...(opts.fileReader ? { fileReader: opts.fileReader } : {}),
      ...(opts.channelAdapters ? { channelAdapters: opts.channelAdapters } : {}),
      ...(opts.channelRetryMs ? { channelRetryMs: opts.channelRetryMs } : {}),
      ...(opts.roomBurstMs !== undefined ? { roomBurstMs: opts.roomBurstMs } : {}),
      ...(opts.roomTimers ? { roomTimers: opts.roomTimers } : {}),
      ...(opts.followUpTimers ? { followUpTimers: opts.followUpTimers } : {}),
      ...(opts.suggestBurstMs !== undefined ? { suggestBurstMs: opts.suggestBurstMs } : {}),
      ...(opts.suggestTimers ? { suggestTimers: opts.suggestTimers } : {}),
      ...(opts.inputWaits ? { inputWaits: opts.inputWaits } : {}),
      ...(opts.inputTimers ? { inputTimers: opts.inputTimers } : {}),
      ...(opts.engineIdleMs ? { engineIdleMs: opts.engineIdleMs } : {}),
      ...(opts.turnIdleMs ? { turnIdleMs: opts.turnIdleMs } : {}),
      ...(opts.a2aCapMs ? { a2aCapMs: opts.a2aCapMs } : {}),
      ...(opts.runTimers ? { runTimers: opts.runTimers } : {}),
      ...(opts.fanoutTimers ? { fanoutTimers: opts.fanoutTimers } : {}),
      ...(opts.projectWatchTimers ? { projectWatchTimers: opts.projectWatchTimers } : {}),
      sleptSince: opts.sleptSince ?? (() => false),
      keepAwake: opts.keepAwake ?? (() => ({ kill: () => true, once: () => undefined })),
      ...(opts.desktop ? { desktop: opts.desktop } : {}),
      ownersChrome: opts.ownersChrome ?? { open: async () => "failed", graceMs: 0 },
      imessage: opts.imessage ?? null,
      tailscale: opts.tailscale ?? (async () => ({ ok: false, out: "not connected" })),
      ...(opts.ngrok ? { ngrok: opts.ngrok } : {}),
      ...(opts.clock ? { clock: opts.clock } : {}),
      ...(opts.unseenAfterMs !== undefined ? { unseenAfterMs: opts.unseenAfterMs } : {}),
      ...(opts.telemetrySink ? { telemetrySink: opts.telemetrySink } : {}),
      ...(opts.releases ? { releases: opts.releases } : {}),
      ...(opts.projectRead ? { projectRead: opts.projectRead } : {}),
    },
  );
  // Tests choose their model like an owner would: through the settings, never through code defaults.
  if (!core.store.settings.get("model_default"))
    core.store.settings.set("model_default", JSON.stringify({ model: "fake/fake-1", router: false }));
  if (!opts.aux && !opts.means && !core.store.settings.get("model_aux")) core.store.settings.set("model_aux", "off");
  core.store.settings.write("memory", {
    ...core.store.settings.read("memory"),
    auto_capture: opts.memoryMaintenance ?? false,
    auto_dream: opts.memoryMaintenance ?? false,
  });
  const client = new ApxClient({ url: core.url, ...(opts.token ? { token: opts.token } : {}) });
  const settle = async (
    thread: string,
    ms = 5000,
  ): Promise<{ messages: Message[]; runs: Awaited<ReturnType<typeof client.call<"threads.get">>>["runs"] }> => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const t = await client.call("threads.get", { thread });
      if (t.runs.length && t.runs.every((r) => r.ended_at)) return t;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`thread ${thread} never settled`);
  };
  /** Removes the core's folders; close the core (and anything it started) first. */
  const cleanup = async () => {
    await removeDir(home);
    await removeDir(scratchRoot(home));
  };
  return { core, client, home, settle, cleanup };
}

/** Accepts a proposal as the board does: naming the version of it the owner read. */
export const acceptProposal = async (
  client: ApxClient,
  task: string,
  change: Omit<Params<"tasks.update">, "task" | "proposed"> = {},
) => {
  const read = await client.call("tasks.get", { task });
  return client.call("tasks.update", {
    task,
    proposed: false,
    proposal_updated_at: read.task.updated_at,
    ...change,
  });
};

/** The first input a run in `thread` waits on (a confirmation, a question); fails after `ms` (× TEST_TIME_SCALE). */
/** A chat of Roby's the computer serves: Home stays on the Mac (DECISIONS.md#d-154). */
export const computerChat = async (env: { client: ApxClient }): Promise<string> =>
  (await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" })).id;

export const pendingInput = (client: ApxClient, thread: string, ms = 10_000): Promise<PendingInput> =>
  waitFor(async () => (await client.call("runs.pending", { thread })).inputs[0], `an input in ${thread}`, { ms });

/** Like pendingInput, but undefined once the thread's runs all ended without asking anything. */
export const inputOrEnd = (client: ApxClient, thread: string, ms = 10_000): Promise<PendingInput | undefined> =>
  waitFor(
    async () => {
      const input = (await client.call("runs.pending", { thread })).inputs[0];
      if (input) return { input };
      const { runs } = await client.call("threads.get", { thread });
      return runs.length && runs.every((r) => r.ended_at) ? { input: undefined } : undefined;
    },
    `an input or the end of ${thread}`,
    { ms },
  ).then((r) => r.input);

/** inputOrEnd as a list: the input, or none. */
export const inputsOrEnd = async (client: ApxClient, thread: string, ms = 10_000): Promise<PendingInput[]> => {
  const input = await inputOrEnd(client, thread, ms);
  return input ? [input] : [];
};

export const texts = (messages: Message[]) =>
  messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])));
