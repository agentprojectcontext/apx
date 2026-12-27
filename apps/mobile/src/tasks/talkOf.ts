// Synced from apps/web/src/tasks/talkOf.ts by scripts/sync-design-assets.mjs.
import { takesWords, wordsDo } from "../../../../packages/protocol/src/task-talk.ts";
import { newChatId } from "../chat/newChat.ts";

type Chat = {
  id: string;
  updated_at: string;
  created_at?: string | undefined;
  engine?: string | undefined;
  parent_id?: string | undefined;
  preview?: string | undefined;
};
type Stage = { done_at?: string | undefined };

/**
 * The one chat a task is written in: its worker's, made with the first words when it has none yet; until somebody takes
 * it, the super-agent's about it (DECISIONS.md#d-355). `own`: it is who works it.
 */
export function talkOf(
  task: { id: string; proposed?: boolean | undefined; assignee?: string | undefined },
  known: { work?: Chat | undefined; about?: Chat | undefined; boss?: string | undefined },
): { id: string; own: boolean } | undefined {
  const { work, about, boss } = known;
  if (takesWords(task) && work && !work.engine && !work.parent_id) return { id: work.id, own: true };
  if (takesWords(task) && task.assignee) return { id: newChatId({ agent: task.assignee, task: task.id }), own: true };
  if (about) return { id: about.id, own: false };
  return boss ? { id: newChatId({ agent: boss, task: task.id }), own: false } : undefined;
}

export type TalkHint = "plain" | "answer" | "resume" | "begin" | "rework" | "ask" | "proposal" | "about";

/** What the box says before the owner writes: who reads it, and what else those words do. */
export function talkHint(task: Parameters<typeof wordsDo>[0], own: boolean): TalkHint {
  if (!own) return task.proposed && task.state === "open" ? "proposal" : "about";
  return wordsDo(task) ?? (task.view === "waiting" ? "answer" : "plain");
}

/**
 * The chats a task has, the one that goes on first: its agents' and, talked in before somebody took it, the
 * super-agent's about it. A chat that hangs from another is reached from that one.
 */
export function taskChats<T extends Chat>(known: {
  sessions: readonly T[];
  primary_session?: T | undefined;
  talk?: T | undefined;
}): T[] {
  const own = known.sessions.filter((c) => !c.parent_id && c.id !== known.primary_session?.id);
  return [
    ...(known.primary_session ? [known.primary_session] : []),
    ...own.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)),
    ...(known.talk && (known.talk.preview || !known.primary_session) ? [known.talk] : []),
  ];
}

const later = (a: Chat, b: Chat) => ((a.created_at ?? "") < (b.created_at ?? "") ? 1 : -1);

/** The chat a finished stage was done in: the last one begun before it ended. */
export const chatOfStage = <T extends Chat>(stage: Stage, chats: readonly T[]): T | undefined => {
  const own = chats.filter((c) => !c.engine && !c.parent_id).sort(later);
  return own.find((c) => stage.done_at && (c.created_at ?? "") <= stage.done_at) ?? own.at(-1);
};

/** Where in it: the last thing said before it ended, or the first one at hand when that is further back. */
export const messageOfStage = (
  stage: Stage,
  messages: readonly { id: string; created_at: string }[],
): string | undefined => (messages.findLast((m) => stage.done_at && m.created_at <= stage.done_at) ?? messages[0])?.id;
