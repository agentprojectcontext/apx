// Live link to the core: one socket, events folded into the store, refetch on reconnect or seq gap.

import type { CoreEvent, EventFrame } from "@apx/protocol";
import type { ApxSocket } from "@apx/protocol/client";
import { t } from "../i18n/index.ts";
import { documentToOpen } from "../panel/documents.ts";
import { catalogReading, extensionsChanged } from "../resources/extensionInstall.ts";
import { go, nav } from "../shell/nav.ts";
import { shown as shownPanelMode } from "../shell/panelMode.ts";
import { bootstrap, refetchLoaded } from "./actions.ts";
import { calls } from "./calls.ts";
import { client } from "./client.ts";
import { flowDraftChanged } from "./flowDrafts.ts";
import { flowRunMoved, flowTestHeard } from "./flowTests.ts";
import { jobsChanged } from "./jobs.ts";
import { loadCatalog, models, whenModelsChange } from "./models.ts";
import { loadNotifications, notificationChanged } from "./notifications.ts";
import { denied } from "./pairing.ts";
import { hasNotice, proposalChanged, refreshQuestions } from "./pendingQuestions.ts";
import { refreshWhileLive } from "./refreshWhileLive.ts";
import { routineRunChanged } from "./routines.ts";
import { setLiveSocket } from "./socketCall.ts";
import { data, sameThread, upsertMessage } from "./state.ts";
import { loadDiskStatus } from "./storage.ts";
import { loadTasks, taskChanged, taskDeleted, tasksLoaded } from "./tasks.ts";
import { teamChanged } from "./teamSync.ts";
import { forgetThreads } from "./threadAdmin.ts";
import { needsPairing } from "./token.ts";
import { loadUpdates, notePanel } from "./updates.ts";

const RETRY_MS = [1000, 2000, 4000, 8000, 15000];

let started = false;
let socket: ApxSocket | undefined;
let attempt = 0;
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let refetchTimer: ReturnType<typeof setTimeout> | undefined;
const lastSeq = new Map<string, number>();

export function startLive(): void {
  if (started) return;
  started = true;
  void connect();
  // Coming back to the window (e.g. from the terminal) reloads everything, in case an event was missed.
  window.addEventListener("focus", () => {
    if (data.get().connection === "online") scheduleRefetch();
  });
}

/** Offline banner's "Retry": skip the backoff wait. */
export function retryNow(): void {
  if (timer) clearTimeout(timer);
  timer = undefined;
  attempt = 0;
  const old = socket;
  socket = undefined;
  void connect();
  old?.close();
}

async function connect(): Promise<void> {
  const gen = ++generation;
  // While retrying keep "offline" (and its banner) until a connection actually succeeds.
  if (data.get().connection !== "offline") data.set({ connection: "connecting" });
  let s: ApxSocket | undefined;
  try {
    // The health probe fails fast when the core is down; the socket alone can wait for its full timeout. A refused
    // socket says nothing of why: the probe's error does (a revoked token shows the pairing gate).
    const probe = client.call("system.health", {});
    const [sock, health] = await Promise.all([
      client.connect().catch(async (e: unknown) => {
        await probe;
        throw e;
      }),
      probe,
    ]);
    s = sock;
    notePanel(health);
    if (gen !== generation) return s.close();
    socket = s;
    setLiveSocket(s);
    lastSeq.clear();
    s.onEvent(onFrame);
    // Subscribe first, then read: nothing that happens in between is lost.
    data.set({ connection: "online", error: undefined });
    if (await refreshWhileLive(s.closed, bootstrap, refetchLoaded)) {
      if (gen !== generation) return;
      void loadNotifications();
      void refreshQuestions();
      void loadUpdates();
      void loadDiskStatus();
      if (tasksLoaded()) void loadTasks();
      routineRunChanged();
      attempt = 0;
      await s.closed;
    }
    if (socket === s) setLiveSocket(undefined);
    if (gen !== generation) return;
    data.set({ connection: "offline", error: t("offline.lost") });
  } catch (e) {
    s?.close();
    if (gen !== generation) return;
    if (needsPairing(e)) return denied();
    data.set({ connection: "offline", error: e instanceof Error ? e.message : String(e) });
  }
  schedule();
}

function schedule(): void {
  if (timer) return;
  const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)] ?? 15000;
  attempt++;
  timer = setTimeout(() => {
    timer = undefined;
    void connect();
  }, wait);
}

/** Views that follow a stream of their own (a terminal's output, a chat's commands) without going through the store. */
const watchers = new Set<(ev: CoreEvent) => void>();
export function watchEvents(listener: (ev: CoreEvent) => void): () => void {
  watchers.add(listener);
  return () => watchers.delete(listener);
}

function onFrame(frame: EventFrame): void {
  const prev = lastSeq.get(frame.stream);
  lastSeq.set(frame.stream, frame.seq);
  if (prev != null && frame.seq !== prev + 1) scheduleRefetch();
  if (frame.stream !== "core") return;
  // The core built and validated the event; an unknown type (a newer core) falls through apply's switch.
  const ev = frame.payload as CoreEvent | undefined;
  if (ev && typeof ev === "object" && typeof ev.type === "string") {
    apply(ev);
    for (const w of watchers) w(ev);
  }
}

function scheduleRefetch(): void {
  if (refetchTimer) return;
  refetchTimer = setTimeout(() => {
    refetchTimer = undefined;
    void bootstrap()
      .then(refetchLoaded)
      .catch(() => {});
    // An open Marketplace too: an install from the terminal or while the core was away sends no event here.
    extensionsChanged();
  }, 300);
}

