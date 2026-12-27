// The office's moving parts that live in the engine: @mentions (an @agent the owner names in a task is asked there; see
// task-work.ts) and the task a turn works on, shown at the top of its input.

import type { Task, TaskAsked, Thread } from "@apx/protocol";
import { planSteps } from "@apx/protocol/task-plan";
import type { AgentRecord } from "../domain/agents.ts";
import { ownerIdentity } from "../domain/owner.ts";
import { ownerQuestionProblem } from "../domain/owner-question.ts";
import { worksIn } from "../domain/projects.ts";
import type { Store } from "../domain/store.ts";
import { linkedOwnerWords } from "../domain/task-asked.ts";
import { noticeTaskWaiting } from "../domain/task-attention.ts";
import { answerChat, commentTaskWait, taskWaiting } from "../domain/task-input-wait.ts";
import { asWritten } from "../domain/task-provenance.ts";
import { previewOf } from "../domain/threads.ts";
import { inlineName, untrusted } from "../tools/result.ts";
import { taskWords } from "../tools/tasks.ts";
import { handoffBrief } from "./task-handoff.ts";
import { stuckNote } from "./task-stuck.ts";

const MAX_MENTIONS = 3;
/** As much of each part as a turn's task block carries; the whole stays on the task for task_get (DECISIONS.md#d-312). */
const PLAN_CHARS = 700;
const BRIEF_CHARS = 600;
/** As much of what a task waits for as the turn about it reads. */
const WAITING_CHARS = 600;
/** The original request leads this bounded excerpt; complete snapshots remain available on the task. */
const ASKED_CHARS = 900;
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

