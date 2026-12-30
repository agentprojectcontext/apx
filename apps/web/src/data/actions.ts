// Every write the panel makes. Components call these; they never call the client directly.
import type { ApprovalScope, LiveInput, Message, Part, SurfaceState, Thread } from "@apx/protocol";
import { ApxError, secureRequestKey } from "@apx/protocol/client";
import { computersOf, NO_COMPUTERS } from "../computers/summary.ts";
import { t } from "../i18n/index.ts";
import { client } from "./client.ts";
import { type Attached, setThreadModel } from "./composer.ts";
import { refetchDelegations } from "./delegationWatch.ts";
import { loadEngines } from "./engines.ts";
import { DELEGATED_SHOWN, isDelegated, isWorking } from "./identity.ts";
import { loadJobs } from "./jobs.ts";
import { loadCatalog, loadModelsConfig } from "./models.ts";
import { isNewChat, parseNewChat, takeNewChatModel } from "./newChat.ts";
import { notify } from "./notices.ts";
import { hasNoticesFor, loadNotifications } from "./notifications.ts";
import { socketCall } from "./socketCall.ts";
import { data, keepUnchanged, mergeThreadRead, upsertMessage } from "./state.ts";
import { openMarkReadDialog, trackThreadRead } from "./threadAdmin.ts";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Agents, projects, threads, surfaces and browser tabs in one round. Throws if the core is unreachable. */
export async function bootstrap(): Promise<void> {
  const read = trackThreadRead();
  try {
    const before = data.get().threads;
    // The shared computer's state comes on its own: the lists do not wait for it.
    void loadComputers();
    const [agents, projects, threads, surfaces] = await Promise.all([
      client.call("agents.list", {}),
      client.call("projects.list", { include_unregistered: true }),
      // Archived chats too: the Inbox keeps them apart, under Archived. And a few of each chat's delegated chats.
      client.call("threads.list", { include_archived: true, delegated: DELEGATED_SHOWN }),
      client.call("surfaces.list", {}),
    ]);
    const prev = data.get().threads;
    // Keep sub-threads opened in this session: threads.list leaves them out.
    const keep = Object.fromEntries(
      Object.values(prev)
        .filter((t) => t.parent_id || t.kind === "a2a")
        .map((t) => [t.id, t]),
    );
    const listed = { ...keep, ...Object.fromEntries(threads.threads.map((t) => [t.id, t])) };
    // Live changes received during the read are newer than its snapshot.
    for (const [id, thread] of Object.entries(prev)) {
      if (thread !== before[id]) listed[id] = thread;
    }
    for (const id of Object.keys(before)) {
      if (!prev[id]) delete listed[id];
    }
    for (const id of read.deleted) delete listed[id];
    data.set({
      agents: Object.fromEntries(agents.agents.map((a) => [a.id, a])),
      former: Object.fromEntries((agents.former ?? []).map((a) => [a.id, a])),
      projects: projects.projects,
      base: projects.base,
      threads: keepUnchanged(prev, listed),
      delegated: threads.delegated ?? {},
      surfaces: Object.fromEntries(surfaces.surfaces.map((s) => [s.id, s])),
      ready: true,
    });
    for (const id of opened) void loadProjectThreads(id);
    void loadTabs();
    void loadJobs();
    void loadEngines();
    void loadCatalog();
    void loadModelsConfig();
  } finally {
    read.close();
  }
}

async function loadComputers(): Promise<void> {
  const computer = await client
    .call("environments.status", {})
    .then((status) => ({ chats: status.enabled ? (status.chats ?? []) : [], computers: computersOf(status) }))
    .catch((error: unknown) => {
      if (error instanceof ApxError && error.code === "unknown_method") return { chats: [], computers: NO_COMPUTERS };
      return { chats: data.get().vmThreads, computers: data.get().computers };
    });
  data.set({ vmThreads: computer.chats, computers: computer.computers });
}

/** Projects whose own chats were loaded: a new bootstrap (a reconnect) loads them again. */
const opened = new Set<string>();

/**
 * A project's own chats, past the global list's recency cap: chats brought from elsewhere keep their old dates and
 * would otherwise be missing from the project.
 */
