import "@apx/ui/disclosure.css";
import "./task-panel.css";
import type { Task, TaskEvent } from "@apx/protocol";
import { AgentAvatar, Badge, Disclosure, IconButton, Icons, Menu, Skeleton } from "@apx/ui";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Transcript } from "../chat/Transcript.tsx";
import { Drawer } from "../common/Drawer.tsx";
import { shortWhen } from "../common/format.ts";
import { loadThread } from "../data/actions.ts";
import { baseName, blobOf } from "../data/identity.ts";
import { useOwnerName } from "../data/owner.ts";
import { useData } from "../data/state.ts";
import { type TaskDetail, taskDetail } from "../data/task-detail.ts";
import { closeTask, updateTask, useTasks } from "../data/tasks.ts";
import { usePack, useT } from "../i18n/index.ts";
import { historyLines } from "./history.ts";
import { TaskAttachments } from "./TaskAttachments.tsx";
import { TaskAsked, TaskContactUpdates, TaskDescription, TaskGoalLine, TaskPlan } from "./TaskBrief.tsx";
import { TaskDates } from "./TaskDates.tsx";
import { TaskDetails } from "./TaskDetails.tsx";
import { PRIORITY_KEY } from "./TaskFields.tsx";
import { TaskFooter, TaskNotice } from "./TaskFooter.tsx";
import { columnLabel } from "./TaskForms.tsx";
import { TaskResult } from "./TaskResult.tsx";
import { TaskSessions } from "./TaskSessions.tsx";
import { ProjectChip, TaskStatusLine } from "./TaskStatusLine.tsx";
import { TaskTalk } from "./TaskTalk.tsx";
import { TaskView } from "./TaskView.tsx";
import { copyItems } from "./taskActions.tsx";
import { agentKeeps } from "./taskLists.ts";

type Props = {
  task: Task;
  onClose: () => void;
  actions?: ReactNode;
  /** Opened from a chat: it sits beside the chat, under its header. */
  peek?: boolean;
  /** The Tasks page: it is the page beside the list. */
  page?: boolean;
};

/** What an agent keeps reads as its progress; an idea, an errand or a commitment as the entry the owner looks after. */
export function TaskPanel(props: Props) {
  if (!usePack("taskPanel")) return null;
  return agentKeeps(props.task) ? <TaskView {...props} /> : <TaskPanelBody {...props} />;
}

/**
 * An entry of the owner's (an idea, an errand, a commitment): its project, state and dates; what waits on the owner;
 * what was asked and what must end up done; details and history folded; one action per state at the foot.
 */
function TaskPanelBody({ task, onClose, actions, peek = false, page = false }: Props) {
  const t = useT();
  // Another task's history never shows while this one's is read.
  const [read, setRead] = useState<TaskDetail & { task: string }>();
  const detail = read?.task === task.id ? read : undefined;
  const events = detail?.events;
  // The history is read again whenever the task moves (activity_at changes with every event).
  const movedAt = task.activity_at;
  useEffect(() => {
    let current = true;
    void taskDetail(task.id).then((detail) => current && movedAt && setRead({ task: task.id, ...detail }));
    return () => {
      current = false;
    };
  }, [task.id, movedAt]);
  const open = task.state === "open";
  // A result is read once delivered: in review, or closed.
  const delivered = !open || (task.status === "review" && !task.proposed);
  return (
    <Drawer
      className="taskpanel"
      peek={peek}
      page={page}
      label={task.title}
      title={
        <>
          <ProjectChip task={task} />
          <Title task={task} />
        </>
      }
      onClose={onClose}
      actions={
        <>
          {actions}
          <Menu
            trigger={<IconButton size="sm" label={t("common.more")} icon={<Icons.Ellipsis size={14} />} />}
            items={[
              ...copyItems(task, t),
              // A commitment is released from its foot; the rest have it there.
              ...(open && !task.proposed && task.kind === "commitment"
                ? [
                    { type: "separator" as const },
                    {
                      label: t("taskPanel.dropTask"),
                      icon: <Icons.X />,
                      danger: true,
                      onSelect: () => void closeTask(task.id, "dropped"),
                    },
                  ]
                : []),
            ]}
          />
        </>
      }
      bar={<TaskStatusLine task={task} events={events} sessions={detail?.sessions} deliveredAt={detail?.result?.at} />}
      footer={
        <>
          <TaskTalk key={task.id} task={task} session={detail?.primary_session} />
          <TaskFooter task={task} />
        </>
      }
    >
      <div className="taskpanel__body">
        <TaskNotice task={task} waiting={detail?.waiting} session={detail?.primary_session} />
        <TaskDates quiet task={task} events={events} sessions={detail?.sessions} />
        <TaskRequest task={task} detail={detail} setRead={setRead} />
        {detail && <TaskContactUpdates key={`contact-updates-${task.id}`} updates={detail.contact_updates} />}
        {delivered && detail && !detail.load_error && <TaskResult task={task} result={detail.result} events={events} />}
        <TaskSessions
          task={task}
          detail={detail}
          folded={delivered}
          onRetry={() => {
            setRead(undefined);
            void taskDetail(task.id).then((detail) => setRead({ task: task.id, ...detail }));
          }}
        />
        <div className="taskpanel__folds">
          <Disclosure title={t("taskPanel.details")} description={t("taskPanel.details.desc")}>
            <TaskDetails task={task} detail={detail} />
            {task.plan?.trim() && <TaskPlan plan={task.plan} />}
          </Disclosure>
          <TaskHistory task={task} events={events} />
        </div>
      </div>
    </Drawer>
  );
}

