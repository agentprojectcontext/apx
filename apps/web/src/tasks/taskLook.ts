import type { TaskIcon } from "@apx/protocol";

/** The icon and tone a task's tile has, by what its agent said it is about. */
export const TASK_LOOK = {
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
} as const satisfies Record<TaskIcon, readonly [string, string]>;
