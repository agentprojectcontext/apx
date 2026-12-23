import type { Thread } from "@apx/protocol";
import { answersAlone, failedAnswer } from "@apx/protocol/unanswered";
import { Button, Icons } from "@apx/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChatModel } from "../chat/composer/ChatComposer.tsx";
import { NoticePart } from "../chat/parts/NoticePart.tsx";
import { loadThread } from "../data/actions.ts";
import { answerAgain } from "../data/channels.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { nav, useNav } from "../shell/nav.ts";

/**
 * Under the last message of a chat with someone else whose answer failed: why, and what the owner can do. Nothing goes
 * out until they press.
 */
export function FailedAnswer(props: {
  thread: Thread;
  agentId: string;
  name: string;
  /** The owner writes to them instead. */
  onWrite?: () => void;
  /** The chat shows the reason already, in the turn itself. */
  told?: boolean;
}) {
  const t = useT();
  const { thread, name } = props;
  const messages = useData((s) => s.messages[thread.id]);
  const failed = useMemo(() => failedAnswer(messages ?? []), [messages]);
  const message = messages?.find((m) => m.id === failed?.message_id);
  const run = useData((s) => (message?.run_id ? s.runs[message.run_id] : undefined));
  const agent = useData((s) => s.agents[props.agentId]);
  const [asked, setAsked] = useState<string>();
  const card = useRef<HTMLElement>(null);
  const key = `unanswered:${thread.id}`;
  const asking = useNav((s) => s.focus === key);
  const shown = Boolean(failed);
  // Its notice leads here, also when the chat was already open further up.
  useEffect(() => {
    if (!asking || !shown) return;
    const frame = requestAnimationFrame(() => {
      card.current?.scrollIntoView({ block: "end" });
      nav.set({ focus: undefined });
    });
    return () => cancelAnimationFrame(frame);
  }, [asking, shown]);
  if (!failed || thread.archived) return null;
  const agentName = agent?.name ?? props.agentId;
  const again = async () => {
    setAsked(failed.message_id);
    if (await answerAgain(thread.id)) void loadThread(thread.id);
    else setAsked(undefined);
  };
  return (
    <section ref={card} className="chan__failed" aria-label={t("ch.failed.title", { agent: agentName, name })}>
      <p className="chan__failed-title">
        <Icons.TriangleAlert size={14} />
        {t("ch.failed.title", { agent: agentName, name })}
      </p>
      {!props.told && <NoticePart part={failed.notice} />}
      {run && answersAlone(run) && <p className="chan__failed-hint">{t("ch.failed.alone", { agent: agentName })}</p>}
      <div className="chan__failed-actions">
        <Button
          size="sm"
          leadingIcon={<Icons.RotateCcw size={14} />}
          loading={asked === failed.message_id}
          onClick={() => void again()}
        >
          {t("ch.failed.again")}
        </Button>
        {props.onWrite && (
          <Button size="sm" variant="secondary" leadingIcon={<Icons.Pencil size={14} />} onClick={props.onWrite}>
            {t("ch.failed.write")}
          </Button>
        )}
        <span className="chan__failed-model">
          {t("ch.failed.model")} <ChatModel thread={thread} agent={agent} />
        </span>
      </div>
    </section>
  );
}
