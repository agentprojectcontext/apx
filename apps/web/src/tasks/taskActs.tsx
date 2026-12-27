import type { Task } from "@apx/protocol";
import { restOf } from "@apx/protocol/task-talk";
import { Icons, type MenuEntry } from "@apx/ui";
import type { ReactNode } from "react";
import { takeToChat } from "../data/taskChat.ts";
import { closeTask, pauseTask, settleTask, stopWaiting, updateTask } from "../data/tasks.ts";
import type { T } from "../i18n/index.ts";
import { agentKeeps } from "./taskLists.ts";
import { activeNow, askedByPerson, toApprove, weekMore } from "./taskWords.ts";

/** Something the owner does to a task by hand: it leaves it in another state. */
export type TaskAct = {
  label: string;
  icon: ReactNode;
  onSelect(): void;
  danger?: boolean;
  /** The step it asks for now, shown filled; the rest are there when wanted. */
  leads?: boolean;
};

/**
 * What the owner can do to a task now, the likeliest first: that one is its button wherever the task shows, and all of
 * them open from its state (DECISIONS.md#d-355). `onStart`: who does it is asked first (an idea, a proposal).
 */
export function taskActs(task: Task, { t, onStart }: { t: T; onStart(): void }): TaskAct[] {
  const done = (label: string, leads = false): TaskAct => ({
    label,
    icon: <Icons.Check />,
    leads,
    onSelect: () => void closeTask(task.id, "done"),
  });
  const drop: TaskAct = {
    label: t("tasks.drop"),
    icon: <Icons.X />,
    danger: true,
    onSelect: () => void closeTask(task.id, "dropped"),
  };
  if (task.state !== "open")
    return [{ label: t("tasks.reopen"), icon: <Icons.RotateCcw />, onSelect: () => void closeTask(task.id, "open") }];
  if (task.proposed)
    return [
      {
        label: t(task.proposal_intent === "capture" ? "tasks.proposal.save" : "tasks.accept"),
        icon: <Icons.Check />,
        leads: true,
        onSelect: onStart,
      },
      drop,
    ];
  const start: TaskAct = { label: t("taskPanel.start"), icon: <Icons.Play />, leads: true, onSelect: onStart };
  if (task.kind === "commitment")
    return [
      ...(askedByPerson(task) ? [start] : []),
      { ...done(t("tasks.kept"), !askedByPerson(task)), onSelect: () => void settleTask(task.id, "kept") },
      { label: t("tasks.missed"), icon: <Icons.X />, onSelect: () => void settleTask(task.id, "missed") },
      { ...drop, label: t("tasks.release"), onSelect: () => void settleTask(task.id, "dropped") },
    ];
  if (!agentKeeps(task))
    return task.kind === "errand"
      ? [done(t("taskPanel.done"), true), drop]
      : [start, done(t("taskPanel.markDone")), drop];
  const rest = restOf(task);
  const until = activeNow(task) ? task.active_until : undefined;
  const more = until && weekMore(until);
  const hold: TaskAct = {
    label: t("taskPanel.stop"),
    icon: <Icons.Square />,
    onSelect: () => void pauseTask(task.id, true),
  };
  const go: TaskAct = {
    label: t(rest === "later" ? "taskPanel.startNow" : rest === "unbegun" ? "taskPanel.start" : "taskPanel.goOn"),
    icon: <Icons.Play />,
    leads: true,
    onSelect: () => void pauseTask(task.id, false),
  };
  const approve = !rest && toApprove(task);
  return [
    ...(approve ? [done(t("taskPanel.approve"), true)] : []),
    rest ? go : hold,
    ...(!rest && task.awaits_owner
      ? [{ label: t("tasks.notWaiting"), icon: <Icons.Hand />, onSelect: () => void stopWaiting(task.id) }]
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
      : approve
        ? []
        : [done(t("taskPanel.markDone"))]),
    drop,
  ];
}

const entry = ({ leads: _, ...act }: TaskAct): MenuEntry => act;

/** The same, as a menu. */
export const actEntries = (acts: readonly TaskAct[]): MenuEntry[] => acts.map(entry);

/** All that is done to a task from its row in a list: open it, change its state, delete it. */
export const rowMenu = (acts: readonly TaskAct[], o: { t: T; onOpen(): void; onDelete(): void }): MenuEntry[] => [
  { label: o.t("tasks.menu.open"), icon: <Icons.PanelRight />, onSelect: o.onOpen },
  { type: "separator" },
  ...actEntries(acts),
  { type: "separator" },
  { label: o.t("tasks.delete"), icon: <Icons.Trash2 />, danger: true, onSelect: o.onDelete },
];

/** The owner goes on with the task themselves, in a chat of theirs: it stops an open one, and says so. */
export const looseEntry = (task: Task, t: T): MenuEntry => ({
  label: t("taskPanel.loose"),
  description: t(task.state === "open" && !task.paused_at ? "taskPanel.loose.stops" : "taskPanel.loose.ended"),
  icon: <Icons.MessageSquare />,
  onSelect: () => void takeToChat(task.id),
});
