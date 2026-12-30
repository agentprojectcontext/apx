import "../../styles/chat-cards.css";
import "./work-offer.css";
import type { Part } from "@apx/protocol";

import { Button } from "@apx/ui";
import { useEffect } from "react";
import { baseName } from "../../data/identity.ts";

import { useData } from "../../data/state.ts";
import { ensureTask, useTasks } from "../../data/tasks.ts";
import { usePack, useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";
import { ProposalCard } from "./ProposalCard.tsx";

type Offer = Extract<Part, { type: "work_offer" }>;

/**
 * Work apart the owner did not ask for, asked before it starts (DECISIONS.md#d-322): its own session, or a task in a
 * project. "Do it here" sends the owner's words to this chat; New session / New task starts it. Once answered it is
 * one line, with a link to where the work runs.
 */
export function WorkOfferPart(props: { part: Offer; threadId: string; messageId: string }) {
  return usePack("cards") ? <WorkOffer {...props} /> : <span>{props.part.title}</span>;
}

function WorkOffer({ part, threadId, messageId }: { part: Offer; threadId: string; messageId: string }) {
  const t = useT();
  const project = useData((s) => (part.project_id ? s.projects.find((p) => p.id === part.project_id) : undefined));
  const task = useTasks((s) => (part.task_id ? s.tasks[part.task_id] : undefined));
  useEffect(() => {
    if (part.task_id) ensureTask(part.task_id);
  }, [part.task_id]);
  const session = part.kind === "session";
  const projectName = project?.name ?? baseName();
  if (part.state !== "offered") {
    const line =
      part.state === "started"
        ? session
          ? t("workOffer.startedSession")
          : t("workOffer.startedTask", { project: projectName })
        : part.state === "here"
          ? t("workOffer.doneHere")
          : t("workOffer.closed");
    const target = part.state === "started" ? part.thread_id : undefined;
    return (
      <div className="inputcard workoffer workoffer--done">
        <span className="workoffer__line">
          <b className="workoffer__name">{part.title}</b>
          <span className="workoffer__state">{line}</span>
        </span>
        {target && (
          <Button variant="link" size="sm" onClick={() => go.inboxThread(target)}>
            {t(session ? "workOffer.openSession" : "workOffer.openTask")}
          </Button>
        )}
      </div>
    );
  }

  if (!session && !task) return <span>{part.title}</span>;
  return <ProposalCard part={part} task={task} thread={threadId} message={messageId} />;
}
