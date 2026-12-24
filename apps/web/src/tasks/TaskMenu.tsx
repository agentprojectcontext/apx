import type { Task } from "@apx/protocol";
import { Icons, type MenuEntry } from "@apx/ui";
import { pauseTask, updateTask } from "../data/tasks.ts";
import type { T } from "../i18n/index.ts";
import { activeNow, weekMore } from "./taskWords.ts";

/** All that is done to a task by hand: see its work, stop it or let it go on, and delete it. The rest is asked for. */
export function taskMenu(
  task: Task,
  o: { t: T; onWork?: (() => void) | undefined; onOpen?: (() => void) | undefined; onDelete(): void },
): MenuEntry[] {
  const { t } = o;
  const until = activeNow(task) ? task.active_until : undefined;
  const more = until && weekMore(until);
  const goes = task.state === "open" && !task.proposed;
  return [
    ...(o.onOpen ? [{ label: t("tasks.menu.open"), icon: <Icons.PanelRight />, onSelect: o.onOpen }] : []),
    ...(o.onWork ? [{ label: t("taskPanel.seeWork"), icon: <Icons.Eye />, onSelect: o.onWork }] : []),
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