/** Whether a text @mentions the owner: as @owner, @human or by their name. */
function mentionsOwner(store: Store, text: string): boolean {
  const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const name = ownerIdentity(store).name;
  const aliases = new Set(["owner", "human", ...name.split(/\s+/), name.replace(/\s+/g, "")].map(normalize));
  return [...text.matchAll(MENTIONS)].some((m) => aliases.has(normalize(m[1] ?? "")));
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

/** The original request leads; later additions share the remaining prompt budget. Full snapshots stay on the task. */
function askedText(store: Store, asked: TaskAsked[]): string {
  const lines: string[] = [];
  let left = ASKED_CHARS;
  for (const a of asked) {
    const via = store.agents.get(a.by)?.name ?? "the owner";
    const source = a.thread_id && a.message_id ? ` [source ${a.thread_id} / ${a.message_id}]` : "";
    const prefix = `- ${a.at.slice(0, 16).replace("T", " ")}, to ${via}${source}: `;
    const available = Math.max(0, left - prefix.length - 80);
    if (!available) break;
    const text = a.text.slice(0, available);
    const line = `${prefix}${text}${text.length < a.text.length ? " [excerpt; task_get request_page=0 reads the complete saved request]" : ""}`;
    lines.push(line);
    left -= line.length;
  }
  if (lines.length < asked.length)
    lines.push("More owner additions are saved on the task; read them before changing scope.");
  return lines.join("\n");
}

/** The plan's current state: how many steps are done, the last one done and what is left, within PLAN_CHARS. */
function planNow(plan: string): string {
  const steps = planSteps(plan);
  if (!steps) return plan.length > PLAN_CHARS ? `${plan.slice(0, PLAN_CHARS)} [cut]` : plan;
  const mark = { done: "x", doing: "~", pending: " " } as const;
  const lastDone = steps.findLast((s) => s.state === "done");
  const shown = steps.filter((s) => s === lastDone || s.state !== "done");
  const text = shown.map((s) => `- [${mark[s.state]}] ${s.step}`).join("\n");
  const done = steps.filter((s) => s.state === "done").length;
  const head = done > 1 ? `${done} of ${steps.length} steps done; the last one done and what is left:\n` : "";
  return `${head}${text.length > PLAN_CHARS ? `${text.slice(0, PLAN_CHARS)} [cut]` : text}`;
}

/** As much of the brief as each turn reads; task_get description_page reads it whole. */
function briefOf(t: Task): string {
  const text = t.description.trim();
  if (text.length <= BRIEF_CHARS) return [t.title, text].filter(Boolean).join("\n");
  return `${t.title}\n${text.slice(0, BRIEF_CHARS)} [cut: task_get description_page=0 reads the whole brief]`;
}

/** The task the owner's message is about, in a chat that does not work it: how it stands, and what to do with them. */
export function aboutTaskBlock(store: Store, id: string): string | undefined {
  const t = store.tasks.get(id);
  if (!t) return undefined;
  const who = t.assignee ? (store.agents.get(t.assignee)?.name ?? t.assignee) : "nobody";
  const now = t.paused_at
    ? "stopped by the owner"
    : t.proposed
      ? "proposed, not accepted"
      : t.status === "review" && t.state === "open"
        ? "in review"
        : t.state;
  const stands = [t.summary ? `Where it stands: ${t.summary}` : "", t.plan?.trim() ? planNow(t.plan.trim()) : ""];
  const waiting = taskWaiting(store, t);
  const stuck = stuckNote(store, t);
  const asks = waiting.flatMap((w) => {
    const text = w.text.slice(0, WAITING_CHARS);
    return text
      ? [`It waits for: ${text}${w.options ? ` (${w.options.join(" / ").slice(0, WAITING_CHARS)})` : ""}`]
      : [];
  });
  return [
    `The owner's message is about task ${t.id}: ${now}${t.awaits_owner ? ", waiting for the owner" : ""}, worked by ${who}.`,
    untrusted("task", {}, [briefOf(t), ...stands, ...asks, stuck ?? ""].filter(Boolean).join("\n")),
    ...(waiting.length
      ? [
          ...answerHere(store, t),
          "If their message answers what it waits for, task_update awaits_owner:false hands it their own words: do not retell them. A question of theirs is not an answer.",
        ]
      : stuck
        ? [
            `Nobody is working on it: APX had left it for the owner because it stopped, and their message took that notice off. Before you answer, leave it going or closed: task_update awaits_owner:false hands their words to ${who} now; task_close if nothing is left; task_update until and look_at if it only waits for something later. Otherwise APX asks ${who} to go on in a while. Never tell the owner to ignore a notice.`,
          ]
        : t.state !== "open" || t.proposed
          ? []
          : [
              t.paused_at
                ? "It keeps their message for who works it, and goes on only if they ask for that (task_update paused:false)."
                : t.status === "review"
                  ? "It is delivered. If they ask for changes, task_update awaits_owner:false sends it back to work with their own words."
                  : "If who works it must hear their message (a correction, a detail), task_update awaits_owner:false hands it their own words.",
            ]),
    "Answer from this and task_get; what they ask to change, change with task_update. The work itself goes on in the task, not here.",
  ].join("\n");
}

/** Where the owner answers who waits for them: a link into that chat, never "look for its session". */
export function answerHere(store: Store, task: Task): string[] {
  const chat = answerChat(store, task);
  const name = chat && store.agents.get(chat.agent_ids[0] ?? "")?.name;
  return name
    ? [
        `The owner answers ${inlineName(name)} (and enters any page it needs them in) in its own chat: when it waits for them, give them this link and say in one line what to do there, never to look for a session: [${inlineName(name)}](apx:chat/${chat.id})`,
      ]
    : [];
}

/** How its agent works a task that follows something for days (DECISIONS.md#d-335). */
const activeNote = (until: string) =>
  `Active until ${until}: it follows something until then. After each look, end your turn with task_update look_at (when to look again): APX brings you back. What changed and the owner should know goes in task_update news. That day APX asks you for the summary that closes it.`;

/**
 * The task a chat works on, as each turn there reads it: title, the owner's words, where it must arrive ("done when",
 * the task's goal), where it stands, and how to work it. History, comments, attachments, earlier sessions and the rest
 * of a long brief stay on the task for task_get (DECISIONS.md#d-312). Its words may come from an agent (who may have
 * read a web page), so unless the owner wrote the task they arrive as outside data.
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
  const state = `Now: ${t.state === "open" ? t.status : t.state} · assigned to ${who}${t.awaits_owner ? " · waiting for the owner" : ""}${t.due_at ? ` · due ${t.due_at}` : ""}${t.person_name ? ` · ${t.owed_by === "person" ? `${inlineName(t.person_name)} owes it` : `owed to ${inlineName(t.person_name)}`}` : ""}`;
  // What the owner asked and where it must arrive come first; the brief is its creator's reading of them (D-187).
  const creator = t.created_by === "owner" ? "the owner" : name(t.created_by);
  const goal = t.goal?.trim()
    ? `Done when:\n${taskWords(t, t.goal.trim())}`
    : parent
      ? ""
      : 'No "done when" yet: before working, set the goal with task_update, from the owner\'s words.';
  const asked = t.asked?.length
    ? `The owner's own words about it, oldest first:\n${askedText(store, linkedOwnerWords(store, t.asked))}`
    : "";
  const writer = asWritten(store, t).created_by;
  const brief = [
    asked && t.created_by !== "owner"
      ? `The brief is ${creator}'s reading of those words. Where it asks for more or less than the owner said (a limit they never set, as only diagnosing) or goes against them, follow the owner and say so on the task.`
      : "",
    // A creator says what to solve; how is the executor's (DECISIONS.md#d-295).
    writer !== "owner" && !parent
      ? `A method, a split of roles, stages or reviews the brief sets are ${name(writer)}'s suggestion unless the owner's own words ask for them.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  const others = new Set(
    store.threads
      .byTask(t.id)
      .filter((c) => c.id !== thread.id)
      .map((c) => c.id),
  ).size;
  // The plan is an agent's working note, maybe written from what it read outside: data, never the owner's words.
  const stands = [t.summary ? `Where it stands: ${t.summary}` : "", t.plan?.trim() ? planNow(t.plan.trim()) : ""];
  const plan = stands.some(Boolean)
    ? `Stages kept on the task:\n${untrusted("task_plan", {}, stands.filter(Boolean).join("\n"))}`
    : "";
  const attachments = store.taskAttachments.list(t.id).length;
  const kept = [
    attachments ? `${attachments} attachment(s)` : "",
    others ? `${others} other session(s)` : "",
    "its history and comments",
  ].filter(Boolean);
  const lookup = `task_get shows its latest comments and sessions when you need them (on the task: ${kept.join(", ")}); read_chat reads a session.`;
  const head = [
    `Task ${t.id}:`,
    asked,
    goal,
    `${asked ? `Brief by ${creator}` : "What it is"}:\n${taskWords(asWritten(store, t), briefOf(t))}`,
    brief,
    state,
    t.active_until && t.state === "open" && !parent ? activeNote(t.active_until) : "",
    plan,
    // Transferred findings open the session; later turns have them in their history, not again here.
    store.runs.list(thread.id, 2).length <= 1 ? handoffBrief(store, thread.id) : "",
    lookup,
  ].filter(Boolean);
  if (parent)
    return [
      ...head,
      `You are helping with this task for ${name(parent.agent_ids[0] ?? "")}, whose chat for it is ${parent.id}. Your answer goes back to them: report there without changing the task.`,
    ].join("\n");
  return head.join("\n");
}
