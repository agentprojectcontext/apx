import "./AgentEvent.css";
import type { Agent, Message } from "@apx/protocol";
import { AgentAvatar, Button, Icons, SubthreadCard, Tooltip } from "@apx/ui";
import type { ReactNode } from "react";
import { blobOf } from "../data/identity.ts";
import { useT } from "../i18n/index.ts";
import { go, nav } from "../shell/nav.ts";
import { responseOf, senderPlace } from "./agentEvent.ts";
import { failedLine, responseStatus } from "./responseStatus.ts";
import { useUnfolded } from "./unfolded.ts";

/**
 * Reports are events in the holder's chat, never extra conversation participants. A teammate's answer on a task is its
 * card, as a delegation's is; `card`: the chat already shows that card above, so the answer only points at it.
 */
export function AgentEvent({
  message,
  agent,
  asker,
  card,
  children,
}: {
  message: Message;
  agent?: Agent;
  /** The chat's agent: the one that asked. */
  asker?: Agent;
  card?: { card: string; next: boolean };
  children: ReactNode;
}) {
  const t = useT();
  const response = responseOf(message);
  const fromHome = message.author.kind === "agent" ? message.author.from_home : undefined;
  const fromSession = message.author.kind === "agent" ? message.author.from_session : undefined;
  const name = fromHome?.name ?? fromSession?.name ?? agent?.name ?? t("chat.theAgent");
  if (response && card)
    return card.next ? null : (
      <div className="transcript__answered">
        <Icons.Reply size={13} />
        <span>{t("chat.answeredAbove", { name })}</span>
        <Button size="sm" variant="ghost" onClick={() => nav.set({ focus: `msg:${card.card}` })}>
          {t("chat.seeAnswer")}
        </Button>
      </div>
    );
  if (response) return <AnswerCard message={message} agent={agent} asker={asker} />;
  const place = senderPlace(message);
  const from = fromHome ? "home" : fromSession?.thread;
  return (
    <details className="transcript__agent-event" open>
      <summary>
        <Icons.ChevronRight size={14} />
        <Icons.Bot size={14} />
        <span>{t(place === undefined ? "chat.agentMessage" : "chat.agentReceived", { name })}</span>
        {place &&
          (from ? (
            <Button
              size="sm"
              variant="ghost"
              className="transcript__event-place"
              aria-label={t("chat.openSender", { title: place })}
              onClick={(e) => {
                e.preventDefault();
                go.thread(from);
              }}
            >
              {place}
            </Button>
          ) : (
            <span className="transcript__event-place">{place}</span>
          ))}
      </summary>
      <div className="transcript__event-body">{children}</div>
    </details>
  );
}

/**
 * A teammate's answer that reached this chat with no card of its own here (asked elsewhere, or before cards): the same
 * row as the card where it was asked, unfolding to the way into the teammate's conversation.
 */
function AnswerCard({ message, agent, asker }: { message: Message; agent?: Agent; asker?: Agent }) {
  const t = useT();
  const response = responseOf(message);
  const [open, setOpen] = useUnfolded(response?.thread_id ?? message.id, false);
  if (!response) return null;
  const name = agent?.name ?? t("chat.theAgent");
  const st = responseStatus(response);
  return (
    <SubthreadCard
      avatar={<AgentAvatar name={name} blob={blobOf(agent)} size={24} />}
      title={response.title}
      subtitle={`${asker?.name ?? t("common.agent")} → ${name}`}
      status={st.status}
      statusLabel={
        <Tooltip content={failedLine(response.failed, t)}>
          <span>{t(st.label)}</span>
        </Tooltip>
      }
      meta={failedLine(response.failed, t)}
      open={open}
      onOpenChange={setOpen}
      openLabel={t("subthread.open", { name })}
      onOpen={() => go.subthread(response.thread_id)}
    />
  );
}
