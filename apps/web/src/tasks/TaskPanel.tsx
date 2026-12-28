import "@apx/ui/disclosure.css";
import "./task-panel.css";
import type { Task, TaskEvent, TaskStage } from "@apx/protocol";
import { AgentAvatar, Badge, Disclosure, IconButton, Icons, Skeleton } from "@apx/ui";
import { useEffect, useMemo, useState } from "react";
import { Transcript } from "../chat/Transcript.tsx";
import { Drawer } from "../common/Drawer.tsx";
import { shortWhen } from "../common/format.ts";
import { loadThread } from "../data/actions.ts";
import { baseName, blobOf } from "../data/identity.ts";
import { useOwnerName } from "../data/owner.ts";
import { data, useData } from "../data/state.ts";
import type { TaskDetail } from "../data/task-detail.ts";
import { updateTask, useTasks } from "../data/tasks.ts";
import { useTaskDetail } from "../data/useTaskDetail.ts";
import { usePack, useT } from "../i18n/index.ts";
import { go, nav, openTaskChat } from "../shell/nav.ts";
import { CommitmentLine } from "./CommitmentLine.tsx";
import { historyLines } from "./history.ts";
import { TaskAttachments } from "./TaskAttachments.tsx";
import { TaskAsked, TaskContactUpdates, TaskDescription, TaskGoalLine, TaskPlan } from "./TaskBrief.tsx";
import { TaskDates } from "./TaskDates.tsx";
import { TaskDetails } from "./TaskDetails.tsx";
import { PRIORITY_KEY } from "./TaskFields.tsx";
import { columnLabel } from "./TaskForms.tsx";
import { TaskChats, TaskHead, type TaskViewName } from "./TaskHead.tsx";
import { TaskNotice } from "./TaskNotice.tsx";
import { TaskResult } from "./TaskResult.tsx";
import { TaskSessions } from "./TaskSessions.tsx";
import { ProjectChip, TaskStatusLine } from "./TaskStatusLine.tsx";
import { TaskSummary } from "./TaskSummary.tsx";
import { TaskBox, TaskChatPane, TaskOldChat, useTaskTalk } from "./TaskTalk.tsx";
import { chatOfStage, messageOfStage, taskChats } from "./talkOf.ts";
import { agentKeeps, listOf } from "./taskLists.ts";

/**
 * A task open, whatever it is: one screen with two views, its summary and its chat, under the same top and over the same
 * box (DECISIONS.md#d-355). In the Inbox its chat is the page's own (chat/TaskChat.tsx); elsewhere it opens in here.
 */
export function TaskPanel({
  task,
  onClose,
  peek = false,
  page = false,
  back,
}: {
  task: Task;
  onClose: () => void;
  /** Opened from a chat: it sits beside the chat, under its header. */
  peek?: boolean;
  /** The Inbox: it is the page beside the list. */
  page?: boolean;
  /** At phone width the page says the way back to the list. */
  back?: { label: string; onClick(): void } | undefined;
}) {
  const packed = usePack("taskPanel");
  const t = useT();
  const { detail, change, retry } = useTaskDetail(task);
  const talk = useTaskTalk(task, detail);
  // The chat read in here: the one that goes on, or another of the task's that was picked.
  const [chat, setChat] = useState<"now" | { id: string }>();
  const picked = useData((s) => (typeof chat === "object" ? s.threads[chat.id] : undefined));
  const listed = typeof chat === "object" ? detail?.sessions.find((s) => s.id === chat.id) : undefined;
  if (!packed) return null;
  const chats = detail ? taskChats(detail) : [];
  const reads = chat && (picked ?? listed ?? talk?.thread);
  const current = reads?.id === talk?.id;
  const open = (id: string) => (page ? go.inboxThread(id) : setChat(id === talk?.id ? "now" : { id }));
  const view = (to: TaskViewName) => {
    if (to === "summary") setChat(undefined);
    else if (talk) open(talk.id);
  };
  const stage = (s: TaskStage) => {
    const at = chatOfStage(s, chats);
    if (!at) return;
    open(at.id);
    void focusStage(at.id, s);
  };
  const kept = agentKeeps(task) || task.proposed;
  return (
    <Drawer
      className={`taskpanel${reads ? " is-chat" : ""}`}
      peek={peek}
      page={page}
      label={task.title}
      onClose={onClose}
      head={
        <TaskHead
          task={task}
          view={reads ? "chat" : "summary"}
          onView={view}
          back={back}
          title={kept ? undefined : <Title task={task} />}
          chats={reads && chats.length > 1 && <TaskChats chats={chats} current={reads} onOpen={open} />}
          worked={Boolean(detail?.primary_session)}
          onClose={page ? undefined : onClose}
        >
          {!page && (
            <IconButton
              size="sm"
              className="taskhead__larger"
              label={t("taskPanel.larger")}
              icon={<Icons.Maximize2 size={14} />}
              onClick={() => (reads ? openTaskChat(reads.id) : go.inboxTask(task.id))}
            />
          )}
        </TaskHead>
      }
      footer={
        reads && talk && !current ? (
          <TaskOldChat name={talk.agent.name} onCurrent={() => open(talk.id)} />
        ) : (
          talk && <TaskBox task={task} talk={talk} onSent={open} />
        )
      }
    >
      {reads ? (
        <TaskChatPane thread={reads} />
      ) : kept ? (
        <TaskSummary
          task={task}
          detail={detail}
          onChange={change}
          onRetry={retry}
          onStage={chats.length ? stage : undefined}
        />
      ) : (
        <EntrySummary task={task} detail={detail} onChange={change} onRetry={retry} />
      )}
    </Drawer>
  );
}

