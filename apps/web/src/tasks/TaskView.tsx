import "./task-panel.css";
import "./task-progress.css";
import type { Task } from "@apx/protocol";
import { Button, IconButton, Icons, Menu, Skeleton } from "@apx/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Drawer } from "../common/Drawer.tsx";
import { untilDay } from "../common/format.ts";
import { useSlice } from "../data/createStore.ts";
import { type TaskDetail, taskDetail } from "../data/task-detail.ts";
import { useTaskChat } from "../data/taskChat.ts";
import { closeTask, pauseTask, updateTask } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { closeWork, sideWindows } from "../shell/sideWindows.ts";
import { TaskAttachments } from "./TaskAttachments.tsx";
import { TaskAsked, TaskContactUpdates } from "./TaskBrief.tsx";
import { TaskDates } from "./TaskDates.tsx";
import { TaskNotice } from "./TaskFooter.tsx";
import { DeleteTask } from "./TaskForms.tsx";
import { TaskProgress } from "./TaskProgress.tsx";
import { TaskResult } from "./TaskResult.tsx";
import { TaskState } from "./TaskState.tsx";
import { TaskTalk } from "./TaskTalk.tsx";
import { TaskTile } from "./TaskTile.tsx";
import { activeNow, standing, toApprove, weekMore } from "./taskWords.ts";

/**
 * A task an agent keeps: where it stands, what waits for the owner, its stages, and a box to write about it. Nothing
 * here is edited by hand: the owner asks (DECISIONS.md#d-326). Its work opens as a pane beside it (TaskLog.tsx).
 */
export function TaskView({
  task,
  onClose,
  actions,
  peek = false,
  page = false,
}: {
  task: Task;
  onClose(): void;
  actions?: ReactNode;
  peek?: boolean;
  page?: boolean;
}) {
  const t = useT();
  const [read, setRead] = useState<TaskDetail & { task: string }>();
  const [deleting, setDeleting] = useState(false);
  const [tries, setTries] = useState(0);
  const working = useSlice(sideWindows, (s) => s.work?.task === task.id);
  // Its work is part of it: closing the task closes both.
  useEffect(() => () => closeWork(task.id), [task.id]);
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
  const chat = useTaskChat(task);
  const asked = detail?.original_requests ?? task.asked ?? [];
  const open = task.state === "open";
  const inReview = open && task.status === "review";
  return (
    <Drawer
      className="taskpanel taskview"
      peek={peek}
      page={page}
      label={task.title}
      title={
        <span className="taskview__title">
          <TaskTile task={task} size={page ? 44 : 34} />
          <span>
            {task.title}
            <small className="taskview__standing">
              <Line key={task.id} text={standing(task)} />
            </small>
          </span>
        </span>
      }
      onClose={onClose}
      actions={
        <>
          {actions}
          <Menu
            trigger={<IconButton size="sm" label={t("common.more")} icon={<Icons.Ellipsis size={14} />} />}
            items={[
              { label: t("tasks.delete"), icon: <Icons.Trash2 />, danger: true, onSelect: () => setDeleting(true) },
            ]}
          />
        </>
      }
      bar={
        <>
          <TaskState task={task} />
          <span className="taskview__acts">
            {detail?.primary_session && (
              <Button
                size="sm"
                variant="secondary"
                aria-pressed={working}
                leadingIcon={<Icons.Eye size={14} />}
                onClick={() => (working ? closeWork(task.id) : sideWindows.set({ work: { task: task.id } }))}
              >
                {t("taskPanel.seeWork")}
              </Button>
            )}
            {open && !task.proposed && !task.paused_at && (
              <Button
                size="sm"
                variant="secondary"
                leadingIcon={<Icons.Square size={12} />}
                onClick={() => void pauseTask(task.id, true)}
              >
                {t("taskPanel.stop")}
              </Button>
            )}
          </span>
        </>
      }
      footer={<TaskTalk key={task.id} task={task} session={detail?.primary_session} />}
    >
      <div className="taskpanel__body">
        {task.paused_at && open && (
          <div className="taskview__paused">
            <span>{t(chat ? "taskPanel.pausedChat" : "taskPanel.pausedHelp")}</span>
            {chat && (
              <Button size="sm" variant="secondary" onClick={() => go.inboxThread(chat.id)}>
                {t("taskPanel.take.open")}
              </Button>
            )}
            <Button size="sm" leadingIcon={<Icons.Play size={14} />} onClick={() => void pauseTask(task.id, false)}>
              {t("taskPanel.goOn")}
            </Button>
          </div>
        )}
        {activeNow(task) && <ActiveUntil task={task} />}
        <TaskNotice task={task} waiting={detail?.waiting} session={detail?.primary_session} />
        {toApprove(task) && (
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
          <div className="taskview__cols">
            <div className="taskview__main">
              <TaskProgress
                key={task.id}
                task={task}
                stages={detail.stages}
                waits={task.view === "waiting" ? detail.waiting?.[0]?.at : undefined}
                onWork={detail.primary_session && ((stage) => sideWindows.set({ work: { task: task.id, stage } }))}
              />
              <TaskContactUpdates key={`contact-${task.id}`} updates={detail.contact_updates} />
            </div>
            <aside className="taskview__side">
              <TaskDates task={task} events={detail.events} sessions={detail.sessions} />
              {(asked.length > 0 || task.description?.trim()) && (
                <section>
                  <h3 className="progress__head">{t("tasks.asked")}</h3>
                  {asked.length ? (
                    <TaskAsked bare task={{ ...task, asked }} />
                  ) : (
                    <p className="taskview__asked">{task.description}</p>
                  )}
                </section>
              )}
              <TaskAttachments
                task={task}
                title={t("taskPanel.saved")}
                value={detail.attachments.map((a) => ({ ...a, id: a.media_id }))}
                onChange={(files) =>
                  setRead((r) =>
                    r?.task === task.id
                      ? { ...r, attachments: files.map(({ id, ...a }) => ({ ...a, media_id: id })) }
                      : r,
                  )
                }
              />
            </aside>
          </div>
        ) : (
          <div className="taskpanel__skeleton" aria-busy="true">
            {[60, 75, 50].map((w) => (
              <Skeleton key={w} width={`${w}%`} />
            ))}
          </div>
        )}
      </div>
      {deleting && <DeleteTask task={task} onClose={() => setDeleting(false)} />}
    </Drawer>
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
