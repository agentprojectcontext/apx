import type { Task, TaskIcon } from "@apx/protocol";
import { Icons } from "@apx/ui";

const LOOK: Record<TaskIcon, [keyof typeof Icons, string]> = {
  list: ["ListChecks", "neutral"],
  image: ["Image", "violet"],
  box: ["Gift", "warning"],
  mail: ["Mail", "info"],
  chart: ["Gauge", "brand"],
  calendar: ["Calendar", "neutral"],
  code: ["Code", "info"],
  search: ["Search", "brand"],
  document: ["FileText", "info"],
  money: ["Tag", "brand"],
  people: ["Users", "violet"],
  travel: ["MapPin", "warning"],
  home: ["House", "warning"],
  cart: ["Store", "violet"],
  phone: ["Phone", "brand"],
  globe: ["Globe", "info"],
};

/** What a task is about, at a glance. */
export function TaskTile({ task, size = 40 }: { task: Task; size?: number }) {
  const [name, tone] = LOOK[task.icon ?? "list"] ?? LOOK.list;
  const Icon = Icons[name];
  return (
    <span className={`tasktile apx-tone--${tone}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.48)} />
    </span>
  );
}