export async function loadProjectThreads(projectId: string): Promise<void> {
  opened.add(projectId);
  const before = data.get().threads;
  const read = trackThreadRead();
  try {
    const { threads } = await client.call("threads.list", { project_id: projectId, include_archived: true });
    data.set((s) => ({ threads: mergeThreadRead(s.threads, before, threads, read.deleted) }));
  } catch {
    // The base space has no chats of its own to load; the global list stays as it is.
  } finally {
    read.close();
  }
}

/** Every chat `parent` delegated, past the few the list loads with it. */
export async function loadDelegated(parent: string): Promise<void> {
  const before = data.get().threads;
  const read = trackThreadRead();
  try {
    const { threads } = await client.call("threads.list", { root_thread: parent });
    data.set((s) => ({
      threads: mergeThreadRead(s.threads, before, threads, read.deleted),
      delegated: { ...s.delegated, [parent]: threads.filter((t) => t.parent_id === parent && isDelegated(t)).length },
    }));
  } catch (e) {
    notify(t("error.openChat", { error: errText(e) }));
  } finally {
    read.close();
  }
}

export async function loadTabs(): Promise<void> {
  try {
    const { tabs } = await client.call("browser.tabs", {});
    data.set({ tabs });
  } catch {
    // No browser node connected: the panel shows its empty state.
    data.set({ tabs: [] });
  }
}

/** The owner's sent-but-unconfirmed copies still missing from a fresh read: one already stored there is not shown twice. */
export function pendingCopies(held: readonly Message[], read: readonly Message[]): Message[] {
  const firstText = (m: Message) => (m.parts[0]?.type === "text" ? m.parts[0].text : undefined);
  return held.filter(
    (copy) =>
      copy.id.startsWith("local_") &&
      !read.some((m) => m.author.kind === "user" && m.seq > copy.seq - 1 && firstText(m) === firstText(copy)),
  );
}

/** Messages a chat opens with; older ones come as the reader scrolls up (loadOlder). */
export const FIRST_PAGE = 40;

const real = (m: Message) => !m.id.startsWith("local_");

/**
 * Keep live changes that beat a transcript snapshot back from the core. When the snapshot is only the newest page
 * (`more`), older messages already here stay if they reach it; with a gap between them they go.
 */
export function mergeTranscript(read: Message[], before: Message[], current: Message[], more = false): Message[] {
  const floor = more ? (read[0]?.seq ?? Number.POSITIVE_INFINITY) : Number.NEGATIVE_INFINITY;
  const inPage = (m: Message) => m.seq >= floor;
  const older = reaches(current, floor) ? current.filter((m) => real(m) && !inPage(m)) : [];
  const prior = new Map(before.filter(inPage).map((m) => [m.id, m]));
  const merged = new Map(read.map((m) => [m.id, m]));
  for (const m of current.filter(inPage)) {
    if (real(m) && m !== prior.get(m.id)) merged.set(m.id, m);
    prior.delete(m.id);
  }
  for (const id of prior.keys()) merged.delete(id);
  const all = [...older, ...merged.values()];
  return [...all, ...pendingCopies(current, all)].sort((a, b) => a.seq - b.seq);
}

/** Whether the messages here run from before `floor` into it, with nothing missing between. */
const reaches = (here: Message[], floor: number) =>
  here.some((m) => real(m) && m.seq < floor) && here.some((m) => real(m) && m.seq >= floor);