/** What the owner asked, in their words, and what must end up done; the work summary and its files fold under it. */
function TaskRequest({
  task,
  detail,
  setRead,
}: {
  task: Task;
  detail: TaskDetail | undefined;
  setRead: (
    f: (current: (TaskDetail & { task: string }) | undefined) => (TaskDetail & { task: string }) | undefined,
  ) => void;
}) {
  const t = useT();
  const files = detail?.attachments.length ?? 0;
  const asked = (detail?.original_requests ?? task.asked ?? []).length > 0;
  // A proposal nobody asked for in words reads as what it would do.
  const wouldDo = task.proposed && !asked;
  return (
    <div className="taskpanel__section">
      <h3 className="taskdetail__sectionhead">
        {wouldDo ? <Icons.ListChecks size={13} /> : <Icons.Quote size={13} />}
        {t(wouldDo ? "taskPanel.wouldDo" : "tasks.asked")}
      </h3>
      <TaskAsked
        key={`asked-${task.id}`}
        bare
        task={detail?.original_requests ? { ...task, asked: detail.original_requests } : task}
      />
      <TaskGoalLine task={task} />
      <details className="taskpanel__brief" open={!asked}>
        <summary>
          <Icons.ChevronRight size={12} className="taskpanel__briefchev" />
          {[
            t("tasks.description"),
            files === 1
              ? t("taskPanel.brief.attachment")
              : files
                ? t("taskPanel.brief.attachments", { count: files })
                : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </summary>
        <div className="taskpanel__briefbody">
          <TaskDescription task={task} />
          {detail && (
            <TaskAttachments
              key={task.id}
              task={task}
              value={detail.attachments.map((a) => ({ ...a, id: a.media_id }))}
              onChange={(attachments) =>
                setRead((current) =>
                  current?.task === task.id
                    ? { ...current, attachments: attachments.map(({ id, ...a }) => ({ ...a, media_id: id })) }
                    : current,
                )
              }
            />
          )}
        </div>
      </details>
    </div>
  );
}

/** Who did what, folded with its count; the old conversation, when the task has one, inside it. */
function TaskHistory({ task, events }: { task: Task; events: TaskEvent[] | undefined }) {
  const t = useT();
  const thread = useData((s) => s.threads[task.thread_id]);
  const load = useData((s) => s.threadLoad[task.thread_id]);
  const legacyCount = useData((s) => s.messages[task.thread_id]?.length ?? 0);
  useEffect(() => {
    if (load == null) void loadThread(task.thread_id);
  }, [load, task.thread_id]);
  return (
    <Disclosure title={t("tasks.tab.history")} trailing={events ? <Badge>{events.length}</Badge> : undefined}>
      {events ? <History events={events} /> : <HistorySkeleton />}
      {legacyCount > 0 && (
        <div className="taskdetail__chat">
          <h4 className="taskdetail__sectionhead">{t("tasks.legacyHistory")}</h4>
          <p className="taskwork__none">{t("tasks.legacyHistoryHelp")}</p>
          {thread && load === "ready" ? <Transcript thread={thread} comments /> : <ConversationSkeleton />}
        </div>
      )}
    </Disclosure>
  );
}

/** The title, edited in place: saved on Enter or leaving the box; Escape or an empty box keeps the old one. */
function Title({ task }: { task: Task }) {
  const t = useT();
  const [draft, setDraft] = useState(task.title);
  useEffect(() => setDraft(task.title), [task.title]);
  const save = () => {
    const title = draft.trim();
    if (title && title !== task.title) void updateTask(task.id, { title });
    else setDraft(task.title);
  };
  return (
    <textarea
      className="taskpanel__title"
      aria-label={t("tasks.rename")}
      rows={1}
      maxLength={200}
      value={draft}
      onChange={(e) => setDraft(e.currentTarget.value.replace(/\n/g, " "))}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          // The drawer stays open: Escape here only drops the edit.
          e.preventDefault();
          setDraft(task.title);
          requestAnimationFrame(() => (e.target as HTMLTextAreaElement).blur());
        }
      }}
    />
  );
}

