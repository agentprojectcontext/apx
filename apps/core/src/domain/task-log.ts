// What was done on a task, read from its chats' messages and steps and its own history (DECISIONS.md#d-326).
import type { Message, TaskWorkEntry } from "@apx/protocol";
import { planSteps } from "@apx/protocol/task-plan";
import { qb, type Sql } from "./sql.ts";
import type { StageChange } from "./task-stages.ts";

const PAGE = 40;
const SAID = 400;

/** One page of a task's work, newest first: what its agents did and said in `threads`, and its stages. */
export function taskWork(
  q: Sql,
  o: { task: string; threads: string[]; before?: string | undefined },
): { entries: TaskWorkEntry[]; next?: string } {
  const older = o.threads.length
    ? q.all(
        qb
          .selectFrom("messages")
          .select(["id", "created_at"])
          .where("thread_id", "in", o.threads)
          .where("author", "like", '%"agent"%')
          .$if(o.before !== undefined, (b) => b.where("created_at", "<", o.before as string))
          .orderBy("created_at", "desc")
          .limit(PAGE + 1),
      )
    : [];
  // A page ends between two instants, so none written in the same one is left out.
  const from = older.length > PAGE ? older[PAGE - 1]?.created_at : undefined;
  const messages = older.length
    ? q.all(
        qb
          .selectFrom("messages")
          .select(["id", "author", "parts", "created_at", "run_id"])
          .where("thread_id", "in", o.threads)
          .where("author", "like", '%"agent"%')
          .$if(o.before !== undefined, (b) => b.where("created_at", "<", o.before as string))
          .$if(from !== undefined, (b) => b.where("created_at", ">=", from as string)),
      )
    : [];
  const runs = [...new Set(messages.flatMap((m) => m.run_id ?? []))];
  const began = new Map(
    runs.length
      ? q
          .all(qb.selectFrom("steps").select(["run_id", "call_id", "started_at"]).where("run_id", "in", runs))
          .map((s) => [`${s.run_id}:${s.call_id}`, s.started_at] as const)
      : [],
  );
  const entries: TaskWorkEntry[] = [];
  for (const m of messages) {
    const author = JSON.parse(m.author) as Message["author"];
    if (author.kind !== "agent") continue;
    let at = m.created_at;
    (JSON.parse(m.parts) as Message["parts"]).forEach((p, i) => {
      const id = `${m.id}:${i}`;
      if (p.type === "tool") {
        at = began.get(`${m.run_id}:${p.call_id}`) ?? at;
        // What it changed shows as the stage that moved.
        if (p.tool === "task_update" && p.status === "ok") return;
        entries.push({ id, at, kind: "step", by: author.id, text: p.title, tool: p.tool, status: p.status });
      } else if (p.type === "text" && p.text.trim()) {
        const text = p.text.trim();
        entries.push({
          id,
          at,
          kind: "said",
          by: author.id,
          text: text.length > SAID ? `${text.slice(0, SAID)}…` : text,
        });
      }
    });
  }
  entries.push(...stageLines(q, o.task).filter((e) => (!o.before || e.at < o.before) && (!from || e.at >= from)));
  // The sort is stable and each message's parts are in order, so what shares an instant keeps it.
  entries.sort((a, b) => a.at.localeCompare(b.at)).reverse();
  return { entries, ...(from ? { next: from } : {}) };
}

/** The stages that began or were finished, by their title as it was then. */
function stageLines(q: Sql, task: string): TaskWorkEntry[] {
  const titles = new Map(
    q
      .all(qb.selectFrom("task_stages").select(["id", "title"]).where("task_id", "=", task))
      .map((s) => [s.id, s.title] as const),
  );
  const rows = q.all(
    qb.selectFrom("task_events").select(["n", "at", "by", "data"]).where("task_id", "=", task).orderBy("n"),
  );
  // A plan written whole says each step's state, not which moved: that is told by the plan before it.
  let before = new Map<string, string>();
  return rows.flatMap((r) => {
    const { stages, plan } = JSON.parse(r.data) as { stages?: StageChange[]; plan?: string | null };
    if (plan !== undefined) {
      const had = before;
      const steps = planSteps(plan ?? "") ?? [];
      before = new Map(steps.map((s) => [s.step, s.state]));
      if (!stages)
        return steps.flatMap((s, i) =>
          s.state === "pending" || had.get(s.step) === s.state
            ? []
            : [{ id: `stage:${r.n}:${i}`, at: r.at, kind: "stage" as const, by: r.by, text: s.step, state: s.state }],
        );
    }
    return (stages ?? []).flatMap((s, i) => {
      // An agent may name a stage by its title instead of its id.
      const named = s.id?.replace(/\s+/g, " ").trim() ?? "";
      const text = s.title ?? titles.get(named) ?? (before.has(named) ? named : undefined);
      if (!text || s.remove || (s.state !== "doing" && s.state !== "done")) return [];
      return [{ id: `stage:${r.n}:${i}`, at: r.at, kind: "stage" as const, by: r.by, text, state: s.state }];
    });
  });
}