export async function loadThread(id: string): Promise<void> {
  const load = data.get().threadLoad[id];
  if (load === "loading" || reading.has(id)) return;
  reading.add(id);
  stale.delete(id);
  evicted.delete(id);
  touch(id);
  if (load !== "ready")
    data.set((s) => ({ threadLoad: { ...s.threadLoad, [id]: s.messages[id] ? "ready" : "loading" } }));
  const beforeThreads = data.get().threads;
  const read = trackThreadRead();
  try {
    const before = data.get().messages[id] ?? [];
    const r = await client.call("threads.get", { thread: id, limit: FIRST_PAGE, trim: true });
    if (read.deleted.has(id)) return;
    data.set((s) => {
      const here = s.messages[id] ?? [];
      const { [id]: was, ...older } = s.older;
      // Older pages already read and still joined: what waits before them is what was known.
      const next = !r.more ? undefined : reaches(here, r.messages[0]?.seq ?? 0) ? was : "more";
      return {
        threads: mergeThreadRead(s.threads, beforeThreads, [r.thread], read.deleted),
        messages: { ...s.messages, [id]: mergeTranscript(r.messages, before, here, r.more) },
        runs: { ...s.runs, ...Object.fromEntries(r.runs.map((run) => [run.id, run])) },
        threadLoad: { ...s.threadLoad, [id]: "ready" },
        older: next ? { ...older, [id]: next } : older,
      };
    });
    forgetOldTranscripts();
  } catch (e) {
    data.set((s) => ({ threadLoad: { ...s.threadLoad, [id]: s.messages[id] ? "ready" : "error" } }));
    notify(t("error.openChat", { error: errText(e) }));
  } finally {
    read.close();
    reading.delete(id);
  }
}

/** Transcripts kept in memory past the ones on screen; older ones are read again when opened. */
const KEPT_TRANSCRIPTS = 12;
/** Reads under way, also the silent ones of a transcript already shown. */
const reading = new Set<string>();
/** Transcripts on screen now, with how many views show each. */
const shown = new Map<string, number>();
/** Transcripts in memory that may have missed a change (a reconnect, a gap): read again when shown. */
const stale = new Set<string>();
/** Transcripts dropped to keep memory: nothing reads them again until they are shown. */
const evicted = new Set<string>();
/** Loaded transcripts, least recently used first. */
const recent: string[] = [];

function touch(id: string): void {
  const at = recent.indexOf(id);
  if (at >= 0) recent.splice(at, 1);
  recent.push(id);
}

function forgetOldTranscripts(): void {
  const s = data.get();
  // Ids read but never held (a failed read) leave the order too.
  const held = recent.filter((id) => s.messages[id] || reading.has(id));
  recent.splice(0, recent.length, ...held);
  let extra = held.length - KEPT_TRANSCRIPTS;
  if (extra <= 0) return;
  const drop: string[] = [];
  for (const id of held) {
    if (extra <= 0) break;
    // On screen, being read, or holding the owner's unconfirmed words: kept.
    if (shown.has(id) || reading.has(id) || s.messages[id]?.some((m) => m.id.startsWith("local_"))) continue;
    drop.push(id);
    extra--;
  }
  if (!drop.length) return;
  data.set((cur) => {
    const messages = { ...cur.messages };
    const threadLoad = { ...cur.threadLoad };
    const older = { ...cur.older };
    for (const id of drop) {
      delete messages[id];
      delete threadLoad[id];
      delete older[id];
    }
    return { messages, threadLoad, older };
  });
  for (const id of drop) {
    recent.splice(recent.indexOf(id), 1);
    stale.delete(id);
    evicted.add(id);
  }
}

/** A transcript dropped from memory to keep it light: only opening it reads it again. */
export function wasForgotten(id: string): boolean {
  return evicted.has(id);
}

/** A view shows this transcript: kept in memory, and read again if it may have missed something. */
export function showTranscript(id: string): () => void {
  shown.set(id, (shown.get(id) ?? 0) + 1);
  touch(id);
  if (stale.has(id) && data.get().threadLoad[id] === "ready") void loadThread(id);
  return () => {
    const n = (shown.get(id) ?? 1) - 1;
    if (n > 0) shown.set(id, n);
    else shown.delete(id);
  };
}

/** Start reading a chat before it opens (the owner pressed or rests on its row). */
export function prefetchThread(id: string): void {
  const s = data.get();
  if (!s.ready || isNewChat(id)) return;
  const load = s.threadLoad[id];
  if (load == null || (load === "ready" && stale.has(id))) void loadThread(id);
}

/**
 * After a reconnect, a seq gap or coming back to the window: re-read the transcripts on screen; the others in memory
 * are read again when shown.
 */
export async function refetchLoaded(): Promise<void> {
  const ids = Object.keys(data.get().messages);
  for (const id of ids) if (!shown.has(id)) stale.add(id);
  await Promise.all([...ids.filter((id) => shown.has(id)).map((id) => loadThread(id)), refetchDelegations()]);
}

