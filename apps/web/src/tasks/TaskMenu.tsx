import type { Task } from "@apx/protocol";
import { Icons, type MenuEntry } from "@apx/ui";
import { closeTask, pauseTask, stopWaiting, updateTask } from "../data/tasks.ts";
import type { T } from "../i18n/index.ts";
import { activeNow, toApprove, weekMore } from "./taskWords.ts";

/**
 * All that is done by hand to a task of a list: open it, stop it or let it go on, how long it lasts, and delete it.
 * Open, a task has these in sight (TaskView.tsx).
 */
export function taskMenu(task: Task, o: { t: T; onOpen(): void; onDelete(): void }): MenuEntry[] {
  const { t } = o;
  const until = activeNow(task) ? task.active_until : undefined;
  const more = until && weekMore(until);
  const goes = task.state === "open" && !task.proposed;
  return [
    { label: t("tasks.menu.open"), icon: <Icons.PanelRight />, onSelect: o.onOpen },
    ...(toApprove(task)
      ? [
          {
            label: t("taskPanel.approve"),
            icon: <Icons.Check />,
            onSelect: () => void closeTask(task.id, "done"),
          },
        ]
      : []),
    ...(task.state === "open" && !task.proposed && task.awaits_owner
      ? [
          {
            label: t("tasks.notWaiting"),
            icon: <Icons.Hand />,
            onSelect: () => void stopWaiting(task.id),
          },
        ]
      : []),
    ...(goes
      ? [
          {
            label: t(task.paused_at ? "taskPanel.goOn" : "taskPanel.stop"),
            icon: task.paused_at ? <Icons.Play /> : <Icons.Square />,
            onSelect: () => void pauseTask(task.id, !task.paused_at),
          },
        ]
      : []),
    ...(more
      ? [
          {
            label: t("taskPanel.weekMore"),
            icon: <Icons.Clock />,
            onSelect: () => void updateTask(task.id, { active_until: more }),
          },
        ]
      : []),
    ...(until
      ? [
          {
            label: t("taskPanel.endNow"),
            icon: <Icons.Check />,
            onSelect: () => void updateTask(task.id, { active_until: new Date().toISOString() }),
          },
        ]
      : []),
    { type: "separator" as const },
    { label: t("tasks.delete"), icon: <Icons.Trash2 />, danger: true, onSelect: o.onDelete },
  ];
}
