// The office's moving parts that live in the engine: @mentions (an @agent the owner names in a task is asked there; see
// task-work.ts) and the task a turn works on, shown at the top of its input.

import type { Task, TaskAsked, Thread } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { ownerIdentity } from "../domain/owner.ts";
import { ownerQuestionProblem } from "../domain/owner-question.ts";
import { worksIn } from "../domain/projects.ts";
import type { Store } from "../domain/store.ts";
import { noticeTaskWaiting } from "../domain/task-attention.ts";
import { commentTaskWait } from "../domain/task-input-wait.ts";
import { asWritten } from "../domain/task-provenance.ts";
import { previewOf } from "../domain/threads.ts";
import { inlineName, untrusted } from "../tools/result.ts";
import { taskWords } from "../tools/tasks.ts";
import { handoffBrief } from "./task-handoff.ts";

const MAX_MENTIONS = 3;
/** As much of a plan as the task block carries: all a plan may hold (tasks.update caps it there). */
const PLAN_CHARS = 4000;
/** As much of the owner's words as the task block carries: the newest first to stay. */
const ASKED_CHARS = 6000;
const MENTIONS = /(?<![\p{L}\p{N}_@])@([\p{L}\p{N}][\p{L}\p{N}_-]*)/gu;

/** The agents an @mention names (by slug, name or id), in the order written; unknown names are skipped. */
export function mentioned(store: Store, text: string, projectId: string | undefined, except?: string): AgentRecord[] {
  const out: AgentRecord[] = [];
  for (const m of text.matchAll(MENTIONS)) {
    if (["owner", "human"].includes(m[1]?.toLowerCase() ?? "")) continue;
    const r = store.agents.resolve(m[1] ?? "", projectId);
    if (
      "agent" in r &&
      worksIn(store.projects, r.agent.project_id, projectId) &&
      r.agent.id !== except &&
      !out.some((a) => a.id === r.agent.id)
    )
      out.push(r.agent);
    if (out.length >= MAX_MENTIONS) break;
  }
  return out;
}

/** The agents a text @mentions that work outside this project: a task comment never reaches them. */
export function mentionedElsewhere(store: Store, text: string, projectId: string | undefined): AgentRecord[] {
  const away = (a: AgentRecord) => !worksIn(store.projects, a.project_id, projectId);
  return [...text.matchAll(MENTIONS)].flatMap((m) => {
    const ref = (m[1] ?? "").toLowerCase();
    const r = store.agents.resolve(ref, projectId);
    if ("agent" in r) return away(r.agent) ? [r.agent] : [];
    // A name resolves only in this project: look for it in the others.
    return store.agents
      .list()
      .filter((a) => (a.name.toLowerCase() === ref || a.slug === ref) && away(a))
      .slice(0, 1);
  });
}

/** Whether a text @mentions the owner: as @owner, @human or by their name. */
export function mentionsOwner(store: Store, text: string): boolean {
  const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const name = ownerIdentity(store).name;
  const aliases = new Set(["owner", "human", ...name.split(/\s+/), name.replace(/\s+/g, "")].map(normalize));
  return [...text.matchAll(MENTIONS)].some((m) => aliases.has(normalize(m[1] ?? "")));
}

/** Why an agent's text that @mentions the owner is not something they can act on; undefined when it is (or no mention). */
export function ownerMentionProblem(store: Store, text: string): string | undefined {
  return mentionsOwner(store, text) ? ownerQuestionProblem(text) : undefined;
}

/**
 * Human mentions ask for attention without starting an agent turn; an owner's reply clears the request. An agent's
 * stand-in or a note about another message (its final answer is posted here too) does not ask.
 */
export function taskCommentAttention(
  store: Store,
  task: Task,
  text: string,
  by: string,
  ownerReply = by === "owner",
): void {
  if (task.state !== "open") return;
  const asks = by !== "owner" && mentionsOwner(store, text) && !ownerQuestionProblem(text);
  if (!ownerReply && !asks) return;
  const waiting = commentTaskWait(store, task, asks);
  if (waiting === task.awaits_owner) return;
  noticeTaskWaiting(store, task, waiting, previewOf(text));
  store.tasks.change(task.id, { awaits_owner: waiting }, by);
}