/** APX's panel in Chrome loads the panel with ?quick=chrome: what the owner writes there browses in their Chrome. */
const inChrome = () =>
  typeof location !== "undefined" && new URLSearchParams(location.search).get("quick") === "chrome";

/**
 * Sends the owner's text without interrupting, either in the chat or in the composer queue.
 */
export async function send(
  threadId: string,
  text: string,
  opts: { attachments?: Attached[]; queue?: boolean; key?: string } = {},
): Promise<void> {
  const files = opts.attachments ?? [];
  const list = data.get().messages[threadId] ?? [];
  const state = data.get().threads[threadId]?.state;
  const busy = state !== undefined && isWorking(state);
  let localId: string | undefined;
  // Whether the core may have the message: only then can its answer have been lost.
  let asked = false;
  try {
    // The same key on every try and on a resend of the given-back draft: the core then never saves it twice.
    const key = opts.key ?? secureRequestKey();
    const local: Message = {
      id: `local_${secureRequestKey()}`,
      thread_id: threadId,
      seq: (list[list.length - 1]?.seq ?? 0) + 0.5,
      author: { kind: "user" },
      parts: [{ type: "text", text }, ...files.map(attachedPart)],
      created_at: new Date().toISOString(),
      ...(busy && !opts.queue ? { waiting: { until: "turn", place: "chat" } as const } : {}),
    };
    data.set((s) => ({
      messages:
        busy && opts.queue ? s.messages : { ...s.messages, [threadId]: upsertMessage(s.messages[threadId], local) },
      threads: busy ? s.threads : patchThread(s.threads, threadId, { state: "submitted" }),
    }));
    localId = local.id;
    asked = true;
    const r = await client.callOnce(
      "threads.send",
      {
        thread: threadId,
        text,
        mode: opts.queue ? "queue" : "send",
        ...(files.length ? { attachments: files.map((f) => f.id) } : {}),
        ...(inChrome() ? { via: "chrome" as const } : {}),
      },
      key,
    );
    data.set((s) => {
      const without = (s.messages[threadId] ?? []).filter((m) => m.id !== local.id);
      return {
        messages: {
          ...s.messages,
          [threadId]: without.some((m) => m.id === r.message.id) ? without : upsertMessage(without, r.message),
        },
        runs: r.run && !s.runs[r.run.id] ? { ...s.runs, [r.run.id]: r.run } : s.runs,
      };
    });
  } catch (e) {
    data.set((s) => ({
      messages: { ...s.messages, [threadId]: (s.messages[threadId] ?? []).filter((m) => m.id !== localId) },
      threads:
        localId && !busy && s.threads[threadId]?.state === "submitted"
          ? patchThread(s.threads, threadId, { state: "idle" })
          : s.threads,
    }));
    notify(asked && !(e instanceof ApxError) ? t("error.sendLost") : t("error.send", { error: errText(e) }));
    throw e;
  }
}

export async function createThread(
  input: {
    agentId: string;
    projectId?: string;
    title?: string;
    /** A code thread in the project's folder, with its write policy. */
    code?: { write: "ask" | "auto" | "read-only" };
    /** A code session with an outside engine itself ("claude", "codex"…). */
    engine?: string;
    /** The owner's chat about this task. */
    task?: string | undefined;
  },
  idem?: string,
): Promise<Thread> {
  const thread = await client.call(
    "threads.create",
    {
      kind: input.code || input.engine ? "code" : "loose",
      agent_id: input.agentId,
      project_id: input.projectId,
      title: input.title,
      ...(input.code ? { write: input.code.write } : {}),
      ...(input.engine ? { engine: input.engine } : {}),
      ...(input.task ? { about_task: input.task } : {}),
    },
    idem,
  );
  data.set((s) => ({
    threads: { ...s.threads, [thread.id]: thread },
    messages: { ...s.messages, [thread.id]: s.messages[thread.id] ?? [] },
    threadLoad: { ...s.threadLoad, [thread.id]: "ready" },
  }));
  return thread;
}

