import type { Task, Thread } from "@apx/protocol";
import {
  AgentAvatar,
  Button,
  Disclosure,
  EngineIcon,
  Icons,
  PickRow,
  Skeleton,
  Spinner,
  StatusIcon,
  type StepStatus,
  Tag,
} from "@apx/ui";
import { type ReactNode, useState } from "react";
import { formatNumber, shortWhen } from "../common/format.ts";
import { useEngineLabels } from "../common/useEngineLabel.ts";
import { blobOf } from "../data/identity.ts";
import { useData, useShownAgents } from "../data/state.ts";
import type { TaskDetail } from "../data/task-detail.ts";
import { useThreadPreview } from "../data/threadPreview.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { formatCompact } from "./compact.ts";
import { TaskWork } from "./TaskWork.tsx";

type SessionState = "working" | "waiting" | "queued" | "paused" | "done" | "failed" | "stopped";

/** How a session is going, as the owner reads it: the main session of an open task rests, it does not finish. */
function stateOf(chat: Thread, main: boolean, task: Task): SessionState {
  switch (chat.state) {
    case "submitted":
    case "working":
      return "working";
    case "input-required":
      return "waiting";
    case "queued":
      return "queued";
    case "failed":
      return "failed";
    case "canceled":
      return "stopped";
    default:
      if (main && task.state === "open") return task.awaits_owner ? "waiting" : "paused";
      return "done";
  }
}

const MARK: Record<SessionState, StepStatus | undefined> = {
  working: "running",
  waiting: undefined,
  queued: "pending",
  paused: "pending",
  done: "done",
  failed: "failed",
  stopped: "stopped",
};

/**
 * Everything the task was worked in, in one card: its main session (whose hat, how it is going, its last line) and,
 * under it, the other sessions it was worked in, each with its state; at the foot, what it all took and its consults.
 * With the result showing, the card folds into one row.
 */
