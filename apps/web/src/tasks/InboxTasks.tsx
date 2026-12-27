import "../styles/screens.css";
import "./task-progress.css";
import type { Task } from "@apx/protocol";
import { Button, EmptyState, Icons } from "@apx/ui";
import { useEffect, useMemo, useState } from "react";
import { projectName } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { ensureTask, loadTasks, tasksLoaded, useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { taskOfChat } from "../inbox/listTab.ts";
import { go, useNav } from "../shell/nav.ts";
import { DeleteTask } from "./TaskForms.tsx";
import { TaskPanel } from "./TaskPanel.tsx";
import { TaskRow } from "./TaskRow.tsx";
import { STAND_NAME } from "./TasksBar.tsx";
import { byStand, sortLists } from "./taskLists.ts";

/** The Inbox's Tasks tab: the ones agents are on, what waits for the owner first. */
export function InboxTasks({ tasks, words }: { tasks: Task[]; words: string }) {
  const t = useT();
  const ready = useTasks((s) => s.ready);
  const projects = useData((s) => s.projects);
  // Its summary or its chat: the same task is open.
  const chat = useNav((s) => s.threadId);
  const summary = useNav((s) => s.inboxTaskId);
  const open = useData((s) => summary ?? taskOfChat(s.threads, chat));
  const [deleting, setDeleting] = useState<Task>();
  useEffect(() => {
    if (!tasksLoaded()) void loadTasks();
  }, []);
  const groups = useMemo(() => byStand(sortLists(tasks, undefined, words.trim()).shown.tasks), [tasks, words]);
  if (ready && !groups.length)
    return (
      <EmptyState
        icon={words.trim() ? <Icons.Search /> : <Icons.ListChecks />}
        title={t(words.trim() ? "taskPanel.none" : "taskPanel.inboxEmpty")}
      />
    );
  return (
    <>
      {groups.map((g) => (
        <section key={g.stand} aria-label={t(STAND_NAME[g.stand])}>
          <h2 className="tasklist__head">{t(STAND_NAME[g.stand])}</h2>
          <ul className="tasklist">
            {g.tasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                project={task.project_id ? projectName(projects, task.project_id) : undefined}
                selected={task.id === open}
                stacked
                onOpen={() => go.inboxTask(task.id)}
                onDelete={() => setDeleting(task)}
                // Only an idea asks who does it, and none is listed here.
                onStart={() => undefined}
              />
            ))}
          </ul>
        </section>
      ))}
      {deleting && <DeleteTask task={deleting} onClose={() => setDeleting(undefined)} />}
    </>
  );
}

/** The task picked there, in the chat's place: how it goes, what it needs, and a box to write about it. */
export function InboxTask({ id, compact }: { id: string; compact: boolean }) {
  const t = useT();
  const task = useTasks((s) => s.tasks[id]);
  const ready = useTasks((s) => s.ready);
  useEffect(() => ensureTask(id), [id]);
  if (task)
    return (
      <TaskPanel
        key={id}
        task={task}
        page
        // With the list in sight there is nothing to close.
        onClose={() => compact && go.showList()}
        back={compact ? { label: t("taskPanel.toList"), onClick: go.showList } : undefined}
      />
    );
  return (
    <section className="chat" aria-busy={!ready}>
      {ready && (
        <EmptyState
          size="lg"
          icon={<Icons.ListChecks />}
          title={t("taskPanel.pick")}
          // At phone width the list is not in sight.
          action={
            compact && (
              <Button size="sm" variant="secondary" onClick={go.showList}>
                {t("taskPanel.toList")}
              </Button>
            )
          }
        />
      )}
    </section>
  );
}
