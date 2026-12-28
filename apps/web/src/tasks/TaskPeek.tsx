import "../styles/screens.css";
import { useEffect } from "react";
import { ensureTask, useTasks } from "../data/tasks.ts";
import { nav, useNav } from "../shell/nav.ts";
import { TaskPanel } from "./TaskPanel.tsx";

/** The task opened from a chat, over that chat: the owner reads and answers it without leaving where they were. */
export function TaskPeek() {
  const id = useNav((s) => s.peekTaskId);
  const task = useTasks((s) => (id ? s.tasks[id] : undefined));
  useEffect(() => {
    if (id) ensureTask(id);
  }, [id]);
  if (!id || !task) return null;
  return <TaskPanel key={task.id} task={task} peek onClose={() => nav.set({ peekTaskId: undefined })} />;
}