export function TaskSessions({
  task,
  detail,
  folded,
  onRetry,
}: {
  task: Task;
  detail: TaskDetail | undefined;
  folded: boolean;
  onRetry: () => void;
}) {
  const t = useT();
  const live = useData((s) => s.threads);
  if (!detail) return <Skeleton width="100%" height={72} />;
  if (detail.load_error)
    return (
      <div role="alert" className="taskpanel__card taskpanel__error">
        <p>{t("tasks.sessionLoadError")}</p>
        <Button size="sm" variant="secondary" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      </div>
    );
  const main = detail.primary_session;
  const others = detail.sessions.filter((s) => s.id !== main?.id).reverse();
  const all = [...(main ? [main] : []), ...others].map((s) => live[s.id] ?? s);
  const tokens = detail.usage.reduce((n, u) => n + u.input + u.output, 0);
  const runs = detail.usage.reduce((n, u) => n + u.runs, 0);
  const usage = runs ? t("taskPanel.sessions.usage", { tokens: formatCompact(tokens), runs: formatNumber(runs) }) : "";
  const finished = others.filter((s) => stateOf(live[s.id] ?? s, false, task) === "done").length;
  const card = <SessionsCard task={task} main={main} others={others} consults={detail.consults} usage={usage} />;
  if (folded && all.length) {
    const working = all.filter((s) => stateOf(s, s.id === main?.id, task) === "working").length;
    return (
      <Disclosure
        className="taskpanel__fold"
        icon={<Icons.MessagesSquare size={14} />}
        title={t("taskPanel.sessions.fold", { count: all.length })}
        description={[
          working ? t("taskPanel.sessions.working", { count: working }) : t("taskPanel.sessions.allDone"),
          usage,
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        {card}
      </Disclosure>
    );
  }
  return (
    <section className="taskpanel__section" aria-label={t("taskPanel.sessions")}>
      <h3 className="taskdetail__sectionhead">
        <Icons.MessagesSquare size={13} />
        {t("taskPanel.sessions")}
        {others.length > 0 && (
          <span className="taskpanel__aside">
            {t("taskPanel.sessions.finished", { done: finished, n: others.length })}
          </span>
        )}
      </h3>
      {all.length || detail.consults.length ? (
        card
      ) : (
        <p className="taskwork__none">
          {t(
            task.state !== "open"
              ? "tasks.noSession"
              : task.proposed
                ? "taskPanel.sessions.proposed"
                : task.assignee
                  ? "tasks.sessionPending"
                  : "taskPanel.sessions.nobody",
          )}
        </p>
      )}
    </section>
  );
}

function SessionsCard({
  task,
  main,
  others,
  consults,
  usage,
}: {
  task: Task;
  main: Thread | undefined;
  others: Thread[];
  consults: Thread[];
  usage: string;
}) {
  const t = useT();
  const [asked, setAsked] = useState(false);
  return (
    <div className="taskpanel__card">
      {main && <MainSession task={task} session={main} />}
      {/* Its own sessions hang from the main one; until they exist as children, every other session lists here. */}
      {others.length > 0 && (
        <ul className={main ? "taskpanel__kids" : "taskpanel__kids taskpanel__kids--flat"}>
          {others.map((s) => (
            <li key={s.id}>
              <SessionRow task={task} session={s} />
            </li>
          ))}
        </ul>
      )}
      {(usage || consults.length > 0) && (
        <div className="taskpanel__cardfoot">
          <span>{usage}</span>
          {consults.length > 0 && (
            <Button size="sm" variant="ghost" aria-expanded={asked} onClick={() => setAsked((v) => !v)}>
              {t("tasks.consultations", { count: consults.length })}
            </Button>
          )}
        </div>
      )}
      {asked && (
        <div className="taskpanel__consults">
          <TaskWork task={task} sessions={[]} consults={consults} />
        </div>
      )}
    </div>
  );
}

/** Its hat: the agent (or the coding tool) the session works as. */
function useHat(session: Thread): { name: string; mark: ReactNode } {
  const agents = useShownAgents();
  const engineLabel = useEngineLabels();
  const agent = agents[session.agent_ids[0] ?? ""];
  if (session.engine)
    return { name: engineLabel(session.engine), mark: <EngineIcon engine={session.engine} tile size={18} /> };
  const name = agent?.name ?? session.agent_ids[0] ?? "";
  return { name, mark: <AgentAvatar name={name} blob={blobOf(agent)} size={28} animated={false} /> };
}

function MainSession({ task, session }: { task: Task; session: Thread }) {
  const t = useT();
  const chat = useData((s) => s.threads[session.id]) ?? session;
  const hat = useHat(chat);
  const state = stateOf(chat, true, task);
  return (
    <div className="taskpanel__main">
      {hat.mark}
      <div className="taskpanel__kidmain">
        <span className="taskpanel__kidtitle">
          {t("tasks.primarySession")}
          <HatTag name={hat.name} />
        </span>
        <StateLine state={state} chat={chat} />
      </div>
      <Button size="sm" variant={task.state === "open" ? "primary" : "secondary"} onClick={() => go.thread(chat.id)}>
        {t("taskPanel.sessions.open")}
      </Button>
    </div>
  );
}

function SessionRow({ task, session }: { task: Task; session: Thread }) {
  const chat = useData((s) => s.threads[session.id]) ?? session;
  const hat = useHat(chat);
  const state = stateOf(chat, false, task);
  const title = chat.title.trim() || hat.name;
  const consult = chat.kind === "a2a";
  return (
    <PickRow
      className="taskpanel__kid"
      leading={<StateMark state={state} />}
      title={
        <span className="taskpanel__kidtitle">
          {title}
          {title !== hat.name && <HatTag name={hat.name} />}
        </span>
      }
      description={<StateLine state={state} chat={chat} />}
      trailing={<Icons.ChevronRight size={14} />}
      onClick={() => (consult ? go.subthread(chat.id) : go.thread(chat.id))}
    />
  );
}

/** A hat icon is not in the set yet: the crown stands for it. */
function HatTag({ name }: { name: string }) {
  const t = useT();
  if (!name) return null;
  return (
    <Tag icon={<Icons.Crown size={11} aria-label={t("taskPanel.hat")} />} className="taskpanel__hat">
      {name}
    </Tag>
  );
}

function StateMark({ state }: { state: SessionState }) {
  const mark = MARK[state];
  if (!mark) return <Icons.MessageSquare size={14} className="taskpanel__waitmark" />;
  return <StatusIcon status={mark} size={14} />;
}

const STATE_KEY: Record<SessionState, MessageKey> = {
  working: "taskPanel.session.working",
  waiting: "taskPanel.session.waiting",
  queued: "taskPanel.session.queued",
  paused: "taskPanel.session.paused",
  done: "taskPanel.session.done",
  failed: "taskPanel.session.failed",
  stopped: "taskPanel.session.stopped",
};

/** Its state and the last thing it said, in one line. */
function StateLine({ state, chat }: { state: SessionState; chat: Thread }) {
  const t = useT();
  const said = useThreadPreview(chat).replace(/\s+/g, " ").trim();
  const head =
    state === "done"
      ? t(STATE_KEY.done, { when: shortWhen(chat.updated_at) })
      : state === "waiting"
        ? `${t(STATE_KEY.waiting)} · ${shortWhen(chat.updated_at)}`
        : t(STATE_KEY[state]);
  const tone = state === "waiting" ? " is-warning" : state === "failed" ? " is-danger" : "";
  return (
    <span className={`taskpanel__kidline${tone}`}>
      {state === "working" && <Spinner size={11} />}
      {state === "waiting" || !said ? head : `${head} · ${said}`}
    </span>
  );
}
