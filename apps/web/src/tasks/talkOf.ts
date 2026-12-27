import type { Message, Task, TaskStage, Thread } from "@apx/protocol";
import { takesWords, wordsDo } from "@apx/protocol/task-talk";
import { newChatId } from "../data/newChat.ts";
import type { MessageKey } from "../i18n/index.ts";

type Chat = Pick<Thread, "id" | "created_at" | "updated_at" | "engine" | "parent_id">;

/**
 * The one chat a task is written in: its worker's, made with the first words when it has none yet; until somebody takes
 * it, the super-agent's about it (DECISIONS.md#d-355). `own`: it is who works it.
 */
export function talkOf(
  task: Pick<Task, "id" | "proposed" | "assignee">,
  known: { work?: Chat | undefined; about?: Chat | undefined; boss?: string | undefined },
): { id: string; own: boolean } | undefined {
  const { work, about, boss } = known;
  if (takesWords(task) && work && !work.engine && !work.parent_id) return { id: work.id, own: true };
  if (takesWords(task) && task.assignee) return { id: newChatId({ agent: task.assignee, task: task.id }), own: true };
  if (about) return { id: about.id, own: false };
  return boss ? { id: newChatId({ agent: boss, task: task.id }), own: false } : undefined;
}

/** What the box says before the owner writes: who reads it, and what else those words do. */
export function talkHint(task: Task, own: boolean): MessageKey {
  if (!own) return task.proposed && task.state === "open" ? "taskPanel.write.proposal" : "taskPanel.write.about";
  const does = wordsDo(task);
  if (does) return `taskPanel.write.${does}`;
  return task.view === "waiting" ? "taskPanel.write.answer" : "taskPanel.write";
}

/**
 * The chats a task has, the one that goes on first: its agents' and, talked in before somebody took it, the
 * super-agent's about it. A chat that hangs from another is reached from that one.
 */
export function taskChats(known: {
  sessions: readonly Thread[];
  primary_session?: Thread | undefined;
  talk?: Thread | undefined;
}): Thread[] {
  const own = known.sessions.filter((c) => !c.parent_id && c.id !== known.primary_session?.id);
  return [
    ...(known.primary_session ? [known.primary_session] : []),
    ...own.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)),
    ...(known.talk && (known.talk.preview || !known.primary_session) ? [known.talk] : []),
  ];
}

const later = (a: { created_at: string }, b: { created_at: string }) => (a.created_at < b.created_at ? 1 : -1);

/** The chat a finished stage was done in: the last one begun before it ended. */
export const chatOfStage = <T extends Chat>(stage: Pick<TaskStage, "done_at">, chats: readonly T[]): T | undefined => {
  const own = chats.filter((c) => !c.engine && !c.parent_id).sort(later);
  return own.find((c) => stage.done_at && c.created_at <= stage.done_at) ?? own.at(-1);
};

/** Where in it: the last thing said before it ended, or the first one at hand when that is further back. */
export const messageOfStage = (
  stage: Pick<TaskStage, "done_at">,
  messages: readonly Pick<Message, "id" | "created_at">[],
): string | undefined => (messages.findLast((m) => stage.done_at && m.created_at <= stage.done_at) ?? messages[0])?.id;
