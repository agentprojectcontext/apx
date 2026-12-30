// The office board: tasks (tasks.*), kept current by task.updated events.
import type { Params, Result, Task, TaskColumn, TaskState, Thread } from "@apx/protocol";
import { useEffect, useMemo } from "react";
import { t } from "../i18n/index.ts";
import { client } from "./client.ts";
import { createStore, sameItems, useSlice, useSliceBy } from "./createStore.ts";
import { notify } from "./notices.ts";

type State = { tasks: Record<string, Task>; columns: TaskColumn[]; ready: boolean };
const store = createStore<State>({ tasks: {}, columns: [], ready: false });

export const useTasks = <T>(select: (s: State) => T): T => useSlice(store, select);

/** The most tasks.list gives at once. */
const MOST = 500;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = (e: unknown) => notify(t("error.tasks", { error: errText(e) }));

export const tasksLoaded = () => store.get().ready;

const homesOf = (s: State): string[] => Object.values(s.tasks).flatMap((task) => task.thread_id ?? []);
/** Each task's own chat, loaded or not: what hangs from it (a teammate asked there) is the task's, in no chat list. */
export const taskHomes = (): ReadonlySet<string> => new Set(homesOf(store.get()));
/** The same for a view: it renders again only when a task's chat comes or goes. */
export function useTaskHomes(): ReadonlySet<string> {
  const homes = useSliceBy(store, homesOf, sameItems);
  useEffect(() => {
    if (!tasksLoaded()) void loadTasks();
  }, []);
  return useMemo(() => new Set(homes), [homes]);
}

let loading: Promise<void> | undefined;

/** How many ended ones are read: the latest few, or as many as the core gives once the owner looks for them. */
let ended = { done: 30, dropped: 20 };

/** The owner searches or filters: older ended ones are read too, now and on every later load. */
export async function loadEndedTasks(): Promise<void> {
  if (ended.done === MOST) return loading;
  ended = { done: MOST, dropped: MOST };
  // A load already on its way asked for the few.
  await loading;
  await loadTasks();
}

/** Open tasks plus the latest closed ones (done or dropped), so a just-finished card does not vanish. */
export function loadTasks(): Promise<void> {
  loading ??= readTasks().finally(() => {
    loading = undefined;
  });
  return loading;
}

let changedDuringLoad: Set<string> | undefined;

async function readTasks(): Promise<void> {
  const changed = new Set<string>();
  changedDuringLoad = changed;
  try {
    const [open, done, dropped] = await Promise.all([
      client.call("tasks.list", { state: "open" }),
      client.call("tasks.list", { state: "done", limit: ended.done }),
      client.call("tasks.list", { state: "dropped", limit: ended.dropped }),
    ]);
    const listed = [...open.tasks, ...done.tasks, ...dropped.tasks];
    store.set((s) => {
      // An older ended one a chat names is in none of the lists: it stays, or its chip would go.
      const kept = Object.values(s.tasks).filter((x) => asked.has(x.id) && x.state !== "open");
      const tasks = Object.fromEntries([...kept, ...listed].map((x) => [x.id, x]));
      // A live change can arrive while the other two lists are still on their way.
      for (const id of changed) {
        const live = s.tasks[id];
        if (!live) delete tasks[id];
        else if (!tasks[id] || live.updated_at >= tasks[id].updated_at) tasks[id] = live;
      }
      return { tasks, columns: open.columns, ready: true };
    });
  } catch (e) {
    store.set({ ready: true });
    fail(e);
  } finally {
    changedDuringLoad = undefined;
  }
}

/** The task whose conversation this chat is (a "task" thread), read with the board when it is not loaded yet. */
export function useConversationTask(thread: Pick<Thread, "id" | "kind"> | undefined): Task | undefined {
  const conversation = thread?.kind === "task" ? thread.id : undefined;
  useEffect(() => {
    if (conversation && !tasksLoaded()) void loadTasks();
  }, [conversation]);
  return useTasks((s) => (conversation ? Object.values(s.tasks).find((x) => x.thread_id === conversation) : undefined));
}

const asked = new Set<string>();

/** Reads one task the board has not loaded (an old one an agent names in a chat); once per id. */
export function ensureTask(id: string): void {
  // Inbox task labels and menus need the columns even before the board has been opened.
  if (!tasksLoaded()) void loadTasks();
  if (store.get().tasks[id] || asked.has(id)) return;
  asked.add(id);
  void client.call("tasks.get", { task: id }).then(
    (r) => taskChanged(r.task),
    () => undefined,
  );
}

/** Tasks being deleted, with the last change that came meanwhile: they stop first, and an open panel would read it again. */
const leaving = new Map<string, Task | undefined>();

/** A task.updated event. */
export function taskChanged(task: Task): void {
  if (leaving.has(task.id)) {
    leaving.set(task.id, task);
    return;
  }
  // A mutation reply may arrive after a newer live update from the same task.
  const current = store.get().tasks[task.id];
  if (current && task.updated_at < current.updated_at) return;
  changedDuringLoad?.add(task.id);
  store.set((s) => ({ tasks: { ...s.tasks, [task.id]: task } }));
}