/** Makes a new chat (see newChat.ts) in the core, with the model picked in it before; says why when it could not. */
export async function makeChat(id: string): Promise<Thread> {
  const spec = parseNewChat(id);
  if (!spec) throw new Error(`not a new chat: ${id}`);
  const engine = spec.engine ? data.get().engines.find((e) => e.id === spec.engine) : undefined;
  let thread: Thread;
  try {
    thread = await createThread({
      agentId: spec.agent,
      task: spec.task,
      ...(spec.project ? { projectId: spec.project } : {}),
      // Omit the display placeholder so the core can generate a title after the first turn.
      ...(spec.engine
        ? { engine: spec.engine, title: t("engine.newTitle", { engine: engine?.label ?? spec.engine }) }
        : spec.code
          ? { code: { write: "ask" as const } }
          : {}),
    });
  } catch (e) {
    notify(t("error.createChat", { error: errText(e) }));
    throw e;
  }
  const choice = takeNewChatModel(id);
  if (choice) await setThreadModel(thread.id, choice);
  return thread;
}

/** Summarizes the thread's older turns now; says why when there was nothing to do. */
export async function compactThread(threadId: string): Promise<void> {
  try {
    const r = await client.call("threads.compact", { thread: threadId });
    if (!r.compacted) notify(t("chat.compactSkipped", { reason: r.reason ?? "" }), "info");
  } catch (e) {
    notify(t("error.compact", { error: errText(e) }));
  }
}

/** Stops a background job: a terminal command is killed, an agent's run is canceled. */
export async function cancelJob(job: string): Promise<void> {
  try {
    await client.call("jobs.cancel", { job });
  } catch (e) {
    notify(t("error.stop", { error: errText(e) }));
  }
}

/** Stops a workflow an agent started, or runs what did not finish again (DECISIONS.md#d-273). */
export async function workflowAction(workflow: string, action: "stop" | "resume"): Promise<void> {
  try {
    await client.call(action === "stop" ? "workflows.stop" : "workflows.resume", { workflow });
  } catch (e) {
    notify(t("workflow.error", { error: errText(e) }));
  }
}

export async function cancel(threadId: string): Promise<void> {
  try {
    await client.call("threads.cancel", { thread: threadId });
  } catch (e) {
    notify(t("error.stop", { error: errText(e) }));
  }
}

/** Marking chats read in bulk asks first, regardless of which list or menu opened it. */
export function markAllRead(threadIds: readonly string[]): void {
  openMarkReadDialog(threadIds);
}

export async function markRead(threadId: string): Promise<void> {
  const t = data.get().threads[threadId];
  if (!t || (t.unread === 0 && !hasNoticesFor(threadId))) return;
  data.set((s) => ({ threads: patchThread(s.threads, threadId, { unread: 0 }) }));
  try {
    await client.call("threads.read", { thread: threadId });
  } catch {
    // Harmless: the next thread.updated restores the real count.
  }
}

export async function loadSurfaceDoc(id: string): Promise<void> {
  try {
    const { state, ...doc } = await socketCall("surfaces.get", { surface: id });
    data.set((s) => ({
      surfaceDocs: { ...s.surfaceDocs, [id]: doc },
      surfaceStates: { ...s.surfaceStates, [id]: state ?? {} },
    }));
  } catch (e) {
    notify(t("error.loadWidget", { error: errText(e) }));
  }
}

export async function setSurfaceFlags(id: string, flags: { pinned?: boolean; in_apps?: boolean }): Promise<void> {
  try {
    const summary = await client.call("surfaces.update", { surface: id, ...flags });
    data.set((s) => ({ surfaces: { ...s.surfaces, [id]: summary } }));
  } catch (e) {
    notify(t("error.updateWidget", { error: errText(e) }));
  }
}

/** Deletes a widget for good, with what it remembers; false when it could not. */
export async function removeSurface(id: string): Promise<boolean> {
  try {
    await client.call("surfaces.remove", { surface: id });
    data.set((s) => {
      const { [id]: _gone, ...surfaces } = s.surfaces;
      return { surfaces };
    });
    return true;
  } catch (e) {
    notify(t("error.updateWidget", { error: errText(e) }));
    return false;
  }
}

