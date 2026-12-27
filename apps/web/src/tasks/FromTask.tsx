import "./task-progress.css";
import type { Thread } from "@apx/protocol";
import { Button, Icons } from "@apx/ui";
import { useEffect } from "react";
import { ensureTask, useTasks } from "../data/tasks.ts";
import { usePack, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { TaskTile } from "./TaskTile.tsx";

/** On top of the chat the owner took from a task: the way back to it, and how it was left. */
export function FromTask({ thread }: { thread: Thread }) {
  const ready = usePack("taskPanel");
  const t = useT();
  const id = thread.from_task ?? "";
  const task = useTasks((s) => s.tasks[id]);
  useEffect(() => ensureTask(id), [id]);
  if (!ready || !task) return null;
  const left = task.state !== "open" ? "taskPanel.take.ended" : task.paused_at ? "taskPanel.take.left" : undefined;
  return (
    <div className="fromtask">
      <Button
        variant="secondary"
        className="fromtask__chip"
        leadingIcon={<TaskTile task={task} size={26} />}
        trailingIcon={<Icons.ChevronRight size={14} />}
        onClick={() => go.inboxTask(id)}
      >
        {t("taskPanel.take.from", { title: task.title })}
      </Button>
      {left && <p>{t(left)}</p>}
    </div>
  );
}

/** A task's chat nobody wrote in yet: who is there. */
export function TaskBlank({ thread }: { thread: Thread }) {
  const ready = usePack("taskPanel");
  const t = useT();
  const task = useTasks((s) => s.tasks[thread.about_task ?? thread.task_id ?? ""]);
  if (!ready || !task) return null;
  return (
    <p className="taskblank">
      {t(task.proposed && task.state === "open" ? "taskPanel.blank.proposal" : "taskPanel.blank")}
    </p>
  );
}
