import type { Task, Thread } from "@apx/protocol";
import { AgentAvatar, EngineIcon, Icons, Skeleton, Spinner, Tooltip } from "@apx/ui";
import { shortWhen } from "../common/format.ts";
import { useEngineLabels } from "../common/useEngineLabel.ts";
import { blobOf, isWorking } from "../data/identity.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";

/**
 * Everything a task was worked in, newest first: the chats of the agents that took it, and the consults of the
 * teammates asked on it. Who, how it is going, and a way into each (it opens in the inbox).
 */
export function TaskWork({
  task,
  sessions,
  consults = [],
}: {
  task: Task;
  sessions: Thread[] | undefined;
  consults?: Thread[] | undefined;
}) {
  const t = useT();
  const engineLabel = useEngineLabels();
  const agents = useShownAgents();
  const live = useData((s) => s.threads);
  if (!sessions) return <Skeleton width={180} />;
  if (!sessions.length && !consults.length)
    return <span className="taskwork__none">{t(task.assignee ? "tasks.work.notYet" : "tasks.work.none")}</span>;
  const all = [...sessions, ...consults].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return (
    <div className="taskwork">
      {all.map((s) => {
        const chat = live[s.id] ?? s;
        const agent = agents[s.agent_ids[0] ?? ""];
        // An engine session is the engine's (Claude Code, Codex), not the agent's that opened it.
        const name = s.engine ? engineLabel(s.engine) : (agent?.name ?? s.agent_ids[0] ?? "");
        const consult = s.kind === "a2a";
        return (
          <Tooltip key={s.id} content={t(consult ? "tasks.work.openConsult" : "tasks.work.open", { name })}>
            <button
              type="button"
              className="taskwork__chat"
              onClick={() => (consult ? go.subthread(s.id) : go.thread(s.id))}
            >
              {s.engine ? (
                <EngineIcon engine={s.engine} tile size={18} />
              ) : (
                <AgentAvatar name={name} blob={blobOf(agent)} size={18} animated={false} />
              )}
              <span className="taskwork__name">{name}</span>
              {consult && <span className="taskwork__kind">{t("tasks.work.consult")}</span>}
              <span className="taskwork__state">
                {isWorking(chat.state) ? (
                  <>
                    <Spinner size={11} />
                    {t("tasks.work.working")}
                  </>
                ) : (
                  shortWhen(chat.updated_at)
                )}
              </span>
              <Icons.ChevronRight size={13} className="taskwork__go" />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** The tasks under this one (an agent working it made them), each opening as a task. */
export function TaskSubtasks({ subtasks }: { subtasks: Task[] }) {
  const t = useT();
  const agents = useShownAgents();
  const live = useTasks((s) => s.tasks);
  return (
    <div className="taskwork">
      {subtasks.map((st) => {
        const task = live[st.id] ?? st;
        const agent = agents[task.hat ?? task.assignee ?? ""];
        const name = agent?.name ?? task.assignee ?? t("tasks.nobody");
        return (
          <Tooltip key={task.id} content={t("tasks.subtask.open", { title: task.title })}>
            <button type="button" className="taskwork__chat" onClick={() => go.task(task.id)}>
              {task.state === "done" ? (
                <Icons.Check size={13} className="taskwork__go" />
              ) : task.state === "dropped" ? (
                <Icons.X size={13} className="taskwork__go" />
              ) : task.assignee ? (
                <AgentAvatar name={name} blob={blobOf(agent)} size={18} animated={false} />
              ) : (
                <Icons.CircleDashed size={13} className="taskwork__go" />
              )}
              <span className={`taskwork__title${task.state === "dropped" ? " is-dropped" : ""}`}>{task.title}</span>
              <span className="taskwork__state">
                {task.state === "open" ? name : t(task.state === "done" ? "tasks.markDone" : "tasks.dropped")}
              </span>
              <Icons.ChevronRight size={13} className="taskwork__go" />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** The task this one is a subtask of, opening it. */
export function TaskParent({ id }: { id: string }) {
  const t = useT();
  const parent = useTasks((s) => s.tasks[id]);
  const title = parent?.title ?? id;
  return (
    <Tooltip content={t("tasks.subtask.open", { title })}>
      <button type="button" className="taskwork__chat" onClick={() => go.task(id)}>
        <Icons.ListChecks size={13} className="taskwork__go" />
        <span className="taskwork__title">{title}</span>
        <Icons.ChevronRight size={13} className="taskwork__go" />
      </button>
    </Tooltip>
  );
}