/** Who did what, newest first, always by name: "Alex moved it from Pending to Review", "Roby marked it done". */
function History({ events }: { events: TaskEvent[] }) {
  const t = useT();
  const owner = useOwnerName() || t("tasks.ev.owner");
  const agents = useData((s) => s.agents);
  const projects = useData((s) => s.projects);
  const columns = useTasks((s) => s.columns);
  const lines = useMemo(
    () =>
      historyLines(events, columns, {
        column: (id) => {
          const c = columns.find((x) => x.id === id);
          return c ? columnLabel(c, t) : id;
        },
        agent: (id) => agents[id]?.name ?? id,
        project: (id) => (id ? (projects.find((p) => p.id === id)?.name ?? id) : baseName()),
        priority: (p) => (p in PRIORITY_KEY ? t(PRIORITY_KEY[p as keyof typeof PRIORITY_KEY]) : p),
        when: (iso) => shortWhen(iso),
      }).reverse(),
    [events, columns, agents, projects, t],
  );
  if (!lines.length) return <p className="taskhistory__empty">{t("tasks.historyEmpty")}</p>;
  return (
    <ol className="taskhistory">
      {lines.map((l, i) => {
        const agent = l.by === "owner" ? undefined : agents[l.by];
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: the history is append-only.
          <li key={i} className="taskhistory__line">
            {agent ? (
              <AgentAvatar name={agent.name} blob={blobOf(agent)} size={18} animated={false} />
            ) : (
              <span className="taskhistory__you" aria-hidden="true">
                <Icons.User size={11} />
              </span>
            )}
            <span className="taskhistory__text">
              {t(`tasks.ev.${l.key}`, { ...l.vars, name: l.by === "owner" ? owner : (agent?.name ?? l.by) })}
            </span>
            <time className="taskhistory__when" dateTime={l.at}>
              {shortWhen(l.at)}
            </time>
          </li>
        );
      })}
    </ol>
  );
}

/** While the conversation loads: the shape of a few comments, not an empty box. */
function ConversationSkeleton() {
  return (
    <div className="taskpanel__skeleton" aria-busy="true">
      <Skeleton width="45%" height={36} shape="block" style={{ alignSelf: "flex-end" }} />
      <Skeleton width="70%" height={56} shape="block" />
      <Skeleton width="55%" height={40} shape="block" />
    </div>
  );
}

function HistorySkeleton() {
  return (
    <div className="taskpanel__skeleton" aria-busy="true">
      {[70, 55, 62].map((w) => (
        <Skeleton key={w} width={`${w}%`} />
      ))}
    </div>
  );
}
