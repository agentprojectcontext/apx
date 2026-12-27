import "./task-panel.css";
import "./task-progress.css";
import type { Task, TaskStage } from "@apx/protocol";
import { restOf, type TaskRest } from "@apx/protocol/task-talk";
import { Button, Icons, Skeleton } from "@apx/ui";
import { useState } from "react";
import { aheadLabel, untilDay } from "../common/format.ts";
import type { TaskDetail } from "../data/task-detail.ts";
import { useTaskChat } from "../data/taskChat.ts";
import { updateTask } from "../data/tasks.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { TaskAttachments } from "./TaskAttachments.tsx";
import { TaskAsked, TaskContactUpdates } from "./TaskBrief.tsx";
import { TaskDates } from "./TaskDates.tsx";
import { TaskNotice } from "./TaskNotice.tsx";
import { TaskProgress } from "./TaskProgress.tsx";
import { TaskResult } from "./TaskResult.tsx";
import { activeNow, standing, weekMore } from "./taskStands.ts";

/**
 * A task an agent keeps, in sight: what it needs from the owner, where it stands, its stages and what was asked. Nothing
 * here is edited by hand: the owner asks (DECISIONS.md#d-326).
 */
export function TaskSummary({
  task,
  detail,
  onChange,
  onRetry,
  onStage,
}: {
  task: Task;
  detail: TaskDetail | undefined;
  onChange(part: Partial<TaskDetail>): void;
  onRetry(): void;
  /** Shows the part of its chat a finished stage was done in; none while nothing was. */
  onStage: ((stage: TaskStage) => void) | undefined;
}) {
  const t = useT();
  const asked = detail?.original_requests ?? task.asked ?? [];
  const delivered = task.state !== "open" || task.status === "review";
  const line = standing(task);
  // With nothing said yet its line is the request, already here in full.
  const request = asked.length ? asked.map((a) => a.text) : [task.description ?? ""];
  const news = !request.some((text) => text.replace(/\s+/g, " ").trim() === line);
  const read = detail && !detail.load_error;
  return (
    <div className="taskpanel__body taskview">
      <div className="taskview__cols">
        <div className="taskview__main">
          <TaskNotice task={task} waiting={detail?.waiting} session={detail?.primary_session} />
          {activeNow(task) && <ActiveUntil task={task} />}
          <AtRest task={task} />
          {line && news && !task.proposed && (
            <p className="taskview__standing">
              <Line key={task.id} text={line} />
            </p>
          )}
          {delivered && !task.proposed && read && (
            <TaskResult task={task} result={detail.result} events={detail.events} />
          )}
          {detail?.load_error ? (
            <div className="taskview__note" role="alert">
              <p>{t("taskPanel.loadError")}</p>
              <Button size="sm" variant="secondary" onClick={onRetry}>
                {t("common.retry")}
              </Button>
            </div>
          ) : !detail ? (
            <div className="taskpanel__skeleton" aria-busy="true">
              {[60, 75, 50].map((w) => (
                <Skeleton key={w} width={`${w}%`} />
              ))}
            </div>
          ) : task.proposed ? (
            <section>
              <h3 className="progress__head">{t("taskPanel.wouldDo")}</h3>
              <p className="taskview__asked">{line || t("taskPanel.wouldDo.none")}</p>
            </section>
          ) : (
            <TaskProgress
              key={task.id}
              task={task}
              stages={detail.stages}
              waits={task.view === "waiting" ? detail.waiting?.[0]?.at : undefined}
              onStage={onStage}
            />
          )}
          {read && <TaskContactUpdates key={`contact-${task.id}`} updates={detail.contact_updates} />}
        </div>
        {read && (
          <aside className="taskview__side">
            {(asked.length > 0 || (!task.proposed && task.description?.trim())) && (
              <section>
                <h3 className="progress__head">{t("tasks.asked")}</h3>
                {asked.length ? (
                  <TaskAsked bare task={{ ...task, asked }} />
                ) : (
                  <p className="taskview__asked">{task.description}</p>
                )}
              </section>
            )}
            <TaskDates task={task} events={detail.events} sessions={detail.sessions} />
            <TaskAttachments
              task={task}
              title={t("taskPanel.saved")}
              value={detail.attachments.map((a) => ({ ...a, id: a.media_id }))}
              onChange={(files) => onChange({ attachments: files.map(({ id, ...a }) => ({ ...a, media_id: id })) })}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

const REST: Record<TaskRest, [MessageKey, MessageKey]> = {
  stopped: ["taskPanel.rest.stopped", "taskPanel.rest.stopped.help"],
  left: ["taskPanel.rest.left", "taskPanel.rest.left.help"],
  later: ["taskPanel.rest.later", "taskPanel.rest.later.help"],
  unbegun: ["taskPanel.rest.unbegun", "taskPanel.rest.unbegun.help"],
};

const LOOSE: [MessageKey, MessageKey] = ["taskPanel.rest.loose", "taskPanel.rest.loose.help"];

/** Nobody is on it: why, and what makes it go on. Taken to a chat of the owner's, the way to that chat. */
function AtRest({ task }: { task: Task }) {
  const t = useT();
  const loose = useTaskChat(task);
  const rest = restOf(task);
  if (!rest) return null;
  const [title, help] = loose && rest === "stopped" ? LOOSE : REST[rest];
  const said = t(title, { when: task.start_at ? aheadLabel(task.start_at) : "" });
  return (
    <section className="taskview__note" aria-label={said}>
      <strong>{said}</strong>
      <p>{t(help)}</p>
      {loose && (
        <Button size="sm" variant="secondary" onClick={() => go.inboxThread(loose.id)}>
          {t("taskPanel.loose.open")}
        </Button>
      )}
    </section>
  );
}
/** A task that follows something: until when, what happens that day, and lasting longer or ending now. */
function ActiveUntil({ task }: { task: Task & { active_until: string } }) {
  const t = useT();
  const until = task.active_until;
  const more = weekMore(until);
  const { day, left } = untilDay(until);
  const text =
    left === 0
      ? t("taskPanel.active.today")
      : left === 1
        ? t("taskPanel.active.one")
        : t("taskPanel.active.left", { n: left });
  return (
    <div className="taskview__active">
      <Icons.Clock size={16} />
      <div>
        <strong>{t("taskPanel.active", { day })}</strong>
        <p>{text}</p>
        <span className="taskview__acts">
          {more && (
            <Button size="sm" variant="secondary" onClick={() => void updateTask(task.id, { active_until: more })}>
              {t("taskPanel.weekMore")}
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void updateTask(task.id, { active_until: new Date().toISOString() })}
          >
            {t("taskPanel.endNow")}
          </Button>
        </span>
      </div>
    </div>
  );
}

/** Where it stands, in two lines at most: a long one opens whole when pressed. */
function Line({ text }: { text: string }) {
  const [whole, setWhole] = useState(false);
  if (text.length <= 120) return text;
  return (
    <Button
      variant="link"
      className={`taskview__line${whole ? "" : " is-cut"}`}
      aria-expanded={whole}
      onClick={() => setWhole(!whole)}
    >
      {text}
    </Button>
  );
}