function apply(ev: CoreEvent): void {
  switch (ev.type) {
    case "thread.updated":
      data.setSoon((s) =>
        sameThread(s.threads[ev.thread.id], ev.thread) ? {} : { threads: { ...s.threads, [ev.thread.id]: ev.thread } },
      );
      // A call began, spoke or ended, maybe on the phone: whether one goes on (a panel that never asked shows none).
      if (ev.thread.kind === "call" && calls.get().status)
        void client.call("calls.status", {}).then(
          (status) => calls.set({ status }),
          () => {},
        );
      return;
    case "thread.deleted":
      forgetThreads([ev.thread_id, ...ev.children]);
      return;
    case "message.created":
    case "message.updated": {
      const m = ev.message;
      if (m.parts.some(hasNotice)) void refreshQuestions();
      data.setSoon((s) => {
        const list = s.messages[m.thread_id];
        if (!list) return {};
        // The real user message replaces its optimistic copy.
        const text = m.author.kind === "user" && m.parts[0]?.type === "text" ? m.parts[0].text : undefined;
        const optimistic =
          text !== undefined && !list.some((x) => x.id === m.id)
            ? list.find((x) => x.id.startsWith("local_") && x.parts[0]?.type === "text" && x.parts[0].text === text)
            : undefined;
        const base = optimistic ? list.filter((x) => x.id !== optimistic.id) : list;
        return { messages: { ...s.messages, [m.thread_id]: upsertMessage(base, m) } };
      });
      return;
    }
    case "message.deleted": {
      void refreshQuestions();
      const gone = new Set(ev.message_ids);
      data.setSoon((s) => {
        const list = s.messages[ev.thread_id];
        return list ? { messages: { ...s.messages, [ev.thread_id]: list.filter((m) => !gone.has(m.id)) } } : {};
      });
      return;
    }
    case "message.part":
      if (hasNotice(ev.part)) void refreshQuestions();
      data.setSoon((s) => {
        const list = s.messages[ev.thread_id];
        const cur = list?.find((m) => m.id === ev.message_id);
        if (!list || !cur) {
          // A part for a message we have not seen: the next refetch brings it whole.
          if (list) scheduleRefetch();
          return {};
        }
        // A part past the end means one before it was missed: the refetch brings the message whole, without a hole.
        if (ev.index > cur.parts.length) {
          scheduleRefetch();
          return {};
        }
        const parts = [...cur.parts];
        parts[ev.index] = ev.part;
        // Same id, same seq: it keeps its place, no re-sort of the whole transcript per streamed piece.
        const next = { ...cur, parts };
        return { messages: { ...s.messages, [ev.thread_id]: list.map((m) => (m === cur ? next : m)) } };
      });
      {
        const document = documentToOpen(ev, nav.get().threadId);
        if (document) go.document(document.media_id);
      }
      return;
    case "run.updated":
      data.setSoon((s) => ({ runs: { ...s.runs, [ev.run.id]: ev.run } }));
      jobsChanged();
      if (ev.run.trigger === "routine") routineRunChanged();
      return;
    case "job.updated":
      jobsChanged();
      return;
    case "task.updated":
      proposalChanged(ev.task.id);
      taskChanged(ev.task);
      return;
    case "task.deleted":
      proposalChanged(ev.task_id);
      taskDeleted(ev.task_id);
      return;
    case "notification.updated":
      notificationChanged(ev.notification);
      return;
    case "surface.updated":
      data.setSoon((s) => ({ surfaces: { ...s.surfaces, [ev.surface.id]: ev.surface } }));
      return;
    case "surface.deleted":
      data.setSoon((s) => {
        const { [ev.surface_id]: _gone, ...surfaces } = s.surfaces;
        return { surfaces };
      });
      return;
    case "surface.state":
      data.setSoon((s) =>
        ev.surface_id in s.surfaceStates ? { surfaceStates: { ...s.surfaceStates, [ev.surface_id]: ev.state } } : s,
      );
      return;
    case "team.updated":
      teamChanged();
      return;
    case "flow.draft":
      flowDraftChanged({ flow: ev.flow, project: ev.project, version: ev.draft_version, by: ev.by });
      return;
    case "flow.test":
      flowTestHeard(ev);
      return;
    case "flow.run":
      flowRunMoved(ev);
      return;
    case "browser.tabs":
      // The core checks a node's tabs before pushing them.
      data.setSoon({ tabs: ev.tabs });
      return;
    case "panel.mode":
      shownPanelMode(ev.mode);
      return;
    case "storage.changed":
      void loadDiskStatus();
      return;
    case "extensions.changed":
      extensionsChanged();
      return;
    case "extensions.catalog_reading":
      catalogReading(ev.id, ev.done, ev.total);
      return;
    case "models.changed":
      // Only a list already shown: the next screen that needs one asks for it anyway.
      if (models.get().catalogLoad !== "idle") void loadCatalog();
      for (const reread of whenModelsChange) reread();
      return;
    case "computer.progress":
      data.setSoon((s) => ({ computerProgress: { ...s.computerProgress, [ev.thread_id]: ev.stage } }));
      return;
    case "run.thinking":
      // An empty text: it stopped thinking (the core says so whenever a turn writes, acts or ends).
      data.setSoon((s) => ({ thinking: { ...s.thinking, [ev.thread_id]: ev.text } }));
      return;
  }
}
