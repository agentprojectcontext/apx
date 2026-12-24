// What reaches the attention tray. Questions an agent asks the owner are noticed from the bus; they and tasks waiting
// for the owner leave the tray once answered or moved on. A turn that ends or fails in one of the owner's chats is
// noticed when the chat is still unread a moment later (nobody was looking) and has nothing else coming: the agent's
// work ends once, not at each result that wakes it. Routines, channels and tasks add their own.
import { type CoreEvent, noticeText, type Part } from "@apx/protocol";
import type { Bus } from "../bus.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import { endNotice } from "../domain/run-failure.ts";
import type { Store } from "../domain/store.ts";
import { previewOf } from "../domain/threads.ts";
import { engineLabel } from "../harness/labels.ts";
import { audienceOf } from "./audience.ts";
import { tree } from "./breaker.ts";
import { homeFollows } from "./home-news.ts";
import { droppedWords } from "./owner-words.ts";
import { droppedResult, silent } from "./run-outcome.ts";
import { noticeTaskFailure, noticeTaskJobFailure } from "./task-failure.ts";

/** How long an open chat has to mark a finished turn read before it counts as unseen. */
const UNSEEN_AFTER_MS = 5000;
/** Chats whose turns reach the owner some other way: a routine's news, a delegation's result, a contact's chat. */
const QUIET_KINDS = new Set(["routine", "a2a"]);

