import type { Task } from "../hooks/useWorkspace";
import type { IconName } from "../ui/Icon";
import { IconTile } from "../ui/kit";
import { TASK_LOOK } from "./taskLook";

/** What a task is about, at a glance. */
export function TaskTile({ task, size = 40 }: { task: Task; size?: number }) {
  const looks: Partial<Record<string, readonly [IconName, Parameters<typeof IconTile>[0]["tone"]]>> = TASK_LOOK;
  const [icon, tone] = looks[task.icon ?? "list"] ?? TASK_LOOK.list;
  return <IconTile icon={icon} tone={tone} size={size} />;
}