/** Copies a widget into a project (none: the base project), pinned to its board when asked. */
export async function copySurface(id: string, projectId: string | undefined, pinned: boolean): Promise<void> {
  try {
    const copy = await client.call("surfaces.copy", { surface: id, project_id: projectId ?? null, pinned });
    data.set((s) => ({ surfaces: { ...s.surfaces, [copy.id]: copy } }));
  } catch (e) {
    notify(t("error.updateWidget", { error: errText(e) }));
  }
}

const answering = new Set<string>();
/** The owner's answer to something an agent is waiting on (a confirmation or a question). */
export async function respond(
  input: string,
  a: { decision?: "approve" | "deny"; text?: string; scope?: ApprovalScope },
): Promise<void> {
  try {
    if (answering.has(input)) return;
    answering.add(input);
    try {
      await client.call("runs.respond", { input, ...a });
    } finally {
      answering.delete(input);
    }
  } catch (e) {
    if (
      e instanceof ApxError &&
      e.code === "conflict" &&
      (e.detail as { reason?: unknown })?.reason === "input_unavailable"
    ) {
      notify(t("error.inputUnavailable"));
      const thread = Object.entries(data.get().messages).find(([, messages]) =>
        messages.some((message) => message.parts.some((part) => part.type === "input" && part.input_id === input)),
      )?.[0];
      await Promise.all([thread ? loadThread(thread) : undefined, loadNotifications()]);
      return;
    }
    notify(t("error.respond", { error: errText(e) }));
  }
}

/** A widget's sendPrompt(): the text goes to the thread that owns the surface. */
/** A widget changed what it remembers; the core's surface.state event brings the result to every open copy. */
export async function setSurfaceState(id: string, patch: SurfaceState): Promise<void> {
  try {
    const { state } = await client.call("surfaces.set_state", { surface: id, patch });
    data.set((s) => ({ surfaceStates: { ...s.surfaceStates, [id]: state } }));
  } catch (e) {
    notify(t("error.widgetState", { error: errText(e) }));
  }
}

export async function surfacePrompt(id: string, text: string): Promise<void> {
  try {
    await client.call("surfaces.prompt", { surface: id, text: text.slice(0, 4000) });
  } catch (e) {
    notify(t("error.widgetPrompt", { error: errText(e) }));
  }
}

export async function browserControl(tab: string, mode: "user" | "idle" | "done"): Promise<void> {
  try {
    const info = await client.call("browser.control", { tab, mode });
    data.set((s) => ({ tabs: s.tabs.map((t) => (t.tab === tab ? info : t)) }));
  } catch (e) {
    notify(t("error.browserControl", { error: errText(e) }));
  }
}

/** The next live frame of a server tab after `after` (no `src` when nothing changed while it waited). */
export async function liveFrame(
  tab: string,
  after: number,
  maxWidth: number,
): Promise<{ seq: number; src?: string; width: number; height: number }> {
  const r = await client.call("browser.frame", { tab, after, max_width: maxWidth });
  return {
    seq: r.seq,
    width: r.width,
    height: r.height,
    ...(r.data ? { src: `data:${r.mime};base64,${r.data}` } : {}),
  };
}

/** The owner goes into the tab an agent waits for them in; the tab, once it is theirs. */
export async function enterTab(input: string): Promise<string | undefined> {
  try {
    const { tab } = await client.call("browser.enter", { input });
    await loadTabs();
    return tab;
  } catch (e) {
    notify(t("error.browserControl", { error: errText(e) }));
    return undefined;
  }
}

/** Brings a tab of the owner's Chrome to the front, in its window. */
export async function browserShow(tab: string): Promise<void> {
  try {
    await client.call("browser.show", { tab });
  } catch (e) {
    notify(t("error.browserShow", { error: errText(e) }));
  }
}

/** The owner's own clicks and keys on a server tab they hold. */
export async function browserInput(tab: string, events: LiveInput[]): Promise<void> {
  await client.call("browser.input", { tab, events });
}

/** Latest JPEG of a tab as a data URL. */
export async function screenshot(tab: string): Promise<string> {
  const r = await client.call("browser.screenshot", { tab });
  return `data:${r.mime};base64,${r.data}`;
}

