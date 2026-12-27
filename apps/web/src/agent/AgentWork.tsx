// An agent's own tasks and chats, listed in its card: what it has in hand and where it spoke, never everybody's.
import "../tasks/task-progress.css";
import type { Agent, Result, Task } from "@apx/protocol";
import { EmptyState, Icons, PickRow } from "@apx/ui";
import { useEffect, useState } from "react";
import { shortWhen } from "../common/format.ts";
import { ListPending } from "../common/ListPending.tsx";
import { projectName } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { loadTasks, useTasks } from "../data/tasks.ts";
import { agentChats } from "../data/team.ts";
import { usePack, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { DeleteTask } from "../tasks/TaskForms.tsx";
import { TaskRow } from "../tasks/TaskRow.tsx";
import { agentKeeps } from "../tasks/taskLists.ts";

type Chats = Result<"runs.chats">["chats"];

/** The chats an agent spoke in; `undefined` until they are read. */
export function useAgentChats(agent: string) {
  const [chats, setChats] = useState<Chats>();
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another try reads them again
  useEffect(() => {
    let live = true;
    setFailed(false);
    agentChats(agent)
      .then((c) => live && setChats(c))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [agent, tries]);
  return { chats, failed, retry: () => setTries((n) => n + 1) };
}

export function AgentChats({ agent }: { agent: Agent }) {
  const t = useT();
  const { chats, failed, retry } = useAgentChats(agent.id);
  if (!chats) return <ListPending failed={failed} onRetry={retry} />;
  if (!chats.length)
    return (
      <EmptyState icon={<Icons.MessageCircle />} title={t("card.chats.empty")}>
        {t("card.chats.emptyBody", { name: agent.name })}
      </EmptyState>
    );
  return (
    <div>
      {chats.map((c) => (
        <PickRow
          key={c.id}
          title={c.title}
          trailing={<time dateTime={c.at}>{shortWhen(c.at)}</time>}
          onClick={() => go.inboxThread(c.id)}
        />
      ))}
    </div>
  );
}

/** What it has in hand, the latest to move first; then what it finished. */
export const tasksOf = (tasks: Readonly<Record<string, Task>>, agent: string): Task[] =>
  Object.values(tasks)
    .filter((x) => x.assignee === agent && agentKeeps(x))
    .sort(
      (a, b) => Number(b.state === "open") - Number(a.state === "open") || (a.activity_at < b.activity_at ? 1 : -1),
    );

export function AgentTasks({ agent }: { agent: Agent }) {
  const t = useT();
  const packed = usePack("taskPanel");
  const ready = useTasks((s) => s.ready);
  const tasks = tasksOf(
    useTasks((s) => s.tasks),
    agent.id,
  );
  const projects = useData((s) => s.projects);
  const [deleting, setDeleting] = useState<Task>();
  if (!packed || !ready) return <ListPending failed={false} onRetry={() => void loadTasks()} />;
  if (!tasks.length)
    return (
      <EmptyState icon={<Icons.ListChecks />} title={t("card.tasks.empty")}>
        {t("card.tasks.emptyBody", { name: agent.name })}
      </EmptyState>
    );
  return (
    <>
      <ul className="tasklist" aria-label={t("card.page.tasks")}>
        {tasks.map((task) => (
          <TaskRow
            key={task.id}
            stacked
            task={task}
            project={
              task.project_id && task.project_id !== agent.project_id
                ? projectName(projects, task.project_id)
                : undefined
            }
            selected={false}
            onOpen={() => go.task(task.id)}
            onDelete={() => setDeleting(task)}
            onStart={() => go.task(task.id)}
          />
        ))}
      </ul>
      {deleting && <DeleteTask task={deleting} onClose={() => setDeleting(undefined)} />}
    </>
  );
}
