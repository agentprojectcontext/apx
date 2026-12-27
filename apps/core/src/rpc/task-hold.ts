// Stopping a task and going on with it, and deleting one with time to bring it back (DECISIONS.md#d-326).
import type { Task } from "@apx/protocol";
import { restOf } from "@apx/protocol/task-talk";
import { ownerAsksToGoOn, ownerAsksToStop } from "../domain/owner-asks.ts";
import { ownerAgentOf } from "../domain/owner-work.ts";
import type { Store } from "../domain/store.ts";
import { toWork } from "../domain/task-session.ts";
import type { Engine } from "../engine/engine.ts";
import { letGoOn, stopTask } from "../engine/task-freeze.ts";
import { type Asker, ask, startsLater, startTaskWork } from "../engine/task-work.ts";
import { conflict, notFound, unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";
import { writableTask } from "./task-writer.ts";
import { removeThreadFiles } from "./thread-admin.ts";

export const KEEP_DELETED_MS = 30 * 24 * 3600_000;
export const PURGE_EVERY_MS = 6 * 3600_000;
const STOP_WAIT_MS = 10_000;
const STOP_POLL_MS = 50;

/**
 * Every chat where the task is worked: its own, its agents' and what those opened, down to another task's (a subtask
 * is stopped, deleted and gone on its own). The same ones when it stops, when it is deleted and when it goes for good.
 */
export function chatsOf(store: Store, task: Pick<Task, "id" | "thread_id">): string[] {
  const others = (id: string): boolean => {
    const thread = store.threads.get(id);
    return !thread || Boolean((thread.task_id ?? store.tasks.byThread(id)?.id ?? task.id) !== task.id);
  };
  const found = new Set<string>();
  const add = (id: string): void => {
    if (found.has(id) || others(id)) return;
    found.add(id);
    for (const child of store.threads.children(id)) add(child);
  };
  for (const id of [task.thread_id, ...store.threads.byTask(task.id).map((t) => t.id)]) add(id);
  return [...found];
}

/** Stops what runs in these chats, background commands included; how many it stopped. */
function stopIn(store: Store, engine: Engine, ids: string[]): number {
  let stopped = 0;
  for (const id of ids) stopped += engine.cancel(id);
  for (const job of store.jobs.running()) if (ids.includes(job.thread_id) && engine.jobs.cancel(job.id)) stopped++;
  return stopped;
}

/** Stops a task and what is under it: marked first, so what a stopped turn wakes finds them already paused. */
export function stopWork(store: Store, engine: Engine, task: Task, by: Parameters<typeof stopTask>[2]): number {
  return stopIn(store, engine, [...new Set(stopTask(store, task, by).flatMap((t) => chatsOf(store, t)))]);
}

/** Whether nothing runs in these chats, given a while: a turn half-way through a tool may still be changing things. */
export async function settled(ids: string[], busy: (ids: string[]) => boolean): Promise<boolean> {
  const until = Date.now() + STOP_WAIT_MS;
  while (busy(ids) && Date.now() < until) await new Promise((r) => setTimeout(r, STOP_POLL_MS));
  return !busy(ids);
}

/** Why its agent takes it up again: what it is told, and what the chat shows. */
const TAKEN_UP = {
  resumed: { asks: "Go on with this task from where it stands.", text: "You resumed the task" },
  reopened: {
    asks: "The owner opened this task again after it had ended. See what is still missing and go on with it; if nothing says what, ask them.",
    text: "You reopened the task",
  },
};

/** Gives its agent a turn to go on with a task, or to begin it: with only a title, as an idea has, that is the work. */
export function takeUp(
  store: Store,
  engine: Pick<Engine, "admit">,
  task: Task,
  asker: Asker,
  why: keyof typeof TAKEN_UP = "resumed",
): void {
  if (!task.assignee || !store.agents.get(task.assignee)) return;
  if (!store.threads.byTask(task.id).length) {
    startTaskWork(store, engine.admit, task, task.assignee, asker, { bare: true });
    return;
  }
  const { asks, text } = TAKEN_UP[why];
  ask(store, engine.admit, task, task.assignee, asks, asker, { kind: "system" }, undefined, [
    { type: "notice", level: "info", code: `task.${why}`, text },
  ]);
}

export function taskHoldHandlers(store: Store, engine: Engine) {
  /** The owner in an app (or their yes on a card), or their agent when they ask for it in that very turn. */
  const ownersOrder = (ctx: CallContext, paused: boolean): void => {
    // An agent's call acts as the human only once they said yes to its card (ToolContext.callAsOwner).
    const direct =
      ctx.actor === "human" &&
      !ctx.client &&
      !ctx.flowEvent &&
      !ctx.extensionEvent &&
      (!ctx.channel || ctx.channel.role === "owner");
    const agent = ctx.agent;
    if (direct) return;
    const asks = paused ? ownerAsksToStop : ownerAsksToGoOn;
    if (agent && ownerAgentOf(store, ctx) && asks(store, agent)) return;
    throw unauthorized(
      paused
        ? "only the owner stops a task: do it when they ask you to"
        : "only the owner lets a stopped task go on, in words of their own in this chat: tell them it is stopped",
    );
  };

  /** Lets what it kept run or, with nothing kept, gives its agent a turn to go on. */
  const goOn = (task: Task, ctx: CallContext): void => {
    if (engine.thawTask(task.id, true)) return;
    if (!task.assignee || task.proposed || task.awaits_owner || task.status === "review" || startsLater(task)) return;
    const from = ctx.agent && store.agents.get(ctx.agent.id);
    const asker: Asker =
      ctx.agent && from
        ? {
            kind: "agent",
            id: from.id,
            name: from.name,
            thread_id: ctx.agent.thread_id,
            run_id: ctx.agent.run_id,
            depth: (store.runs.get(ctx.agent.run_id)?.depth ?? 0) + 1,
          }
        : { kind: "owner" };
    takeUp(store, engine, task, asker);
  };

  const stop = (task: Task, by: Parameters<typeof stopTask>[2]): number => stopWork(store, engine, task, by);

  /** Whether whoever asks could bring this one back: a task out of their reach is not named to them. */
  const restorable = (id: string, ctx: CallContext): boolean => {
    try {
      writableTask(store, id, ctx, store.taskTrash.get);
      return true;
    } catch {
      return false;
    }
  };

  return {
    "tasks.pause": ({ task, paused }, ctx) => {
      ownersOrder(ctx, paused);
      const cur = writableTask(store, task, ctx);
      if (cur.state !== "open") throw conflict("the task is closed: there is nothing to stop");
      if (cur.proposed) throw conflict("the task was not accepted yet: nothing has started");
      const ids = chatsOf(store, cur);
      if (ctx.agent && ids.includes(ctx.agent.thread_id))
        throw conflict("this is the task's own chat: end your turn, or ask the owner with ask_owner");
      // Nobody is on it though nobody stopped it: left for later, never begun, or waiting for its date.
      const begins = !paused && !cur.paused_at && Boolean(cur.assignee) && restOf(cur) !== undefined;
      if (paused === Boolean(cur.paused_at) && !begins) return { task: store.tasks.shown(cur), stopped: 0 };
      const by = {
        by: ctx.agent?.id ?? "owner",
        from: ctx.agent && { thread: ctx.agent.thread_id, run: ctx.agent.run_id },
      };
      if (paused) return { stopped: stop(cur, by), task: store.tasks.shown(store.tasks.get(task) ?? cur) };
      if (begins) goOn(toWork(store, cur, by.by, by.from), ctx);
      else for (const t of letGoOn(store, cur, by)) goOn(t, ctx);
      return { task: store.tasks.shown(store.tasks.get(task) ?? cur), stopped: 0 };
    },
    "tasks.delete": async ({ task }, ctx) => {
      const cur = writableTask(store, task, ctx);
      const ids = chatsOf(store, cur);
      // A proposal never started: brought back it is still one, not a stopped task (which only the owner's yes starts).
      if (cur.state === "open" && !cur.paused_at && !cur.proposed) stop(cur, { by: "owner" });
      engine.thawTask(task, true, true);
      stopIn(store, engine, ids);
      if (!(await settled(ids, (chats) => store.threads.busy(chats))))
        throw conflict("something is still finishing in this task: it is stopped now, delete it in a moment");
      store.tx(() => {
        const put = ids.filter((id) => {
          const chat = store.threads.get(id);
          return chat && !chat.archived;
        });
        store.notifications.dropThreads(ids);
        store.notifications.resolve("task", task);
        store.notifications.resolve("due", task);
        store.threads.mergeContext(cur.thread_id, { put_away: put });
        for (const id of put) store.threads.arrange(id, { archived: true });
        store.taskTrash.put(task);
      });
      return { deleted: task };
    },
    "tasks.deleted": (_params, ctx) => {
      const since = new Date(Date.now() - KEEP_DELETED_MS).toISOString();
      return { tasks: store.taskTrash.since(since).filter(({ id }) => restorable(id, ctx)) };
    },
    "tasks.restore": ({ task }, ctx) => {
      const chat = store.taskTrash.chat(task);
      if (!chat) throw notFound("this task cannot be brought back any more");
      writableTask(store, task, ctx, store.taskTrash.get);
      return store.tx(() => {
        // Only what its deletion put away: a chat that was archived already, or moved to another session, stays so.
        for (const id of store.threads.context(chat).put_away ?? [])
          if (store.threads.get(id) && !store.threads.context(id).moved_to)
            store.threads.arrange(id, { archived: false });
        store.threads.mergeContext(chat, { put_away: undefined, wait_told: undefined });
        return store.tasks.shown(store.taskTrash.restore(task));
      });
    },
  } satisfies Partial<Handlers>;
}

/** Tasks deleted longer ago than they can be brought back go for good, with their history and conversation. */
export async function purgeDeletedTasks(
  store: Store,
  home: string,
  at: Date,
  beforeDelete?: (ids: string[]) => Promise<void>,
): Promise<number> {
  const gone = store.taskTrash.before(new Date(at.getTime() - KEEP_DELETED_MS).toISOString());
  let purged = 0;
  for (const { id, thread_id } of gone) {
    // A chat the owner took out of the archive is in use again: it stays, no longer naming the task.
    const ids = chatsOf(store, { id, thread_id }).filter((c) => c === thread_id || store.threads.get(c)?.archived);
    const talk = store.threads.aboutTask(id);
    if (talk) ids.push(talk.id);
    if (store.threads.busy(ids)) continue;
    await beforeDelete?.(ids);
    // Brought back meanwhile, or at work: it stays for the next round.
    if (!store.taskTrash.chat(id) || store.threads.busy(ids)) continue;
    purged++;
    const files = store.tx(() => {
      store.tasks.remove(id);
      return store.threads.remove(ids);
    });
    removeThreadFiles(home, files);
  }
  return purged;
}
