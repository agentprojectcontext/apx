import type { Task } from "@apx/protocol";
import { Icons, type MenuEntry } from "@apx/ui";
import type { ReactNode } from "react";
import { takeToChat } from "../data/taskChat.ts";
import { closeTask, pauseTask, settleTask, stopWaiting, updateTask } from "../data/tasks.ts";
import type { MessageKey, T } from "../i18n/index.ts";
import { agentKeeps } from "./taskLists.ts";
import { type ActName, actsOf, weekMore } from "./taskStands.ts";

/** Something the owner does to a task by hand: it leaves it in another state. */
export type TaskAct = {
  label: string;
  icon: ReactNode;
  onSelect(): void;
  danger?: boolean;
  leads?: boolean;
};

const WORDS: Record<ActName, [MessageKey, ReactNode]> = {
  reopen: ["tasks.reopen", <Icons.RotateCcw key="i" />],
  accept: ["tasks.accept", <Icons.Check key="i" />],
  keepIdea: ["tasks.proposal.save", <Icons.Check key="i" />],
  start: ["taskPanel.start", <Icons.Play key="i" />],
  startNow: ["taskPanel.startNow", <Icons.Play key="i" />],
  resume: ["taskPanel.goOn", <Icons.Play key="i" />],
  stop: ["taskPanel.stop", <Icons.Square key="i" />],
  approve: ["taskPanel.approve", <Icons.Check key="i" />],
  notWaiting: ["tasks.notWaiting", <Icons.Hand key="i" />],
  weekMore: ["taskPanel.weekMore", <Icons.Clock key="i" />],
  endNow: ["taskPanel.endNow", <Icons.Check key="i" />],
  markDone: ["taskPanel.markDone", <Icons.Check key="i" />],
  did: ["taskPanel.done", <Icons.Check key="i" />],
  kept: ["tasks.kept", <Icons.Check key="i" />],
  missed: ["tasks.missed", <Icons.X key="i" />],
  release: ["tasks.release", <Icons.X key="i" />],
  drop: ["tasks.drop", <Icons.X key="i" />],
};

/** What the owner can do to a task now (actsOf), ready to press. `onStart`: who does it is asked first. */
export function taskActs(task: Task, { t, onStart }: { t: T; onStart(): void }): TaskAct[] {
  const does: Record<ActName, () => unknown> = {
    reopen: () => closeTask(task.id, "open"),
    accept: onStart,
    keepIdea: onStart,
    start: () => (agentKeeps(task) ? pauseTask(task.id, false) : onStart()),
    startNow: () => pauseTask(task.id, false),
    resume: () => pauseTask(task.id, false),
    stop: () => pauseTask(task.id, true),
    approve: () => closeTask(task.id, "done"),
    notWaiting: () => stopWaiting(task.id),
    weekMore: () => updateTask(task.id, { active_until: weekMore(task.active_until ?? "") }),
    endNow: () => updateTask(task.id, { active_until: new Date().toISOString() }),
    markDone: () => closeTask(task.id, "done"),
    did: () => closeTask(task.id, "done"),
    kept: () => settleTask(task.id, "kept"),
    missed: () => settleTask(task.id, "missed"),
    release: () => settleTask(task.id, "dropped"),
    drop: () => closeTask(task.id, "dropped"),
  };
  return actsOf(task).map(({ act, leads }) => {
    const [label, icon] = WORDS[act];
    return {
      label: t(label),
      icon,
      onSelect: () => void does[act](),
      ...(leads ? { leads } : {}),
      ...(act === "drop" ? { danger: true } : {}),
    };
  });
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
