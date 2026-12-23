// Stopping a task and going on with it, and deleting one with time to bring it back (DECISIONS.md#d-326).
import type { Task } from "@apx/protocol";
import { ownerAgentOf } from "../domain/owner-work.ts";
import type { Store } from "../domain/store.ts";
import { ownerOrdered } from "../domain/task-asked.ts";
import type { Engine } from "../engine/engine.ts";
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

/** Every chat where the task is worked: its own, its agents' and what those opened. */
const chatsOf = (store: Store, task: Pick<Task, "id" | "thread_id">): string[] => [
  ...new Set(
    [task.thread_id, ...store.threads.byTask(task.id).map((t) => t.id)].flatMap((id) => store.threads.family(id)),
  ),
];

/** Stops what runs in these chats, background commands included; how many it stopped. */
function stopIn(store: Store, engine: Engine, ids: string[]): number {
  let stopped = 0;
  for (const id of ids) stopped += engine.cancel(id);
  for (const job of store.jobs.running()) if (ids.includes(job.thread_id) && engine.jobs.cancel(job.id)) stopped++;
  return stopped;
}

export function taskHoldHandlers(store: Store, engine: Engine) {
  /** The owner in an app, or their agent in a turn they asked for. */
  const ownersOrder = (ctx: CallContext): void => {
    const direct =
      ctx.actor === "human" &&
      !ctx.agent &&
      !ctx.client &&
      !ctx.flowEvent &&
      (!ctx.channel || ctx.channel.role === "owner");
    const agent = ctx.agent;
    if (!direct && !(agent && ownerAgentOf(store, ctx) && ownerOrdered(store, agent.run_id, agent.thread_id)))
      throw unauthorized("only the owner stops a task or lets it go on: do it when they ask you to");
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
    if (!store.threads.byTask(task.id).length) {
      startTaskWork(store, engine.admit, task, task.assignee, asker);
      return;
    }
    ask(store, engine.admit, task, task.assignee, "Go on with this task from where it stands.", asker, {
      kind: "system",
    });
  };

  return {
    "tasks.pause": ({ task, paused }, ctx) => {
      ownersOrder(ctx);
      const cur = writableTask(store, task, ctx);
      if (cur.state !== "open") throw conflict("the task is closed: there is nothing to stop");
      if (cur.proposed) throw conflict("the task was not accepted yet: nothing has started");
      const ids = chatsOf(store, cur);
      if (ctx.agent && ids.includes(ctx.agent.thread_id))
        throw conflict("this is the task's own chat: end your turn, or ask the owner with ask_owner");
      if (paused === Boolean(cur.paused_at)) return { task: store.tasks.shown(cur), stopped: 0 };
      const by = ctx.agent?.id ?? "owner";
      const from = ctx.agent && { thread: ctx.agent.thread_id, run: ctx.agent.run_id };
      // Marked first: what a stopped turn wakes finds the task already paused.
      const changed = store.tasks.change(task, { paused }, by, undefined, from) as Task;
      if (paused) return { task: store.tasks.shown(changed), stopped: stopIn(store, engine, ids) };
      goOn(changed, ctx);
      return { task: store.tasks.shown(store.tasks.get(task) ?? changed), stopped: 0 };
    },
    "tasks.delete": async ({ task }, ctx) => {
      const cur = writableTask(store, task, ctx);
      const ids = chatsOf(store, cur);
      if (cur.state === "open" && !cur.paused_at) store.tasks.change(task, { paused: true }, "owner");
      engine.thawTask(task, true, true);
      stopIn(store, engine, ids);
      // A turn half-way through a tool may still be changing things: it is gone only once that ends.
      const until = Date.now() + STOP_WAIT_MS;
      while (store.threads.busy(ids) && Date.now() < until) await new Promise((r) => setTimeout(r, STOP_POLL_MS));
      if (store.threads.busy(ids))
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
    "tasks.restore": ({ task }) => {
      const chat = store.taskTrash.chat(task);
      if (!chat) throw notFound("this task cannot be brought back any more");
      return store.tx(() => {
        for (const id of store.threads.context(chat).put_away ?? [])
          if (store.threads.get(id)) store.threads.arrange(id, { archived: false });
        store.threads.mergeContext(chat, { put_away: undefined });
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
  for (const { id, thread_id } of gone) {
    const ids = store.threads.get(thread_id) ? store.threads.family(thread_id) : [];
    await beforeDelete?.(ids);
    // Brought back meanwhile: it stays.
    if (!store.taskTrash.chat(id)) continue;
    const files = store.tx(() => {
      store.tasks.remove(id);
      return store.threads.remove(ids);
    });
    removeThreadFiles(home, files);
  }
  return gone.length;
}
