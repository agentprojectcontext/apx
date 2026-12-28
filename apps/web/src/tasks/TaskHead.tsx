import "./task-head.css";
import type { Task, Thread } from "@apx/protocol";
import { Button, IconButton, Icons, Menu, type MenuEntry, SegmentedControl } from "@apx/ui";
import { type ReactNode, useState } from "react";
import { shortWhen } from "../common/format.ts";
import { useEngineLabels } from "../common/useEngineLabel.ts";
import { useShownAgents } from "../data/state.ts";
import { useSaid } from "../data/threadPreview.ts";
import { useT } from "../i18n/index.ts";
import { ThreadAvatar } from "../inbox/ThreadAvatar.tsx";
import { AcceptProposals } from "./AcceptProposals.tsx";
import { DeleteTask } from "./TaskForms.tsx";
import { TaskTile } from "./TaskTile.tsx";
import { copyItems } from "./taskActions.tsx";
import { actEntries, looseEntry, taskActs } from "./taskActs.tsx";
import { stateOf } from "./taskWords.ts";

export type TaskViewName = "summary" | "chat";

/**
 * The top of a task wherever it is open: its name, its two views, how it stands with all that changes it, and what it
 * asks for now. It is the same over its summary and over its chat, so going from one to the other never leaves the task
 * (DECISIONS.md#d-355).
 */
export function TaskHead({
  task,
  view,
  onView,
  title,
  back,
  chats,
  worked,
  children,
  onClose,
}: {
  task: Task;
  view: TaskViewName;
  onView(view: TaskViewName): void;
  /** In place of the name alone: an entry's is edited there. */
  title?: ReactNode;
  back?: { label: string; onClick(): void } | undefined;
  /** Which of its chats is on screen, when it has several. */
  chats?: ReactNode;
  /** Something was done on it, so it can go on in a chat of the owner's. */
  worked: boolean;
  /** What the place adds at the end: open it larger, the chat's tools. */
  children?: ReactNode;
  onClose?: (() => void) | undefined;
}) {
  const t = useT();
  const [asking, setAsking] = useState<"start" | "delete">();
  const { word, tone } = stateOf(task, t);
  const acts = taskActs(task, { t, onStart: () => setAsking("start") });
  const main = acts[0];
  const more: MenuEntry[] = [
    ...(worked ? [looseEntry(task, t)] : []),
    ...copyItems(task, t),
    { type: "separator" },
    { label: t("tasks.delete"), icon: <Icons.Trash2 />, danger: true, onSelect: () => setAsking("delete") },
  ];
  return (
    <header className="taskhead">
      <div className="taskhead__row">
        {back && (
          <IconButton size="sm" label={back.label} icon={<Icons.ArrowLeft size={14} />} onClick={back.onClick} />
        )}
        <TaskTile task={task} size={30} />
        <h2 className="taskhead__title">{title ?? task.title}</h2>
        {children}
        <Menu
          align="end"
          trigger={<IconButton size="sm" label={t("common.more")} icon={<Icons.Ellipsis size={14} />} />}
          items={more}
        />
        {onClose && <IconButton size="sm" label={t("common.close")} icon={<Icons.X size={14} />} onClick={onClose} />}
      </div>
      <div className="taskhead__row taskhead__row--state">
        <SegmentedControl
          size="sm"
          label={t("taskPanel.views")}
          value={view}
          options={[
            { value: "summary", label: t("taskPanel.views.summary") },
            { value: "chat", label: t("taskPanel.views.chat") },
          ]}
          onValueChange={(v) => v !== view && onView(v as TaskViewName)}
        />
        {chats}
        <span className="taskhead__acts">
          <Menu
            align="end"
            trigger={
              <Button
                size="sm"
                variant="ghost"
                className={`taskstate apx-tone--${tone}`}
                aria-label={t("taskPanel.state.change", { state: word })}
                trailingIcon={<Icons.ChevronDown size={12} />}
              >
                {word}
              </Button>
            }
            items={actEntries(acts)}
          />
          {main && (
            <Button
              size="sm"
              variant={main.leads ? "primary" : "secondary"}
              leadingIcon={<span className="taskhead__icon">{main.icon}</span>}
              onClick={main.onSelect}
            >
              {main.label}
            </Button>
          )}
        </span>
      </div>
      {asking === "start" && <AcceptProposals tasks={[task]} onClose={() => setAsking(undefined)} />}
      {asking === "delete" && <DeleteTask task={task} onClose={() => setAsking(undefined)} />}
    </header>
  );
}

/** Which of a task's chats is open, and the others one press away: its stages', a teammate's, the old ones about it. */
export function TaskChats({
  chats,
  current,
  onOpen,
}: {
  chats: readonly Thread[];
  current: Thread;
  onOpen(thread: string): void;
}) {
  const t = useT();
  const agents = useShownAgents();
  const engineLabel = useEngineLabels();
  const said = useSaid(chats as Thread[]);
  const who = (th: Thread) => (th.engine ? engineLabel(th.engine) : (agents[th.agent_ids[0] ?? ""]?.name ?? th.title));
  return (
    <Menu
      align="start"
      className="tasksess__menu"
      trigger={
        <Button size="sm" variant="ghost" className="chat__sessions" trailingIcon={<Icons.ChevronDown size={12} />}>
          {current.stage ? current.title : who(current)}
        </Button>
      }
      items={[
        { type: "label", label: t("tasks.header.sessions") },
        ...chats.map((th) => ({
          label: (
            <span className="tasksess">
              <span className="tasksess__name">{th.stage ? th.title : who(th)}</span>
              <span className="tasksess__said">
                {said(th)
                  .split("\n")
                  .find((l) => l.trim()) ?? t("tasks.header.noWords")}
              </span>
            </span>
          ),
          icon: <ThreadAvatar thread={th} agent={agents[th.agent_ids[0] ?? ""]} size={20} slot={22} />,
          shortcut: shortWhen(th.updated_at),
          checked: th.id === current.id,
          onSelect: () => onOpen(th.id),
        })),
      ]}
    />
  );
}
