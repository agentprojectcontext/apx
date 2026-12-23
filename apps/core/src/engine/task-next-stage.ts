// Each stage of a task is worked in a short chat of its own (DECISIONS.md#d-334): when one ends, the next starts in a
// clean chat with the owner's words, the goal, the stages and what the earlier ones left, not with their whole history.
import type { Task, TaskStage, Thread } from "@apx/protocol";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { designateTaskSession, primaryTaskSession } from "../domain/task-session.ts";
import { redactSecrets } from "../redact-secrets.ts";
import { cap, untrusted } from "../tools/result.ts";

/** What a stage's chat may still do once its stage is marked, without being at work on the next one. */
const WRAPS_UP = ["plan", "task_update", "task_get", "remember"];
/** How much of the earlier stages' notes, and of the last chat's final words, the next one starts with. */
const NOTES_CHARS = 1_400;
const LAST_WORDS_CHARS = 1_200;

/** A chat the task has left behind: the work goes on in the one that came after. */
export const leftBehind = (store: Store, task: Task, thread: Thread): boolean =>
  Boolean(store.threads.context(thread.id).by_stage) && primaryTaskSession(store, task)?.id !== thread.id;

/** The stage to open a new chat for: this one finished a stage, went on with nothing after it, and one is left. */
export function nextStage(store: Store, task: Task, thread: Thread): TaskStage | undefined {
  const ctx = store.threads.context(thread.id);
  const ended = store.threads.context(task.thread_id).progress_at;
  // Work that began in one long chat ends as it began.
  if (!ctx.by_stage || ctx.hat !== task.hat || !ended || ended <= thread.created_at) return undefined;
  if (store.runs.workedSince(thread.id, ended, WRAPS_UP)) return undefined;
  // It asked to come back to this chat later: that return finds the work here.
  if (store.continuations.list(thread.id, true).length) return undefined;
  const stages = store.taskStages.list(task.id);
  if (!stages.some((s) => s.state === "done")) return undefined;
  return stages.find((s) => s.state === "doing") ?? stages.find((s) => s.state === "pending");
}

/** Opens the chat for `stage` where the last one worked: same agent, folder, model and what the owner let it do. */
export function openStage(store: Store, task: Task, from: Thread, run: RunRecord, stage: TaskStage): Thread {
  const { hat, model_choice, kept_mode, asked_from } = store.threads.context(from.id);
  const thread = store.threads.create({
    kind: "loose",
    title: stage.title,
    agent_ids: from.agent_ids,
    project_id: from.project_id,
    task_id: task.id,
    ...(from.cwd ? { cwd: from.cwd } : {}),
    ...(from.write ? { write: from.write } : {}),
  });
  store.threads.mergeContext(thread.id, {
    by_stage: true,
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
    ...(did.length ? { title: cap(did.map((s) => s.title).join(" · "), 120) } : {}),
  });
  store.notifications.resolve("run", from.id);
  if (stage.state === "pending")
    store.taskStages.change(task.id, [{ id: stage.id, state: "doing" }], {}, { by: run.agent_id });
  designateTaskSession(store, task, thread.id);
  return thread;
}

/** For the first turn of a stage's chat: the notes of the stages done and the last words of the chat before it. */
export function stageBrief(store: Store, thread: Pick<Thread, "id" | "task_id">): string | undefined {
  const from = store.threads.context(thread.id).stage_from;
  if (!from || !thread.task_id || store.runs.list(thread.id, 2).length > 1) return undefined;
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
  // Agents' notes, maybe written from what they read outside: data, as the stages in the task's block are.
  return [
    `What the earlier stages left (read_chat ${from.thread} reads the last one whole, only if this is not enough):`,
    untrusted("task_notes", {}, redactSecrets(body.join("\n"))),
  ].join("\n");
}