/** Points the chat at where a stage ended, once its messages are here. */
async function focusStage(thread: string, stage: TaskStage): Promise<void> {
  await loadThread(thread);
  const message = messageOfStage(stage, data.get().messages[thread] ?? []);
  if (message) nav.set({ focus: `msg:${message}` });
}

/**
 * An entry of the owner's (an idea, an errand, a commitment): its project, state and dates; what waits on the owner;
 * what was asked and what must end up done; details and history folded.
 */
function EntrySummary({
  task,
  detail,
  onChange,
  onRetry,
}: {
  task: Task;
  detail: TaskDetail | undefined;
  onChange(part: Partial<TaskDetail>): void;
  onRetry(): void;
}) {
  const t = useT();
  const events = detail?.events;
  // A result is read once delivered: in review, or closed.
  const delivered = task.state !== "open" || task.status === "review";
  return (
    <div className="taskpanel__body">
      <div className="taskpanel__status">
        <ProjectChip task={task} />
        <TaskStatusLine task={task} events={events} sessions={detail?.sessions} deliveredAt={detail?.result?.at} />
        {task.kind === "commitment" && <CommitmentLine task={task} />}
      </div>
      <TaskNotice task={task} waiting={detail?.waiting} session={detail?.primary_session} />
      <TaskRequest task={task} detail={detail} onChange={onChange} />
      <TaskDates quiet task={task} events={events} sessions={detail?.sessions} />
      {detail && <TaskContactUpdates key={`contact-updates-${task.id}`} updates={detail.contact_updates} />}
      {delivered && detail && !detail.load_error && <TaskResult task={task} result={detail.result} events={events} />}
      {/* Most entries are only written down: who worked one shows once somebody did. */}
      {(detail?.load_error || Boolean(detail?.sessions.length)) && (
        <TaskSessions task={task} detail={detail} folded={delivered} onRetry={onRetry} />
      )}
      <div className="taskpanel__folds">
        <Disclosure title={t("taskPanel.details")} description={t("taskPanel.details.desc")}>
          <TaskDetails task={task} detail={detail} />
          {task.plan?.trim() && <TaskPlan plan={task.plan} />}
        </Disclosure>
        <TaskHistory task={task} events={events} />
      </div>
    </div>
  );
}

/** What the owner asked, in their words, and what must end up done; the work summary and its files fold under it. */
function TaskRequest({
  task,
  detail,
  onChange,
}: {
  task: Task;
  detail: TaskDetail | undefined;
  onChange(part: Partial<TaskDetail>): void;
}) {
  const t = useT();
  const files = detail?.attachments.length ?? 0;
  const asked = (detail?.original_requests ?? task.asked ?? []).length > 0;
  // An idea is a title and a line: what it must end up as is only asked for once it is there.
  const idea = listOf(task) === "ideas" && !task.goal && !asked;
  return (
    <div className="taskpanel__section">
      {!idea && (
        <h3 className="taskdetail__sectionhead">
          <Icons.Quote size={13} />
          {t("tasks.asked")}
        </h3>
      )}
      <TaskAsked
        key={`asked-${task.id}`}
        bare
        task={detail?.original_requests ? { ...task, asked: detail.original_requests } : task}
      />
      {!idea && <TaskGoalLine task={task} />}
      <details className="taskpanel__brief" open={!asked}>
        <summary>
          <Icons.ChevronRight size={12} className="taskpanel__briefchev" />
          {[
            t(idea ? "taskPanel.idea" : "tasks.description"),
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
              onChange={(files) => onChange({ attachments: files.map(({ id, ...a }) => ({ ...a, media_id: id })) })}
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
