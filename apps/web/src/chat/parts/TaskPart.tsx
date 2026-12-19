import "../../styles/chat-cards.css";
import type { Message, Part, Task } from "@apx/protocol";
import { Badge, Button, Icons } from "@apx/ui";
import { useEffect, useState } from "react";
import { taskStatus, taskStatusTone } from "../../common/taskStatus.ts";
import { closeTask, ensureTask, useTasks } from "../../data/tasks.ts";
import { useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";
import { AcceptProposals } from "../../tasks/AcceptProposals.tsx";
import { WorkOfferPart } from "./WorkOfferPart.tsx";

/**
 * A task an agent proposed in this chat, or a card asking before work apart from Home starts (WorkOfferPart): both
 * load in this one chunk, so the first screen's part switch carries no extra entry.
 */
export function TaskPart({
  part,
  message,
}: {
  part: Extract<Part, { type: "task" | "work_offer" }>;
  message: Message;
}) {
  if (part.type === "work_offer")
    return <WorkOfferPart part={part} threadId={message.thread_id} messageId={message.id} />;
  return <ProposedTask part={part} />;
}

/**
 * A task an agent proposed in this chat: accept it to start it, or drop it, here where it was proposed. Once decided
 * it shows where the task stands and still opens it.
 */
function ProposedTask({ part }: { part: Extract<Part, { type: "task" }> }) {
  const t = useT();
  const task = useTasks((s) => s.tasks[part.task_id]);
  const columns = useTasks((s) => s.columns);
  const [busy, setBusy] = useState(false);
  const [accepting, setAccepting] = useState<Task>();
  useEffect(() => ensureTask(part.task_id), [part.task_id]);
  const waiting = task?.state === "open" && task.proposed;
  const act = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn().finally(() => setBusy(false));
  };
  return (
    <div className={waiting ? "inputcard taskcard is-pending" : "inputcard taskcard"}>
      <div className="inputcard__head">
        <Icons.ListChecks size={14} />
        <span className="inputcard__title">{t("tasks.card.proposed")}</span>
        {task && !waiting && (
          <Badge tone={taskStatusTone(task)} dot>
            {taskStatus(task, columns, t)}
          </Badge>
        )}
      </div>
      <Button variant="link" size="sm" className="taskcard__title" onClick={() => go.task(part.task_id)}>
        {task?.title ?? part.title}
      </Button>
      {accepting && <AcceptProposals tasks={[accepting]} onClose={() => setAccepting(undefined)} />}
      {waiting && (
        <div className="inputcard__actions">
          <Button size="sm" leadingIcon={<Icons.Check size={14} />} disabled={busy} onClick={() => setAccepting(task)}>
            {t(task.proposal_intent === "capture" ? "tasks.proposal.save" : "tasks.accept")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            leadingIcon={<Icons.X size={14} />}
            disabled={busy}
            onClick={() => act(() => closeTask(part.task_id, "dropped"))}
          >
            {t("tasks.drop")}
          </Button>
        </div>
      )}
    </div>
  );
}
