import type { Agent, Task, Thread } from "@apx/protocol";
import { type ReactNode, useEffect } from "react";
import { ensureTask, useTasks } from "../data/tasks.ts";
import { useTaskDetail } from "../data/useTaskDetail.ts";
import { useT } from "../i18n/index.ts";
import { PanelSwitcher } from "../panel/PanelSwitcher.tsx";
import { go } from "../shell/nav.ts";
import { TaskChats, TaskHead } from "./TaskHead.tsx";
import { TaskBox, TaskOldChat, useTaskTalk } from "./TaskTalk.tsx";
import { taskChats } from "./talkOf.ts";

type Props = {
  taskId: string;
  thread: Thread;
  agent: Agent | undefined;
  wide: boolean;
  /** Phone width: an arrow leads back to the list. */
  compact: boolean;
  /** The words of the chat, between the task's top and its box. */
  children: ReactNode;
  /** The chat's own top, for a task that is no longer there. */
  otherwise: ReactNode;
};

/** A task's chat in the page: the task's own screen with its Chat view on, wherever it was opened from. */
export function TaskChat(props: Props) {
  const task = useTasks((s) => s.tasks[props.taskId]);
  const ready = useTasks((s) => s.ready);
  useEffect(() => ensureTask(props.taskId), [props.taskId]);
  if (task) return <Known key={task.id} {...props} task={task} />;
  return (
    <>
      {ready ? props.otherwise : <header className="taskhead" aria-busy="true" />}
      {props.children}
    </>
  );
}

function Known({ task, thread, agent, wide, compact, children }: Props & { task: Task }) {
  const t = useT();
  const { detail } = useTaskDetail(task);
  const talk = useTaskTalk(task, detail);
  const chats = detail ? taskChats(detail) : [];
  const now = talk && talk.id !== thread.id ? talk : undefined;
  // The one that goes on has the box; until the task is read, this one is taken for it, so the box never jumps in.
  const own = !task.proposed && (thread.task_id === task.id || thread.agent_ids[0] === task.assignee);
  const here = !now && agent && (talk || !detail || thread.owner_writes !== false);
  return (
    <>
      <TaskHead
        task={task}
        view="chat"
        onView={() => go.inboxTask(task.id)}
        back={compact ? { label: t("taskPanel.toList"), onClick: go.showList } : undefined}
        chats={chats.length > 1 && <TaskChats chats={chats} current={thread} onOpen={go.thread} />}
        worked={Boolean(detail?.primary_session)}
      >
        <PanelSwitcher wide={wide} skipUsage />
      </TaskHead>
      {children}
      {here ? (
        <TaskBox task={task} talk={talk ?? { id: thread.id, own, thread, agent }} />
      ) : (
        <TaskOldChat name={now?.agent.name} onCurrent={now && (() => go.thread(now.id))} />
      )}
    </>
  );
}
