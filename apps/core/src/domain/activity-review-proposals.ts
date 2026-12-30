import { createHash } from "node:crypto";
import type { Task } from "@apx/protocol";
import { z } from "zod";
import { redactedJson } from "../log.ts";
import type { ReviewRuntime } from "./activity-review-state.ts";
import { postAgentWords } from "./agent-words.ts";
import { memorySensitive } from "./memories.ts";
import type { Store } from "./store.ts";
import { noticeTaskProposed } from "./task-attention.ts";
import { columnsOf } from "./tasks.ts";

export type ReviewSource = {
  id: string;
  thread: string;
  project?: string;
  hint?: string;
  at: string;
  text: string;
  reply: string;
};
export const ReviewProposal = z
  .object({
    title: z.string().trim().min(8).max(140),
    project: z.string().nullable(),
    goal: z.string().trim().min(12).max(600),
    change: z.string().trim().min(20).max(1600),
    limitations: z.string().trim().min(12).max(600),
    acceptance: z.array(z.string().trim().min(8).max(300)).min(1).max(5),
    evidence: z
      .array(z.object({ message: z.string(), quote: z.string().trim().min(12).max(400) }).strict())
      .min(1)
      .max(4),
  })
  .strict();
type ReviewProposal = z.infer<typeof ReviewProposal>;
export const ReviewAnswer = z.object({ proposals: z.array(ReviewProposal).max(3) }).strict();
const fingerprint = (project: string | null | undefined, title: string) =>
  createHash("sha256")
    .update(JSON.stringify([project ?? null, title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")]))
    .digest("hex");

function valid(store: Store, proposal: ReviewProposal, sources: ReviewSource[]): boolean {
  const text = JSON.stringify(proposal);
  return (
    !memorySensitive(text) &&
    redactedJson(proposal) === text &&
    proposal.evidence.every((e) => {
      const source = sources.find((s) => s.id === e.message);
      return !!source && (source.project ?? null) === proposal.project && source.text.includes(e.quote);
    }) &&
    (!proposal.project || !!store.projects.get(proposal.project))
  );
}
function descriptionOf(store: Store, p: ReviewProposal, sources: ReviewSource[]) {
  const en = store.settings.get("owner_language") === "en";
  const labels = en
    ? ["Proposed change", "Evidence", "Acceptance criteria", "Limitations", "Proposal only. Nothing has been applied."]
    : [
        "Cambio propuesto",
        "Evidencia",
        "Criterios de aceptación",
        "Limitaciones",
        "Solo propuesta. No se aplicó ningún cambio.",
      ];
  return [
    labels[4],
    `## ${labels[0]}\n${p.change}`,
    `## ${labels[1]}\n${p.evidence
      .map((e) => {
        const s = sources.find((s) => s.id === e.message);
        return `- [${en ? "Conversation" : "Conversación"}](apx:chat/${s?.thread}) · ${s?.at}\n  > ${e.quote.replace(/\n/g, "\n  > ")}`;
      })
      .join("\n")}`,
    `## ${labels[2]}\n${p.acceptance.map((c) => `- ${c}`).join("\n")}`,
    `## ${labels[3]}\n${p.limitations}`,
  ].join("\n\n");
}

/**
 * A proposal is said in each chat its evidence came from, by that chat's agent, with the card to accept or drop it:
 * the owner sees it where they asked, not only in the tray (DECISIONS.md#d-315).
 */
function tellInChats(store: Store, task: Task, threads: Set<string>, hint?: string): void {
  const en = store.settings.get("owner_language") === "en";
  const text = en
    ? "From what we talked about here, I proposed a task. Accept it to start it, or drop it."
    : "Por lo que hablamos acá, propuse una tarea. Aceptala para que empiece, o descartala.";
  for (const id of threads) {
    const thread = store.threads.get(id);
    const agent = thread?.agent_ids[0];
    if (!thread || thread.archived || !agent) continue;
    postAgentWords(store, {
      thread_id: id,
      agent_id: agent,
      text,
      parts: [
        { type: "text", text },
        { type: "task", task_id: task.id, title: task.title, ...(hint ? { suggested_project: hint } : {}) },
      ],
      note: `APX: the activity review read this chat and proposed the task ${JSON.stringify(task.title)} (${task.id}) for what was asked here. It starts only when the owner accepts it; you told them with its card.`,
      unread: true,
    });
  }
}

/** Proposals and the consumed window commit together; interrupted calls are never replayed. */
export function commitReviewProposals(deps: {
  store: Store;
  proposals: ReviewProposal[];
  sources: ReviewSource[];
  snapshot: ReviewRuntime;
  boss: string;
  /** The history row of this review, finished with the proposals it left. */
  run: string;
  finish: (state: ReviewRuntime) => void;
}): void {
  const { store, proposals, sources, snapshot, boss } = deps;
  store.tx(() => {
    const seen = new Set(snapshot.seen);
    const used = new Set<string>();
    const made: { task: string; title: string }[] = [];
    for (const p of proposals) {
      const key = fingerprint(p.project, p.title);
      if (
        seen.has(key) ||
        store.tasks.hasOpenTitle(p.title, p.project) ||
        p.evidence.some((e) => used.has(e.message)) ||
        !valid(store, p, sources)
      )
        continue;
      const thread = store.threads.create({
        kind: "task",
        title: p.title,
        agent_ids: [boss],
        project_id: p.project ?? undefined,
      });
      const task = store.tasks.create({
        title: p.title,
        goal: p.goal,
        description: descriptionOf(store, p, sources),
        project_id: p.project ?? undefined,
        thread_id: thread.id,
        proposed: true,
        status: columnsOf(store)[0]?.id ?? "backlog",
        tags: ["Activity review"],
        by: boss,
      });
      noticeTaskProposed(store, task);
      const hints = new Set(p.evidence.map((e) => sources.find((s) => s.id === e.message)?.hint));
      const [hint] = hints;
      tellInChats(
        store,
        task,
        new Set(p.evidence.flatMap((e) => sources.find((s) => s.id === e.message)?.thread ?? [])),
        !task.project_id && hints.size === 1 && hint && store.projects.get(hint) ? hint : undefined,
      );
      made.push({ task: task.id, title: task.title });
      seen.add(key);
      for (const e of p.evidence) used.add(e.message);
    }
    deps.finish({ ...snapshot, seen: [...seen].slice(-200), state: "completed" });
    store.activityReviewRuns.finish(deps.run, "completed", made);
  });
}
