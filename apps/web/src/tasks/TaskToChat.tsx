import "./task-progress.css";
import type { Agent, Task, Thread } from "@apx/protocol";
import { takesWords } from "@apx/protocol/task-talk";
import { Button, Icons } from "@apx/ui";
import { useEffect, useState } from "react";
import { ChatComposer } from "../chat/composer/ChatComposer.tsx";
import { takeToChat, useTaskChat } from "../data/taskChat.ts";
import { ensureTask, useTasks } from "../data/tasks.ts";
import { usePack, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { TaskTile } from "./TaskTile.tsx";

/** Under a task's work, where nobody writes: the owner may go on with it themselves, in a chat (DECISIONS.md#d-331). */
export function TaskToChat({ task, slim }: { task: Task; slim?: boolean }) {
  const t = useT();
  const chat = useTaskChat(task);
  const [busy, setBusy] = useState(false);
  const goes = task.state === "open" && !task.paused_at;
  return (
    <div className="tasktake">
      <div hidden={slim}>
        <b>{t(chat ? "taskPanel.take.yours" : goes ? "taskPanel.take.goes" : "taskPanel.take.still")}</b>
        <p>{t(chat ? "taskPanel.take.yoursHint" : goes ? "taskPanel.take.goesHint" : "taskPanel.take.stillHint")}</p>
      </div>
      <Button
        size="sm"
        {...(slim ? { variant: "ghost" as const } : {})}
        loading={busy}
        leadingIcon={<Icons.MessageSquare size={14} />}
        onClick={async () => {
          // The core knows whether that chat still has all the task did: it opens that one or a new one.
          setBusy(true);
          await takeToChat(task.id);
          setBusy(false);
        }}
      >
        {t(chat ? "taskPanel.take.open" : "taskPanel.take")}
      </Button>
    </div>
  );
}

/** A task's work opened as a chat: the box to write to who works it while it goes on, else the way to take it over. */
export function TaskWorkFoot({ taskId, thread, agent }: { taskId: string; thread: Thread; agent: Agent | undefined }) {
  const ready = usePack("taskPanel");
  const task = useTasks((s) => s.tasks[taskId]);
  useEffect(() => ensureTask(taskId), [taskId]);
  if (!ready || !task) return null;
  const talks = agent && thread.task_id === task.id && !thread.engine && !thread.parent_id && takesWords(task);
  if (!talks) return <TaskToChat task={task} />;
  return (
    <>
      <TaskToChat task={task} slim />
      <ChatComposer key={thread.id} thread={thread} agent={agent} />
    </>
  );
}

/** On top of the chat the owner took from a task: the way back to it, and how it was left. */
export function FromTask({ thread }: { thread: Thread }) {
  const ready = usePack("taskPanel");
  const t = useT();
  const id = thread.from_task ?? thread.about_task ?? "";
  const task = useTasks((s) => s.tasks[id]);
  useEffect(() => ensureTask(id), [id]);
  if (!ready || !task) return null;
  const left = thread.about_task
    ? undefined
    : task.state !== "open"
      ? "taskPanel.take.ended"
      : task.paused_at
        ? "taskPanel.take.left"
        : undefined;
  return (
    <div className="fromtask">
      <Button
        variant="secondary"
        className="fromtask__chip"
        leadingIcon={<TaskTile task={task} size={26} />}
        trailingIcon={<Icons.ChevronRight size={14} />}
        onClick={() => go.taskInList(id)}
      >
        {t(thread.about_task ? "taskPanel.talk.about" : "taskPanel.take.from", { title: task.title })}
      </Button>
      {left && <p>{t(left)}</p>}
    </div>
  );
}