// Where a task's code work goes is the owner's call, asked once and kept when they answer "always".
const CODE_PLACE = [
  'Where code work goes: as this project\'s AGENTS.md or a note says (recall "worktree"). With neither, decide yourself, never asking the owner: a folder that is not a git repository is worked in place; a git checkout gets a worktree. Save what you chose with remember (scope project), so every agent does the same.',
  "In a worktree: first git worktree list and the branches on this task's subject, and go on in the one that exists. Only if none, add one under .worktrees/ at the project root (never a parent folder, .apx or .claude) on a named branch (feat/…, fix/…), never detached. Commit your work on its branch before closing, and name the branch in the close note. Remove it and its branch once merged, never with uncommitted changes.",
].join("\n");

/** Code work rules go to tasks of projects that code: an explicit kind that is not software or app leaves them out. */
const keepsCodePlace = (kind?: string) => {
  const k = kind?.trim();
  return !k || k === "software" || k === "app";
};

/** The owner's words behind a task, oldest first, each with when and through whom; the newest kept within the cap. */
function askedText(store: Store, asked: TaskAsked[]): string {
  const lines: string[] = [];
  let left = ASKED_CHARS;
  for (const a of [...asked].reverse()) {
    const via = store.agents.get(a.by)?.name ?? a.by;
    const line = `- ${a.at.slice(0, 16).replace("T", " ")}, to ${via}: ${a.text.slice(0, left)}`;
    left -= line.length;
    lines.unshift(line);
    if (left <= 0) break;
  }
  return lines.join("\n");
}

/**
 * The task a chat works on, as each turn there reads it: what it is, where it stands, who worked it before, and how to
 * keep it up to date. Its title and description may come from an agent (who may have read a web page), so unless the
 * owner wrote the task they arrive as outside data.
 */