function attachedPart(f: Attached): Part {
  return f.kind === "image"
    ? { type: "image", media_id: f.id, mime: f.mime, alt: f.name }
    : f.kind === "audio"
      ? { type: "audio", media_id: f.id, mime: f.mime }
      : { type: "file", media_id: f.id, name: f.name, mime: f.mime, bytes: f.bytes };
}

function patchThread(threads: Record<string, Thread>, id: string, patch: Partial<Thread>): Record<string, Thread> {
  const t = threads[id];
  return t ? { ...threads, [id]: { ...t, ...patch } } : threads;
}

/** Operator navigation in the address bar. Only http(s). */
export async function browserNavigate(tab: string, url: string): Promise<void> {
  try {
    await client.call("browser.navigate", { tab, url, by: "operator" });
    void loadTabs();
  } catch (e) {
    notify(t("error.navigate", { error: errText(e) }));
  }
}

export async function browserHistory(tab: string, action: "back" | "forward" | "reload"): Promise<void> {
  try {
    await client.call("browser.history", { tab, action, by: "operator" });
    void loadTabs();
  } catch (e) {
    notify(t(action === "reload" ? "error.reload" : "error.navigate", { error: errText(e) }));
  }
}

export async function browserOpen(url: string): Promise<string | undefined> {
  try {
    const info = await client.call("browser.open", { url, by: "operator" });
    data.set((s) => ({ tabs: [...s.tabs.filter((t) => t.tab !== info.tab), info] }));
    return info.tab;
  } catch (e) {
    notify(t("error.openTab", { error: errText(e) }));
    return undefined;
  }
}

export async function browserClose(tab: string): Promise<void> {
  try {
    await client.call("browser.close", { tab });
    data.set((s) => ({ tabs: s.tabs.filter((t) => t.tab !== tab) }));
  } catch (e) {
    notify(t("error.closeTab", { error: errText(e) }));
  }
}

/** Publish (or revoke) a surface as a standalone page; the summary carries share_path when public. */
export async function shareSurface(id: string, shared: boolean): Promise<string | undefined> {
  try {
    const summary = await client.call("surfaces.share", { surface: id, shared });
    data.set((s) => {
      const doc = s.surfaceDocs[id];
      return {
        surfaces: { ...s.surfaces, [id]: summary },
        surfaceDocs: doc ? { ...s.surfaceDocs, [id]: { ...doc, share_path: summary.share_path } } : s.surfaceDocs,
      };
    });
    return summary.share_path;
  } catch (e) {
    notify(t("error.share", { error: errText(e) }));
    return undefined;
  }
}

export async function setAgentBrowserProfile(
  agent: string,
  browser_profile: "shared" | "isolated" | "incognito",
): Promise<void> {
  try {
    const next = await client.call("agents.update", { agent, browser_profile });
    data.set((s) => ({ agents: { ...s.agents, [next.id]: next } }));
  } catch (e) {
    notify(t("error.save", { error: errText(e) }));
  }
}

export async function cookieSources() {
  try {
    // Only the desktop app reads the browsers: without it the section says so, with no call bound to fail.
    const health = await client.call("system.health", {});
    if (health.subsystems.browser?.status === "off") return [];
    return (await client.call("browser.cookie_sources", {})).sources;
  } catch (e) {
    notify(t("browser.import.needsDesktop", { error: errText(e) }));
    return [];
  }
}

export async function cookieDomains(source: string, filter: string) {
  try {
    return (await client.call("browser.cookie_domains", { source, filter })).domains;
  } catch (e) {
    notify(t("error.readDomains", { error: errText(e) }));
    return [];
  }
}

export async function importCookies(source: string, domains: string[]): Promise<void> {
  try {
    const r = await client.call("browser.import_cookies", { source, domains, profile: "shared" });
    const skipped = r.skipped ? t("browser.import.expired", { n: r.skipped }) : "";
    const failed = r.failed ? t("browser.import.failed", { n: r.failed }) : "";
    notify(`${t("browser.import.done", { n: r.imported })}${skipped}${failed}.`, "info");
  } catch (e) {
    notify(t("error.import", { error: errText(e) }));
  }
}
