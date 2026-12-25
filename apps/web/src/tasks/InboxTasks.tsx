import "../styles/screens.css";
import "./task-progress.css";
import type { Task } from "@apx/protocol";
import { Button, EmptyState, Icons } from "@apx/ui";
import { useEffect, useMemo, useState } from "react";
import { projectName } from "../data/identity.ts";
import { usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { ensureTask, loadTasks, tasksLoaded, useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go, useNav } from "../shell/nav.ts";
import { DeleteTask } from "./TaskForms.tsx";
import { TaskPanel } from "./TaskPanel.tsx";
import { TaskRow } from "./TaskRow.tsx";
import { sortLists } from "./taskLists.ts";

/** The Inbox's Tasks tab: the ones agents are on, what waits for the owner first. */
export function InboxTasks({ tasks, words }: { tasks: Task[]; words: string }) {
  const t = useT();
  const ready = useTasks((s) => s.ready);
  const projects = useData((s) => s.projects);
  const open = useNav((s) => s.inboxTaskId);
  const slim = usePrefs((s) => s.inboxSlim);
  const [deleting, setDeleting] = useState<Task>();
  useEffect(() => {
    if (!tasksLoaded()) void loadTasks();
  }, []);
  const shown = useMemo(() => sortLists(tasks, undefined, words.trim()).shown.tasks, [tasks, words]);
  if (ready && !shown.length)
    return (
      <EmptyState
        icon={words.trim() ? <Icons.Search /> : <Icons.ListChecks />}
        title={t(words.trim() ? "taskPanel.none" : "taskPanel.inboxEmpty")}
      />
    );
  return (
    <>
      <ul className="tasklist" aria-label={t("nav.tasks")}>
        {shown.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            project={task.project_id ? projectName(projects, task.project_id) : undefined}
            selected={task.id === open}
            tile={slim ? 28 : 40}
            onOpen={() => go.inboxTask(task.id)}
            onDelete={() => setDeleting(task)}
            // Only an idea has that action, and none is listed here.
            onConvert={() => undefined}
          />
        ))}
      </ul>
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
    // With the list in sight there is nothing to close.
    return <TaskPanel key={id} task={task} page onClose={() => compact && go.showList()} />;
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
