import "../../styles/chat-cards.css";
import type { Message, Part } from "@apx/protocol";
import { Badge, Button, Icons } from "@apx/ui";
import { useEffect } from "react";
import { taskStatus, taskStatusTone } from "../../common/taskStatus.ts";
import { ensureTask, useTasks } from "../../data/tasks.ts";
import { usePack, useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";
import { ChannelPlanPart } from "./ChannelPlanPart.tsx";
import { HatListPart } from "./HatListPart.tsx";
import { HatPlanPart } from "./HatPlanPart.tsx";
import { WorkOfferPart } from "./WorkOfferPart.tsx";

/**
 * A task an agent proposed in this chat, how it would answer an account, a hat it wrote, or a card asking before work apart from Home starts (WorkOfferPart): all
 * load in this one chunk, so the first screen's part switch carries no extra entry.
 */
export function TaskPart({
  part,
  message,
}: {
  part: Extract<Part, { type: "task" | "work_offer" | "channel_plan" | "hat_plan" | "hat_list" }>;
  message: Message;
}) {
  if (part.type === "work_offer")
    return <WorkOfferPart part={part} threadId={message.thread_id} messageId={message.id} />;
  if (part.type === "channel_plan")
    return <ChannelPlanPart part={part} threadId={message.thread_id} messageId={message.id} />;
  if (part.type === "hat_plan") return <HatPlanPart part={part} threadId={message.thread_id} messageId={message.id} />;
  if (part.type === "hat_list") return <HatListPart part={part} />;
  return <ProposedTask part={part} message={message} />;
}

/**
 * A task an agent proposed in this chat: created, scheduled or discarded here where it was proposed
 * (WorkOfferPart). Once decided it shows where the task stands and still opens it.
 */
function ProposedTask({ part, message }: { message: Message; part: Extract<Part, { type: "task" }> }) {
  const t = useT();
  const cards = usePack("cards");
  const task = useTasks((s) => s.tasks[part.task_id]);
  const columns = useTasks((s) => s.columns);
  useEffect(() => ensureTask(part.task_id), [part.task_id]);
  const waiting = task?.state === "open" && task.proposed;
  if (waiting && cards)
    return (
      <WorkOfferPart
        key={task.id}
        threadId={message.thread_id}
        messageId={message.id}
        part={{
          type: "work_offer",
          kind: "task",
          state: "offered",
          title: task.title,
          offer_id: task.id,
          task_id: task.id,
          project_id: task.project_id ?? part.suggested_project,
          agent_id: task.assignee,
        }}
      />
    );
  if (cards && task?.state === "dropped")
    return (
      <div className="inputcard taskcard workoffer--done">
        <span className="workoffer__name">{task.title}</span>
        <span className="workoffer__state">{t("workOffer.closed")}</span>
      </div>
    );
  return (
    <div className="inputcard taskcard">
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
    </div>
  );
}
