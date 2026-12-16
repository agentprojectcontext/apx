import type {
  Agent,
  BaseProject,
  EngineStatus,
  Health,
  Job,
  Message,
  Project,
  Run,
  Surface,
  SurfaceState,
  SurfaceSummary,
  TabInfo,
  Thread,
} from "@apx/protocol";
import { useMemo } from "react";
import { type Computers, NO_COMPUTERS } from "../computers/summary.ts";
import { createStore, useSlice } from "./createStore.ts";

type Connection = "connecting" | "online" | "offline";
type LoadState = "loading" | "ready" | "error";
/** `unavailable` = this core does not answer engines.* yet (older build): the UI explains instead of failing. */
type EnginesLoad = "idle" | "loading" | "ready" | "unavailable";

export type DataState = {
  connection: Connection;
  /** Last connection/bootstrap error, for the offline banner. */
  error: string | undefined;
  /** First bootstrap finished (agents, projects, threads, surfaces). */
  ready: boolean;
  agents: Record<string, Agent>;
  /** Agents archived or deleted: only so the chats they spoke in show their name and face. */
  former: Record<string, Agent>;
  projects: Project[];
  /** The base project's name, description and kind, as the owner set them. */
  base: BaseProject;
  threads: Record<string, Thread>;
  /** How many chats each chat delegated, as the core counted them when the list loaded. */
  delegated: Record<string, number>;
  /** Messages per thread, ordered by seq. Only threads opened in this session are present. */
  messages: Record<string, Message[]>;
  /** IDs moving from the composer queue to the transcript, with their optimistic sequence. */
  dispatching: Record<string, number>;
  threadLoad: Record<string, LoadState>;
  /** Threads with older messages than the ones in memory ("more"), or reading them now; absent when all are here. */
  older: Record<string, "more" | "loading">;
  runs: Record<string, Run>;
  surfaces: Record<string, SurfaceSummary>;
  /** Full surface documents (html), fetched on demand; without their state, which changes apart. */
  surfaceDocs: Record<string, Surface>;
  /** What each open surface remembers (APX.state), kept live by surface.state events. */
  surfaceStates: Record<string, SurfaceState>;
  tabs: TabInfo[];
  /** The chats on the shared computer, including browser messages saved before guest tags existed. */
  vmThreads: string[];
  /** The Computers view shows once the owner allowed an agent the computer, on a host that can run it (D-152). */
  computers: Computers;
  /** Chats waiting on the computer their agent started, and how far it got (cleared a moment after it is ready). */
  computerProgress: Record<string, "creating" | "loading" | "ready" | "failed">;
  /** What the model working in a chat says of its reasoning, live (run.thinking); gone once it answers. */
  thinking: Record<string, string>;
  /** Agent engines (native / Claude Code / Codex): installed → logged in → default. */
  engines: EngineStatus[];
  enginesLoad: EnginesLoad;
  /** Last system.health answer (Settings › Advanced). */
  health: Health | undefined;
  /** Background view: running work and the latest finished background runs (jobs.list). */
  jobs: { running: Job[]; finished: Job[] };
};

export const data = createStore<DataState>({
  connection: "connecting",
  error: undefined,
  ready: false,
  agents: {},
  former: {},
  projects: [],
  base: { name: "Default" },
  threads: {},
  delegated: {},
  messages: {},
  dispatching: {},
  threadLoad: {},
  older: {},
  runs: {},
  surfaces: {},
  surfaceDocs: {},
  surfaceStates: {},
  tabs: [],
  vmThreads: [],
  computers: NO_COMPUTERS,
  computerProgress: {},
  thinking: {},
  engines: [],
  enginesLoad: "idle",
  health: undefined,
  jobs: { running: [], finished: [] },
});

export function useData<T>(select: (s: DataState) => T): T {
  return useSlice(data, select);
}

/**
 * Agents to name and show in chats and lists: today's, plus the archived or deleted ones their old chats still
 * speak with. Never for pickers or sending: a former agent cannot be asked anything.
 */
export function useShownAgents(): Record<string, Agent> {
  const agents = useData((s) => s.agents);
  const former = useData((s) => s.former);
  return useMemo(() => ({ ...former, ...agents }), [agents, former]);
}

/** Insert or replace a message, keeping seq order and dropping optimistic placeholders it supersedes. */
export function upsertMessage(list: Message[] | undefined, msg: Message): Message[] {
  const base = (list ?? []).filter((m) => m.id !== msg.id);
  base.push(msg);
  base.sort((a, b) => a.seq - b.seq);
  return base;
}

/** The same chat as the copy held: a fresh read or event that changes nothing keeps the held object (rows stay put). */
export function sameThread(held: Thread | undefined, next: Thread): boolean {
  return held !== undefined && (held === next || JSON.stringify(held) === JSON.stringify(next));
}

/** A snapshot must not replace changes or deletions received while its read was pending. */
export function mergeThreadRead(
  held: Record<string, Thread>,
  before: Record<string, Thread>,
  incoming: readonly Thread[],
  deleted: ReadonlySet<string>,
): Record<string, Thread> {
  const out = { ...held };
  for (const thread of incoming) {
    const current = held[thread.id];
    if (!deleted.has(thread.id) && current === before[thread.id])
      out[thread.id] = current && sameThread(current, thread) ? current : thread;
  }
  return out;
}

/** Fresh copies of chats, keeping each held object that did not change. */
export function keepUnchanged(held: Record<string, Thread>, next: Record<string, Thread>): Record<string, Thread> {
  const out: Record<string, Thread> = {};
  for (const [id, thread] of Object.entries(next)) {
    const before = held[id];
    out[id] = before && sameThread(before, thread) ? before : thread;
  }
  return out;
}
