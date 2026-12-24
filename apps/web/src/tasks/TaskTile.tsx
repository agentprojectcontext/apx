import "./task-tile.css";
import type { Task } from "@apx/protocol";
import { Icons } from "@apx/ui";
import { TASK_LOOK } from "./taskLook.ts";

/** What a task is about, at a glance. */
export function TaskTile({ task, size = 40 }: { task: Task; size?: number }) {
  const [name, tone] = TASK_LOOK[task.icon ?? "list"] ?? TASK_LOOK.list;
  const Icon = Icons[name];
  return (
    <span className={`tasktile apx-tone--${tone}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.48)} />
    </span>
  );
}
