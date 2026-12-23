import "@apx/ui/disclosure.css";
import "./task-panel.css";
import "./task-progress.css";
import type { Task } from "@apx/protocol";
import { Button, Disclosure, IconButton, Icons, Menu, Skeleton } from "@apx/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Drawer } from "../common/Drawer.tsx";
import { type TaskDetail, taskDetail } from "../data/task-detail.ts";
import { closeTask, pauseTask } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { TaskAttachments } from "./TaskAttachments.tsx";
import { TaskAsked, TaskContactUpdates } from "./TaskBrief.tsx";
import { TaskNotice } from "./TaskFooter.tsx";
import { DeleteTask } from "./TaskForms.tsx";
import { TaskLog } from "./TaskLog.tsx";
import { taskMenu } from "./TaskMenu.tsx";
import { TaskProgress } from "./TaskProgress.tsx";
import { TaskReply } from "./TaskReply.tsx";
import { TaskResult } from "./TaskResult.tsx";
import { TaskTile } from "./TaskTile.tsx";
import { standing, viewWord } from "./taskWords.ts";

/**
 * A task an agent keeps: where it stands, what waits for the owner, its stages, and a box to write about it. Nothing
 * here is edited by hand: the owner asks (DECISIONS.md#d-326).
 */
export function TaskView({
  task,
  onClose,
  actions,
  peek = false,
}: {
  task: Task;
  onClose(): void;
  actions?: ReactNode;
  peek?: boolean;
}) {
  const t = useT();
  const [read, setRead] = useState<TaskDetail & { task: string }>();
  const [deleting, setDeleting] = useState(false);
  const [tries, setTries] = useState(0);
  const [work, setWork] = useState<string>();
  const detail = read?.task === task.id ? read : undefined;
  const movedAt = task.activity_at;
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again whenever the task moves, or on a retry.
  useEffect(() => {
    let current = true;
    void taskDetail(task.id).then((d) => current && setRead({ task: task.id, ...d }));
    return () => {
      current = false;
    };
  }, [task.id, movedAt, tries]);
  if (work === task.id) return <TaskLog task={task} onBack={() => setWork(undefined)} onClose={onClose} peek={peek} />;
  const open = task.state === "open";
  const inReview = open && task.status === "review";
  // Waiting has its own notice below; the word would say it twice.
  const word = task.view === "waiting" ? undefined : viewWord(task, t);
  return (
    <Drawer
      className="taskpanel taskview"
      peek={peek}
      label={task.title}
      title={
        <span className="taskview__title">
          <TaskTile task={task} size={34} />
          {task.title}
        </span>
      }
      onClose={onClose}
      actions={
        <>
          {actions}
          <Menu
            trigger={<IconButton size="sm" label={t("common.more")} icon={<Icons.Ellipsis size={14} />} />}
            items={taskMenu(task, {
              t,
              onWork: detail?.primary_session && (() => setWork(task.id)),
              onDelete: () => setDeleting(true),
            })}
          />
        </>
      }
      footer={<TaskReply task={task} />}
    >
      <div className="taskpanel__body">
        <p className="taskview__standing">
          {word && <b className={`taskview__word is-${open ? (task.view ?? "working") : "closed"}`}>{word}</b>}
          {standing(task)}
        </p>
        {task.paused_at && open && (
          <div className="taskview__paused">
            <span>{t("taskPanel.pausedHelp")}</span>
            <Button size="sm" leadingIcon={<Icons.Play size={14} />} onClick={() => void pauseTask(task.id, false)}>
              {t("taskPanel.goOn")}
            </Button>
          </div>
        )}
        <TaskNotice task={task} waiting={detail?.waiting} main={detail?.primary_session} />
        {inReview && !task.reviewer && (
          <div>
            <Button size="sm" leadingIcon={<Icons.Check size={14} />} onClick={() => void closeTask(task.id, "done")}>
              {t("taskPanel.approve")}
            </Button>
          </div>
        )}
        {(!open || inReview) && detail && !detail.load_error && (
          <TaskResult task={task} result={detail.result} events={detail.events} />
        )}
        {detail?.load_error ? (
          <div className="taskview__paused" role="alert">
            <span>{t("taskPanel.loadError")}</span>
            <Button size="sm" variant="secondary" onClick={() => setTries((n) => n + 1)}>
              {t("common.retry")}
            </Button>
          </div>
        ) : detail ? (
          <TaskProgress key={task.id} task={task} stages={detail.stages} />
        ) : (
          <div className="taskpanel__skeleton" aria-busy="true">
            {[60, 75, 50].map((w) => (
              <Skeleton key={w} width={`${w}%`} />
            ))}
          </div>
        )}
        {detail && <TaskContactUpdates key={`contact-${task.id}`} updates={detail.contact_updates} />}
        {detail && !detail.load_error && (
          <Disclosure title={t("tasks.asked")}>
            <div className="taskpanel__section">
              <TaskAsked bare task={detail.original_requests ? { ...task, asked: detail.original_requests } : task} />
              <TaskAttachments
                task={task}
                value={detail.attachments.map((a) => ({ ...a, id: a.media_id }))}
                onChange={(files) =>
                  setRead((r) =>
                    r?.task === task.id
                      ? { ...r, attachments: files.map(({ id, ...a }) => ({ ...a, media_id: id })) }
                      : r,
                  )
                }
              />
            </div>
          </Disclosure>
        )}
      </div>
      {deleting && <DeleteTask task={task} onClose={() => setDeleting(false)} />}
    </Drawer>
  );
}
