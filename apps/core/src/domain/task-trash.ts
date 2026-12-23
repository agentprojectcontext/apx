// Tasks the owner deleted and may still bring back: until then they are nowhere, as if gone (DECISIONS.md#d-326).
import type { Task } from "@apx/protocol";
import type { Bus } from "../bus.ts";
import { opt, qb, type Sql } from "./sql.ts";

const now = () => new Date().toISOString();

type Tasks = { get(id: string, deleted?: true): Task | undefined; shown(task: Task): Task };

export function taskTrashRepo({ one, all, run }: Sql, bus: Bus, { get, shown }: Tasks) {
  const mark = (id: string, deleted_at: string | null) => {
    run(qb.updateTable("tasks").set({ deleted_at }).where("id", "=", id));
    const data = JSON.stringify({ deleted: deleted_at !== null });
    run(qb.insertInto("task_events").values({ task_id: id, at: now(), op: "update", by: "owner", data }));
  };
  return {
    /** A deleted task as it was. */
    get: (id: string): Task | undefined => get(id, true),
    put(id: string): void {
      mark(id, now());
      bus.emit({ type: "task.deleted", task_id: id });
    },
    restore(id: string): Task {
      mark(id, null);
      const task = get(id) as Task;
      bus.emit({ type: "task.updated", task: shown(task) });
      return task;
    },
    /** A deleted task's conversation, while it can still be brought back. */
    chat(id: string): string | undefined {
      return one(qb.selectFrom("tasks").select("thread_id").where("id", "=", id).where("deleted_at", "is not", null))
        ?.thread_id;
    },
    /** What was deleted since `at`, the latest first. */
    since(at: string): Array<{ id: string; title: string; project_id?: string; deleted_at: string }> {
      return all(
        qb
          .selectFrom("tasks")
          .select(["id", "title", "project_id", "deleted_at"])
          .where("deleted_at", ">=", at)
          .orderBy("deleted_at", "desc"),
      ).map((r) => ({
        id: r.id,
        title: r.title,
        ...opt("project_id", r.project_id),
        deleted_at: String(r.deleted_at),
      }));
    },
    before(at: string): Array<{ id: string; thread_id: string }> {
      return all(qb.selectFrom("tasks").select(["id", "thread_id"]).where("deleted_at", "<", at));
    },
    /** Whether this chat is a deleted task's own, or one of its agents'. */
    holds(thread: { id: string; task_id?: string | undefined }): boolean {
      return Boolean(
        one(
          qb
            .selectFrom("tasks")
            .select("id")
            .where("deleted_at", "is not", null)
            .where((eb) => eb.or([eb("thread_id", "=", thread.id), eb("id", "=", thread.task_id ?? "")])),
        ),
      );
    },
  };
}
