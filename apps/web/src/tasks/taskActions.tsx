import type { Task } from "@apx/protocol";
import { Icons, type MenuEntry } from "@apx/ui";
import { notify } from "../data/notices.ts";
import type { T } from "../i18n/index.ts";

/** Copies a task's id, or a line naming it that an agent understands, to paste in another chat. */
export function copyItems(task: Task, t: T): MenuEntry[] {
  const copy = (text: string, done: string) =>
    void navigator.clipboard.writeText(text).then(
      () => notify(done, "info"),
      () => {},
    );
  return [
    { label: t("tasks.menu.copyId"), icon: <Icons.Hash />, onSelect: () => copy(task.id, t("tasks.copiedId")) },
    {
      label: t("tasks.menu.copyRef"),
      icon: <Icons.Copy />,
      onSelect: () => copy(t("tasks.ref", { title: task.title, id: task.id }), t("tasks.copiedRef")),
    },
  ];
}
