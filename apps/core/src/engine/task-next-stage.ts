// Each stage of a task is worked in a short chat of its own (DECISIONS.md#d-334): when one ends, the next starts in a
// clean chat with the owner's words, the goal, the stages and what the earlier ones left, not with their whole history.
import type { Task, TaskStage, Thread } from "@apx/protocol";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { designateTaskSession, primaryTaskSession } from "../domain/task-session.ts";
import { redactSecrets } from "../redact-secrets.ts";
import { cap, inlineName, untrusted } from "../tools/result.ts";
import { takenUpAt } from "./home-news.ts";

/** What a stage's chat may still do once its stage is marked, without being at work on the next one. */
const WRAPS_UP = ["plan", "task_update", "task_get", "remember"];
/** How much of the earlier stages' notes, and of the last chat's final words, the next one starts with. */
const NOTES_CHARS = 1_400;
const LAST_WORDS_CHARS = 1_200;
const ANSWERS_CHARS = 1_000;
/** Stages a task opens in a row with no word from the owner: past this it is theirs to say whether it goes on. */
export const MAX_STAGE_CHATS = 20;

/** A chat the task has left behind: the work goes on in the one that came after. */
export const leftBehind = (store: Store, task: Task, thread: Thread): boolean =>
  Boolean(store.threads.context(thread.id).by_stage) && primaryTaskSession(store, task)?.id !== thread.id;

/** Where what comes back to a chat goes: there, or to the chat its task went on in. */
export function chatAtWork(store: Store, thread: Thread): string {
  const task = thread.task_id ? store.tasks.get(thread.task_id) : undefined;
  return (task && leftBehind(store, task, thread) && primaryTaskSession(store, task)?.id) || thread.id;
}

/** Whether the task opened as many stages in a row as it may since the owner last spoke in it or took it up again. */
export function tooManyStages(store: Store, task: Task): boolean {
  const chats = store.threads.byTask(task.id);
  const spoke = chats.flatMap((t) =>
    store.runs.list(t.id, 20).flatMap((r) => (r.trigger === "user" ? r.started_at : [])),
  );
  const staged = (id: string) => store.threads.context(id).stage_from && !store.threads.context(id).look;
  const since = [takenUpAt(store, task.id), ...spoke].sort().at(-1) ?? "";
  return chats.filter((t) => staged(t.id) && t.created_at > since).length >= MAX_STAGE_CHATS;
}

/** Whether a task's work has to go on in this chat: something comes back to it, or only it reaches what it uses. */
export const staysPut = (store: Store, chat: string): boolean =>
  // It asked to come back to this chat later, or an open question's answer will.
  store.continuations.list(chat, true).length > 0 ||
  store.inputs.pending(chat).length > 0 ||
  // The shared computer is bound to the chat that uses it: another one would work on this machine instead.
  store.settings.read("computer_chats").includes(chat);

/** The stage to open a new chat for: this one finished a stage, went on with nothing after it, and one is left. */
export function nextStage(store: Store, task: Task, thread: Thread): TaskStage | undefined {
  const ctx = store.threads.context(thread.id);
  const ended = store.threads.context(task.thread_id).progress_at;
  // Work that began in one long chat ends as it began.
  if (!ctx.by_stage || ctx.hat !== task.hat || !ended || ended <= thread.created_at) return undefined;
  if (store.runs.workedSince(thread.id, ended, WRAPS_UP) || staysPut(store, thread.id)) return undefined;
  const stages = store.taskStages.list(task.id);
  if (!stages.some((s) => s.state === "done")) return undefined;
  return stages.find((s) => s.state === "doing") ?? stages.find((s) => s.state === "pending");
}

const short = (title: string) => (title.length > 120 ? `${title.slice(0, 119)}…` : title);

/**
 * Opens the chat for `stage` (or, with only a title, for another look of an active task) where the last one worked:
 * same agent, folder, model and what the owner let it do.
 */
