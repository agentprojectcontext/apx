import "./task-talk.css";
import type { Task, Thread } from "@apx/protocol";
import { Button, Icons, Skeleton } from "@apx/ui";
import { useEffect, useRef, useState } from "react";
import { ChatComposer } from "../chat/composer/ChatComposer.tsx";
import { Transcript } from "../chat/Transcript.tsx";
import { usePageVisible } from "../common/useInView.ts";
import { loadThread, markRead } from "../data/actions.ts";
import { createStore, useSlice } from "../data/createStore.ts";
import { isWorking } from "../data/identity.ts";
import { newChatId, useNewChat } from "../data/newChat.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";

/** A task whose box was asked for ("Answer Roby"), until it takes the focus. */
const asked = createStore<{ task?: string | undefined }>({});
export const talkAbout = (task: string): void => asked.set({ task });

const chatOf = (threads: Record<string, Thread>, task: string): Thread | undefined => {
  let last: Thread | undefined;
  for (const th of Object.values(threads))
    if (th.about_task === task && (!last || th.created_at > last.created_at)) last = th;
  return last;
};

/**
 * The owner and their super-agent about this task, in the task itself: the same box as any chat, with a model of its
 * own, and the answers over it. Its chat is made with the first message (DECISIONS.md#d-332).
 */
export function TaskTalk({ task }: { task: Task }) {
  const t = useT();
  const agent = useData((s) => Object.values(s.agents).find((a) => a.kind === "secretary"));
  const chat = useData((s) => chatOf(s.threads, task.id));
  const load = useData((s) => (chat ? s.threadLoad[chat.id] : undefined));
  // What is not sent stays under this id also once the chat is made: neither the words nor the focus are lost.
  const draft = agent && newChatId({ agent: agent.id, task: task.id });
  const fresh = useNewChat(draft);
  const visible = usePageVisible();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const news = chat && (isWorking(chat.state) || chat.unread > 0);
  useEffect(() => {
    if (news) setOpen(true);
  }, [news]);
  useEffect(() => {
    if (open && chat && load == null) void loadThread(chat.id);
  }, [open, chat, load]);
  const seen = open && visible && load === "ready" ? chat : undefined;
  useEffect(() => {
    if (seen?.unread) void markRead(seen.id);
  }, [seen]);
  const wanted = useSlice(asked, (s) => s.task === task.id);
  useEffect(() => {
    if (!wanted) return;
    asked.set({ task: undefined });
    box.current?.querySelector<HTMLElement>(".chat__composer textarea")?.focus();
  }, [wanted]);
  const thread = chat ?? fresh;
  if (!agent || !draft || !thread) return null;
  return (
    <div className="tasktalk" ref={box}>
      {chat && (
        <Button
          variant="ghost"
          size="sm"
          className="tasktalk__head"
          aria-expanded={open}
          leadingIcon={<Icons.MessageCircle size={14} />}
          trailingIcon={open ? <Icons.ChevronDown size={14} /> : <Icons.ChevronUp size={14} />}
          onClick={() => setOpen(!open)}
        >
          <b>{t("taskPanel.talk", { name: agent.name })}</b>
          {!open && <span>{chat.preview}</span>}
        </Button>
      )}
      {chat && open && (
        <div className="tasktalk__chat">
          {load === "ready" ? (
            <Transcript thread={chat} />
          ) : load === "error" ? (
            <Button variant="ghost" size="sm" onClick={() => void loadThread(chat.id)}>
              {t("common.retry")}
            </Button>
          ) : (
            <Skeleton height={80} />
          )}
        </div>
      )}
      <ChatComposer
        thread={thread}
        draftId={draft}
        agent={agent}
        placeholder={t("taskPanel.reply", { name: agent.name })}
        onMade={() => setOpen(true)}
      />
    </div>
  );
}
