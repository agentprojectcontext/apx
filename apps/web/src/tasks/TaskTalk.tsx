import "./task-talk.css";
import type { Task, Thread } from "@apx/protocol";
import { takesWords } from "@apx/protocol/task-talk";
import { Button, Icons, SegmentedControl, Skeleton } from "@apx/ui";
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
import { openTaskChat } from "../shell/nav.ts";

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
export function TaskTalk({ task, session }: { task: Task; session: Thread | undefined }) {
  const t = useT();
  const boss = useData((s) => Object.values(s.agents).find((a) => a.kind === "secretary"));
  const about = useData((s) => chatOf(s.threads, task.id));
  // Who works it, in its own chat: the box is for them while the work goes on; the super-agent is one press away.
  const work = useData((s) => (session && (s.threads[session.id] ?? session)) || undefined);
  const worker = useData((s) => (work && !work.engine ? s.agents[work.agent_ids[0] ?? ""] : undefined));
  const [picked, setPicked] = useState<"work" | "boss">();
  const going = takesWords(task);
  const both = Boolean(going && work && worker && worker.id !== boss?.id);
  const toWork = both && picked !== "boss";
  const agent = toWork ? worker : boss;
  const chat = toWork ? work : about;
  const load = useData((s) => (chat ? s.threadLoad[chat.id] : undefined));
  // What is not sent stays under this id also once the chat is made: neither the words nor the focus are lost.
  const made = boss && newChatId({ agent: boss.id, task: task.id });
  const draft = toWork ? work?.id : made;
  const fresh = useNewChat(made);
  const visible = usePageVisible();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Its agent is at work most of the time: only an answer of the super-agent opens by itself.
  const news = !toWork && chat && (isWorking(chat.state) || chat.unread > 0);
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
    if (toWork) return setPicked("boss");
    asked.set({ task: undefined });
    box.current?.querySelector<HTMLElement>(".chat__composer textarea")?.focus();
  }, [wanted, toWork]);
  const thread = chat ?? fresh;
  if (!agent || !draft || !thread) return null;
  return (
    <div className="tasktalk" ref={box}>
      {(both || chat) && (
        <div className="tasktalk__tray">
          <div className="tasktalk__bar">
            {both && boss && worker && (
              <SegmentedControl
                size="sm"
                label={t("taskPanel.talk.to")}
                value={toWork ? "work" : "boss"}
                options={[
                  { value: "work", label: worker.name },
                  { value: "boss", label: boss.name },
                ]}
                onValueChange={(to) => {
                  setOpen(false);
                  setPicked(to === "work" ? "work" : "boss");
                }}
              />
            )}
            {chat && (
              <Button
                variant="ghost"
                size="sm"
                className="tasktalk__head"
                aria-expanded={open}
                aria-label={[t("taskPanel.talk", { name: agent.name }), !open && chat.preview]
                  .filter(Boolean)
                  .join(": ")}
                leadingIcon={both ? undefined : <Icons.MessageCircle size={14} />}
                trailingIcon={open ? <Icons.ChevronDown size={14} /> : <Icons.ChevronUp size={14} />}
                onClick={() => setOpen(!open)}
              >
                {/* Beside the choice of who, their name is already said. */}
                {!both && <b>{t("taskPanel.talk", { name: agent.name })}</b>}
                {!open && <span>{chat.preview}</span>}
              </Button>
            )}
            {/* What the box cannot show, as the browser its agent asks them into, is in the whole chat. */}
            {chat && (
              <Button
                variant="ghost"
                size="sm"
                className="tasktalk__open"
                aria-label={t("taskPanel.talk.openWith", { name: agent.name })}
                leadingIcon={<Icons.Maximize2 size={13} />}
                onClick={() => openTaskChat(chat.id)}
              >
                {t("taskPanel.talk.open")}
              </Button>
            )}
          </div>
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
        </div>
      )}
      <ChatComposer
        key={draft}
        thread={thread}
        draftId={draft}
        agent={agent}
        placeholder={t(toWork ? "taskPanel.talk.agent" : "taskPanel.reply", { name: agent.name })}
        onMade={() => setOpen(true)}
      />
    </div>
  );
}