export function createAttention(deps: { store: Store; bus: Bus; now?: () => Date; unseenAfterMs?: number }) {
  const { store } = deps;
  const clock = deps.now ?? (() => new Date());
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const lang = () => (store.settings.get("owner_language") === "en" ? "en" : "es");
  /** Runs already looked at: a run may report its end more than once. */
  const ended = new Set<string>();

  /** What the chat still waits for: a turn not run yet, a delegation at work or held, a background job that wakes it. */
  function pending(threadId: string): boolean {
    return (
      store.runs.queuedIds(threadId).length > 0 ||
      store.runs.list(threadId, 10).some((r) => r.state === "working") ||
      store.runs.activeDelegations(threadId) > 0 ||
      store.runs.held(threadId).length > 0 ||
      store.jobs.running().some((j) => j.thread_id === threadId && j.background && j.agent_id)
    );
  }

  /** A turn ended in the owner's chat: if it is still unread in a moment, the tray (and their phone) hears of it. */
  function runEnded(runId: string): void {
    const run = store.runs.get(runId);
    if (!run || (run.state !== "completed" && run.state !== "failed") || run.trigger === "surface") return;
    if (ended.has(run.id)) return;
    if (noticeTaskFailure(store, run)) {
      ended.add(run.id);
      if (ended.size > 500) ended.delete(ended.values().next().value ?? "");
      return;
    }
    // An answer to a channel message already went to that channel; a provider limit is told once per stall.
    if (run.input?.origin?.kind === "channel" || run.end_reason === "provider_limit") return;
    const thread = store.threads.get(run.thread_id);
    if (!thread || QUIET_KINDS.has(thread.kind) || audienceOf(store, thread).kind !== "owner") return;
    // A task that follows something tells what changed in Home, once a day: its turns are no news (DECISIONS.md#d-335).
    const task = thread.task_id ? store.tasks.get(thread.task_id) : undefined;
    if (task?.active_until && run.trigger !== "user" && run.state === "completed" && homeFollows(store, task)) return;
    const dropped = droppedResult(store, run);
    if (ended.has(run.id)) return;
    ended.add(run.id);
    if (ended.size > 500) ended.delete(ended.values().next().value ?? "");
    const timer = setTimeout(() => {
      timers.delete(timer);
      const now = store.threads.get(thread.id);
      // The turn that ends the chain tells it, with the chat's latest words.
      if (
        !now?.unread ||
        pending(thread.id) ||
        store.runs.list(thread.id, 1)[0]?.id !== run.id ||
        (thread.task_id && store.notifications.hasUnread("run", `work:${thread.task_id}`))
      )
        return;
      // A result turn that said nothing and was tried once more (engine `retryDropped`): the retry reports.
      if (dropped && store.runs.list(thread.id, 5).some((r) => r.input?.retry_of === run.id)) return;
      const failed = run.state === "failed";
      const origin = run.input?.origin;
      const from =
        origin?.kind === "delegation_result" || origin?.kind === "task_result"
          ? origin.name
          : origin?.kind === "delegation_results"
            ? origin.results.map((r) => r.name).join(", ")
            : origin?.kind === "workflow_result"
              ? origin.name
              : undefined;
      store.notifications.add({
        kind: "run",
        // A turn that ended without a word or an action is not a finished one: the owner should look.
        level: failed ? "error" : silent(store, run) ? "warn" : "info",
        // An engine session speaks as its engine, never as the agent that opened it (DECISIONS.md#d-274).
        title: now.engine ? engineLabel(store, now.engine) : (store.agents.get(run.agent_id)?.name ?? now.title),
        body: previewOf(
          failed
            ? noticeText({ code: "run.failed", text: now.preview, ...endNotice(run, ownerTimeZone(store)) }, lang())
            : dropped && from
              ? droppedWords(store, from)
              : now.preview,
        ),
        thread_id: thread.id,
        // One unread notice per chat: the latest turn replaces the one before.
        ref: thread.id,
      });
    }, deps.unseenAfterMs ?? UNSEEN_AFTER_MS);
    timer.unref?.();
    timers.add(timer);
  }

  /**
   * Agents paused at a limit the owner set: told once per conversation tree, in the app, until read. Each result that
   * lands while paused adds its own line in the chat, never another notice.
   */
  function paused(threadId: string, notice: Extract<Part, { type: "notice" }>): void {
    const top = tree(store, threadId)[0] ?? threadId;
    const ref = `breaker:${top}`;
    if (store.notifications.hasUnread("agent", ref)) return;
    store.notifications.add({
      kind: "agent",
      level: "warn",
      title: store.threads.get(top)?.title ?? "APX",
      body: previewOf(noticeText(notice, lang())),
      thread_id: threadId,
      ref,
    });
  }

  function onEvent(e: CoreEvent): void {
    if (e.type === "message.created" && e.message.author.kind === "system") {
      const notice = e.message.parts.find(
        (p) => p.type === "notice" && (p.code === "breaker.paused" || p.code === "breaker.held"),
      );
      if (notice?.type === "notice") paused(e.message.thread_id, notice);
    } else if (e.type === "message.part" && e.part.type === "input") {
      if (e.part.state !== "pending") {
        store.notifications.resolve("input", e.part.input_id);
        return;
      }
      const thread = store.threads.get(e.thread_id);
      if (!thread || audienceOf(store, thread).kind !== "owner") return;
      const agentId = store.messages.get(e.message_id)?.author;
      const agent = agentId?.kind === "agent" ? store.agents.get(agentId.id) : undefined;
      store.notifications.add({
        kind: "input",
        level: "warn",
        title: thread.engine ? engineLabel(store, thread.engine) : (agent?.name ?? thread.title),
        body: previewOf([e.part.prompt, e.part.detail].filter(Boolean).join(" — ")),
        thread_id: thread.id,
        ref: e.part.input_id,
      });
    } else if (e.type === "run.updated") {
      runEnded(e.run.id);
    } else if (e.type === "job.updated") {
      const job = store.jobs.get(e.job.id);
      if (job) noticeTaskJobFailure(store, job);
    } else if (e.type === "task.updated") {
      // Raised when a task starts waiting; later updates only clear it once it stops.
      const t = e.task;
      if (!t.awaits_owner || t.state !== "open") store.notifications.resolve("task", t.id);
      if (t.state !== "open") store.notifications.resolve("run", `work:${t.id}`);
      if (t.status !== "review" || t.state !== "open") store.notifications.resolve("task", `review:${t.id}`);
      // Done, dropped or moved to a later date: the reminder is moot.
      if (t.state !== "open" || !t.due_at || t.due_at > clock().toISOString()) store.notifications.resolve("due", t.id);
    }
  }

  const off = deps.bus.on(onEvent);
  return {
    add: store.notifications.add,
    stop: () => {
      off();
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
  };
}

export type Attention = ReturnType<typeof createAttention>;
