import type { Task, Thread } from "@apx/protocol";
import { Icons, type MenuEntry } from "@apx/ui";
import { pauseTask } from "../data/tasks.ts";
import type { T } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";

/** All that is done to a task by hand: see its work, stop it or let it go on, and delete it. The rest is asked for. */
export function taskMenu(
  task: Task,
  o: { t: T; work?: Thread | undefined; onOpen?: (() => void) | undefined; onDelete(): void },
): MenuEntry[] {
  const { t, work } = o;
  const goes = task.state === "open" && !task.proposed;
  return [
    ...(o.onOpen ? [{ label: t("tasks.menu.open"), icon: <Icons.PanelRight />, onSelect: o.onOpen }] : []),
    ...(work ? [{ label: t("taskPanel.seeWork"), icon: <Icons.Eye />, onSelect: () => go.thread(work.id) }] : []),
    ...(goes
      ? [
          {
            label: t(task.paused_at ? "taskPanel.goOn" : "taskPanel.stop"),
            icon: task.paused_at ? <Icons.Play /> : <Icons.Square />,
            onSelect: () => void pauseTask(task.id, !task.paused_at),
          },
        ]
      : []),
    { type: "separator" as const },
    { label: t("tasks.delete"), icon: <Icons.Trash2 />, danger: true, onSelect: o.onDelete },
  ];
}