export function openStage(
  store: Store,
  task: Task,
  from: Thread,
  run: RunRecord,
  stage: Pick<TaskStage, "title"> & Partial<TaskStage>,
): Thread {
  const { hat, model_choice, kept_mode, asked_from } = store.threads.context(from.id);
  const thread = store.threads.create({
    kind: "loose",
    title: short(stage.title),
    agent_ids: from.agent_ids,
    project_id: from.project_id,
    task_id: task.id,
    ...(from.cwd ? { cwd: from.cwd } : {}),
    ...(from.write ? { write: from.write } : {}),
  });
  store.threads.mergeContext(thread.id, {
    by_stage: true,
    stage: true,
    ...(stage.id ? {} : { look: true }),
    titled: true,
    stage_from: { thread: from.id, run: run.id },
    // Its turns count against the same limits as the chat before it.
    asked_from: asked_from ?? from.id,
    ...(hat ? { hat } : {}),
    ...(model_choice ? { model_choice } : {}),
    ...(kept_mode ? { kept_mode } : {}),
  });
  store.approvals.carrySession(from.id, thread.id);
  // The chat it leaves is named after what was done in it: a list of them reads as the task's steps.
  const did = store.taskStages.list(task.id).filter((s) => s.state === "done" && (s.done_at ?? "") > from.created_at);
  // The task goes on by itself: what this one said at its end is no news for the owner, nor an unread chat.
  store.threads.patch(from.id, {
    unread: 0,
    ...(did.length ? { title: short(did.map((s) => s.title).join(" · ")) } : {}),
  });
  if (did.length) store.threads.mergeContext(from.id, { stage: true });
  store.notifications.resolve("run", from.id);
  if (stage.id && stage.state === "pending")
    store.taskStages.change(task.id, [{ id: stage.id, state: "doing" }], {}, { by: run.agent_id });
  designateTaskSession(store, task, thread.id);
  return thread;
}

/** What the owner answered to the agent's questions anywhere on the task, the latest first to fit, in order. */
function answersOf(store: Store, taskId: string): string[] {
  const lines: string[] = [];
  let left = ANSWERS_CHARS;
  const answered = store.threads
    .byTask(taskId)
    .flatMap((t) => store.inputs.answered(t.id))
    .sort((a, b) => (b.answered_at ?? "").localeCompare(a.answered_at ?? ""));
  for (const r of answered) {
    const line = `- "${inlineName(r.prompt, 160)}": ${cap(redactSecrets(r.answer ?? ""), 400)}`;
    if (line.length > left) break;
    lines.unshift(line);
    left -= line.length;
  }
  return lines;
}

/**
 * For the first turn of a stage's chat: the owner's answers so far, the notes of the stages done and the last words of
 * the chat before it.
 */
export function stageBrief(store: Store, thread: Pick<Thread, "id" | "task_id">): string | undefined {
  const from = store.threads.context(thread.id).stage_from;
  if (!from || !thread.task_id || store.runs.list(thread.id, 20).some((r) => r.state === "completed")) return undefined;
  const notes: string[] = [];
  let left = NOTES_CHARS;
  for (const s of store.taskStages.list(thread.task_id).reverse()) {
    if (s.state !== "done" || !s.note) continue;
    const line = `- ${s.title}: ${s.note}`;
    if (line.length > left) break;
    notes.unshift(line);
    left -= line.length;
  }
  const message = store.messages.get(store.runs.get(from.run)?.message_id ?? "");
  const words = (message?.parts ?? [])
    .flatMap((p) => (p.type === "text" && p.text.trim() ? [p.text.trim()] : []))
    .join("\n");
  const body = [
    notes.length ? `Notes of the stages done:\n${notes.join("\n")}` : "",
    words ? `The last chat ended with:\n${cap(words, LAST_WORDS_CHARS)}` : "",
  ].filter(Boolean);
  const answers = answersOf(store, thread.task_id);
  // Agents' notes, maybe written from what they read outside: data, as the stages in the task's block are.
  return [
    ...(answers.length ? ["The owner answered your questions on this task:", ...answers] : []),
    `What the earlier stages left (read_chat ${from.thread} reads the last one whole, only if this is not enough):`,
    untrusted("task_notes", {}, redactSecrets(body.join("\n"))),
  ].join("\n");
}