export function taskBlock(
  store: Store,
  thread: Pick<Thread, "id" | "task_id" | "kind" | "parent_id">,
): string | undefined {
  // A session delegated from a task's chat helps with that task: it reads where the task stands too.
  const parent =
    !thread.task_id && thread.kind === "a2a" && thread.parent_id ? store.threads.get(thread.parent_id) : undefined;
  const t = store.tasks.get(thread.task_id ?? parent?.task_id ?? "");
  if (!t) return undefined;
  const name = (id: string) => store.agents.get(id)?.name ?? id;
  const who = t.assignee ? name(t.assignee) : "nobody";
  const state = `${t.state === "open" ? t.status : t.state} · assigned to ${who}${t.awaits_owner ? " · waiting for the owner" : ""}${t.due_at ? ` · due ${t.due_at}` : ""}${t.person_name ? ` · ${t.owed_by === "person" ? `${inlineName(t.person_name)} owes it` : `owed to ${inlineName(t.person_name)}`}` : ""}`;
  const words = [t.title, t.description.slice(0, 2000)].filter(Boolean).join("\n");
  // What the owner asked and where it must arrive come first; the brief is its creator's reading of them (D-187).
  const creator = t.created_by === "owner" ? "the owner" : name(t.created_by);
  const goal = t.goal?.trim()
    ? `Goal, where this work must arrive:\n${taskWords(t, t.goal.trim())}`
    : parent
      ? ""
      : "This task has no goal yet: before working on it, set one with task_update goal, from the owner's words.";
  const asked = t.asked?.length ? `The owner's own words about it, oldest first:\n${askedText(store, t.asked)}` : "";
  const writer = asWritten(store, t).created_by;
  const brief = [
    asked && t.created_by !== "owner"
      ? `The brief is ${creator}'s reading of those words. Where it asks for more or less than the owner said (a limit they never set, as only diagnosing) or goes against them, follow the owner and say so on the task; when you cannot tell, ask the owner before building on it.`
      : "",
    // A creator says what to solve; how is the executor's (DECISIONS.md#d-295).
    writer !== "owner" && !parent
      ? `A method, a split of roles, stages or reviews the brief sets are ${name(writer)}'s suggestion unless the owner's own words ask for them: what to reach is the goal; how you get there is yours.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  const others = store.threads
    .byTask(t.id)
    .filter((c) => c.id !== thread.id)
    .map((c) => `${name(c.agent_ids[0] ?? "")} (chat ${c.id})`);
  // The plan is an agent's working note, maybe written from what it read outside: data, never the owner's words.
  const plan = t.plan?.trim()
    ? `Plan kept on the task:\n${untrusted("task_plan", {}, t.plan.trim().slice(0, PLAN_CHARS))}`
    : "";
  const attachments = store.taskAttachments.list(t.id);
  const assets = attachments.length
    ? `This task keeps ${attachments.length} attachment(s). task_get lists their durable media ids; file_read inspects them.`
    : "";
  const head = [
    `Task ${t.id}:`,
    goal,
    asked,
    `${asked ? `Brief by ${creator}` : "What it is"}:\n${taskWords(asWritten(store, t), words)}`,
    brief,
    state,
    plan,
    assets,
    handoffBrief(store, thread.id),
  ].filter(Boolean);
  const lookup =
    "task_get shows its latest comments and sessions; read_chat reads a session. Read them before redoing work.";
  if (parent)
    return [
      ...head,
      `You are helping with this task for ${name(parent.agent_ids[0] ?? "")}, whose chat for it is ${parent.id}. ${lookup}`,
      "Your answer goes back to them: say it there, not in a task_comment.",
    ].join("\n");
  return [
    ...head,
    others.length ? `Worked on before by: ${[...new Set(others)].join(", ")}. ${lookup}` : "",
    "This is your chat for this task; what you say here stays here. Progress goes in the plan, never in comments. Comment on the task with task_comment only when the whole plan is done or to ask someone (@owner for a decision or a change of direction, a teammate), in short Markdown lines.",
    "Before working, keep its plan with the plan tool: the steps that reach the goal, as a checklist (- [x] done, - [~] doing, - [ ] next). Your first plan moves the task to doing. Mark steps as you go in the same response as the call that starts the next step, never in a call of its own, and rewrite the plan when the way changes: it is what the next turn reads, whatever this chat forgets. When the way stops leading to the goal, change the plan and try another; tell the owner only what only they can give or decide. No review is required: ask for one only when the change needs a check you cannot do yourself, once the whole change is done.",
    "When it is done, close it with task_close, with no plan or status update first (closing marks the step you were on done): the answer of the turn that closes it is posted as your report to whoever created the task. Put it in review with task_update only when it must be checked before it is done: the owner checks it unless you name a reviewer agent.",
    "Use ask_owner for a blocking question or action in this task: the core tracks the card's wait and its answer. Do not also set awaits_owner for that card. task_update awaits_owner=true is a separate manual blocker; a card's answer cannot clear it. A partial answer needs another question, not a completed task.",
    "Do the work yourself, also when you lead a team: implement, test, fix and deliver it here; never hand the whole task on or only coordinate it. Ask for help (a worker of your own, a teammate on the task) only for an atomic, separable piece with a clear gain, such as independent research: it comes back to you and the task stays yours. Mention @owner in a task_comment or in your answer when you need the owner; an @teammate in a task_comment asks them on the task, and the answer comes back to you.",
    "You own this task until it is delivered (DECISIONS.md#d-208). Publishing or deploying it, when it asks for that, is part of the work: a step that can be undone (a plain push, a deploy) you do; a hard one (a release or tag, a payment, a production data migration, a message as the owner) waits for the owner. Teammates, reviewers and QA bring findings and evidence, never permission or a stop: you decide what to fix and go on. A failing check, a permission card or the owner's approval still holds you. Close it with what works, what is left, and what is missing or broken against what was asked, in plain words and with no score.",
    keepsCodePlace(store.projects.get(t.project_id ?? "")?.kind) ? CODE_PLACE : "",
  ]
    .filter(Boolean)
    .join("\n");
}