/** A task.deleted event. */
export function taskDeleted(id: string): void {
  changedDuringLoad?.add(id);
  store.set((s) => {
    const { [id]: _gone, ...tasks } = s.tasks;
    return { tasks };
  });
}

export async function createTask(p: Params<"tasks.create">) {
  try {
    const task = await client.call("tasks.create", p);
    taskChanged(task);
    return task;
  } catch (e) {
    fail(e);
    return undefined;
  }
}

export async function updateTask(task: string, c: Omit<Params<"tasks.update">, "task">) {
  try {
    taskChanged(await client.call("tasks.update", { task, ...c }));
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

/** What the owner chose on accepting: who does it and its brief; from its card, also where, when, the model and mode. */
export type AcceptanceChoice = Pick<
  Params<"tasks.update">,
  "assignee" | "description" | "save_proposal" | "project" | "start_at" | "due_at" | "model_choice" | "mode"
>;

/** Rechecks the reviewed selection before making any acceptance writes. */
export async function acceptReviewedTasks(rows: { task: Task; choice: AcceptanceChoice }[]): Promise<void> {
  const tasks = rows.map((r) => r.task);
  let accepted = 0;
  try {
    if (tasks.some((task) => !store.get().tasks[task.id])) {
      notify(t("tasks.acceptAll.changed"));
      return;
    }
    const current = await Promise.all(tasks.map((task) => client.call("tasks.get", { task: task.id })));
    if (
      current.some(({ task }, i) => !task.proposed || task.state !== "open" || task.updated_at !== tasks[i]?.updated_at)
    ) {
      notify(t("tasks.acceptAll.changed"));
      return;
    }
    for (const { task, choice } of rows) {
      await client
        .call("tasks.update", { task: task.id, proposed: false, proposal_updated_at: task.updated_at, ...choice })
        .then(
          (updated) => {
            taskChanged(updated);
            accepted++;
          },
          () => undefined,
        );
    }
    if (accepted < tasks.length) reportAcceptanceFailure(accepted, tasks.length);
  } catch {
    reportAcceptanceFailure(accepted, tasks.length);
  }
}

/** Turns an idea the owner had saved, or what a person asked them, into a task: who does it and what is to be done. */
export const convertIdea = (task: Task, { assignee, description, project }: AcceptanceChoice) =>
  updateTask(task.id, {
    ...(assignee ? { assignee } : {}),
    ...(project ? { project } : {}),
    ...(description === undefined ? {} : { description }),
    ...(task.kind === "commitment" ? { kind: "task", awaits_owner: false } : {}),
  });

/** The owner says it does not wait for them: whoever has it goes on. A question still open keeps it waiting. */
export async function stopWaiting(task: string): Promise<void> {
  try {
    const now = await client.call("tasks.update", { task, awaits_owner: false });
    taskChanged(now);
    if (now.awaits_owner) notify(t("tasks.stillAsks"));
  } catch (e) {
    fail(e);
  }
}

function reportAcceptanceFailure(accepted: number, total: number): void {
  notify(
    accepted > 0
      ? t("tasks.acceptAll.partial", { n: accepted, total })
      : t(total === 1 ? "tasks.acceptAll.failedOne" : "tasks.acceptAll.failed"),
  );
}

export async function closeTask(task: string, state: TaskState) {
  try {
    taskChanged(await client.call("tasks.close", { task, state }));
  } catch (e) {
    fail(e);
  }
}

/** How a commitment went; renegotiated keeps it open with the new date. */
export async function settleTask(task: string, outcome: Params<"tasks.settle">["outcome"], due_at?: string) {
  try {
    taskChanged(await client.call("tasks.settle", { task, outcome, ...(due_at ? { due_at } : {}) }));
  } catch (e) {
    fail(e);
  }
}

/** Stops what runs on a task and keeps it stopped, or lets it go on. */
export async function pauseTask(task: string, paused: boolean): Promise<void> {
  try {
    taskChanged((await client.call("tasks.pause", { task, paused })).task);
  } catch (e) {
    fail(e);
  }
}

/** Deletes a task: it stops and goes from every list; for 30 days it can be brought back. */
export async function deleteTask(task: string): Promise<boolean> {
  leaving.set(task, undefined);
  try {
    await client.call("tasks.delete", { task });
    leaving.delete(task);
    taskDeleted(task);
    notify(t("tasks.deleted"), "info", { label: t("tasks.undo"), run: () => void restoreTask(task) });
    return true;
  } catch (e) {
    // Not deleted: what changed meanwhile is how it stands (stopped, usually).
    const now = leaving.get(task);
    leaving.delete(task);
    if (now) taskChanged(now);
    fail(e);
    return false;
  }
}

/** What was deleted and can still be brought back, the latest first; undefined when it could not be read. */
export async function deletedTasks(): Promise<Result<"tasks.deleted">["tasks"] | undefined> {
  try {
    return (await client.call("tasks.deleted", {})).tasks;
  } catch (e) {
    fail(e);
    return undefined;
  }
}

/** Brings back a deleted task; it comes back stopped. */
export async function restoreTask(task: string): Promise<boolean> {
  try {
    taskChanged(await client.call("tasks.restore", { task }));
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

export async function commentTask(task: string, text: string): Promise<boolean> {
  try {
    await client.call("tasks.comment", { task, text });
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}
