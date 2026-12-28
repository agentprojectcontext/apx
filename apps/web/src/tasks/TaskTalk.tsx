import "./task-talk.css";
import type { Agent, Task, Thread } from "@apx/protocol";
import { Button, Icons } from "@apx/ui";
import { useEffect } from "react";
import { ChatComposer } from "../chat/composer/ChatComposer.tsx";
import { Transcript } from "../chat/Transcript.tsx";
import { usePageVisible } from "../common/useInView.ts";
import { loadThread, markRead } from "../data/actions.ts";
import { isNewChat, useNewChat } from "../data/newChat.ts";
import { useData } from "../data/state.ts";
import type { TaskDetail } from "../data/task-detail.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { type TalkHint, talkHint, talkOf } from "./talkOf.ts";

const WRITE: Record<TalkHint, MessageKey> = {
  plain: "taskPanel.write",
  answer: "taskPanel.write.answer",
  resume: "taskPanel.write.resume",
  begin: "taskPanel.write.begin",
  rework: "taskPanel.write.rework",
  ask: "taskPanel.write.ask",
  proposal: "taskPanel.write.proposal",
  about: "taskPanel.write.about",
};

export type Talk = { id: string; own: boolean; thread: Thread; agent: Agent };

const aboutOf = (threads: Record<string, Thread>, task: string): Thread | undefined => {
  let last: Thread | undefined;
  for (const th of Object.values(threads))
    if (th.about_task === task && (!last || th.created_at > last.created_at)) last = th;
  return last;
};

/** The chat the task is written in now (talkOf.ts), as the panel has it: not made yet, it is only shown here. */
export function useTaskTalk(task: Task, detail: TaskDetail | undefined): Talk | undefined {
  const boss = useData((s) => Object.values(s.agents).find((a) => a.kind === "secretary")?.id);
  const about = useData((s) => aboutOf(s.threads, task.id));
  const work = detail?.primary_session;
  // Until it is read, whether its agent already has a chat is not known.
  const at = detail || task.proposed || !task.chats ? talkOf(task, { work, about, boss }) : undefined;
  const fresh = useNewChat(at?.id);
  const stored = useData((s) => (at ? s.threads[at.id] : undefined));
  const thread = stored ?? fresh ?? (work?.id === at?.id ? work : undefined);
  const agent = useData((s) => s.agents[thread?.agent_ids[0] ?? ""]);
  return at && thread && agent ? { ...at, thread, agent } : undefined;
}

/**
 * The box of a task, the same over its summary and in its chat, with what was typed kept between them. `onSent`: the
 * chat those words went to.
 */
export function TaskBox({ task, talk, onSent }: { task: Task; talk: Talk; onSent?(chat: string): void }) {
  const t = useT();
  const draft = `task:${task.id}:${talk.own ? "work" : "about"}`;
  return (
    <ChatComposer
      key={draft}
      thread={talk.thread}
      draftId={draft}
      agent={talk.agent}
      placeholder={t(WRITE[talkHint(task, talk.own)], { name: talk.agent.name })}
      {...(onSent ? { onMade: onSent, onSent: () => onSent(talk.id) } : {})}
    />
  );
}

/** A chat of the task read inside it, where the task is a window over another screen. */
export function TaskChatPane({ thread }: { thread: Thread }) {
  const t = useT();
  const fresh = isNewChat(thread.id);
  const load = useData((s) => s.threadLoad[thread.id]);
  const visible = usePageVisible();
  useEffect(() => {
    if (!fresh && load == null) void loadThread(thread.id);
  }, [fresh, load, thread.id]);
  const unread = visible && load === "ready" && thread.unread > 0;
  useEffect(() => {
    if (unread) void markRead(thread.id);
  }, [unread, thread.id]);
  if (load === "error")
    return (
      <div className="tasktalk__error" role="alert">
        <Button size="sm" variant="secondary" onClick={() => void loadThread(thread.id)}>
          {t("common.retry")}
        </Button>
      </div>
    );
  return <Transcript thread={thread} />;
}

/** Under a chat of the task nobody writes in any more: what it is, and the way to the one that goes on. */
export function TaskOldChat({ name, onCurrent }: { name: string | undefined; onCurrent: (() => void) | undefined }) {
  const t = useT();
  return (
    <div className="chat__readonly">
      <Icons.Clock size={14} />
      {t("taskPanel.earlierChat")}
      {onCurrent && (
        <Button size="sm" variant="secondary" onClick={onCurrent}>
          {t("taskPanel.earlierChat.now", { name: name ?? t("chat.theAgent") })}
        </Button>
      )}
    </div>
  );
}
