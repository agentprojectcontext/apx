import "./AnswerTasks.css";
import type { Thread } from "@apx/protocol";
import { Button, Icons } from "@apx/ui";
import { type ReactNode, useEffect, useState } from "react";
import { ensureTask, useTasks } from "../data/tasks.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { TaskTile } from "../tasks/TaskTile.tsx";
import { markOf, type TaskMark } from "../tasks/taskLists.ts";

const MARK = {
  waiting: "tasks.mark.waiting",
  paused: "tasks.mark.paused",
  scheduled: "tasks.mark.scheduled",
  queued: "tasks.mark.queued",
  working: "tasks.mark.working",
  pending: "tasks.mark.pending",
  done: "tasks.mark.done",
  dropped: "tasks.mark.dropped",
  expired: "tasks.outcome.expired",
} as const satisfies Record<TaskMark, MessageKey>;

/** An answer that went through many tasks shows the first ones; the rest on a click. */
const SHOWN = 3;

/** The tasks an answer read or changed, each with where it stands now; a click opens it over the chat. */
export function StepTasks({ ids }: { ids: string[] }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const rest = all ? 0 : ids.length - SHOWN;
  return (
    <div className="turn__tasks">
      {(rest > 0 ? ids.slice(0, SHOWN) : ids).map((id) => (
        <StepTask key={id} id={id} />
      ))}
      {rest > 0 && (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          {t("tasks.mark.more", { n: rest })}
        </Button>
      )}
    </div>
  );
}

/** What of the owner's a task was given, word for word: they see it was not retold. */
export function PassedWords({ words }: { words: string[] }) {
  const t = useT();
  return words.map((said) => (
    <figure key={said} className="passedwords">
      <figcaption>{t("tasks.passed")}</figcaption>
      <blockquote>“{said}”</blockquote>
    </figure>
  ));
}

function StepTask({ id }: { id: string }) {
  const t = useT();
  const task = useTasks((s) => s.tasks[id]);
  useEffect(() => ensureTask(id), [id]);
  if (!task) return null;
  const mark = markOf(task);
  return (
    <Button
      size="sm"
      variant="secondary"
      className="steptask"
      leadingIcon={<TaskTile task={task} size={20} />}
      trailingIcon={<Icons.ChevronRight size={12} />}
      onClick={() => go.task(id)}
    >
      <span className="steptask__title">{task.title}</span>
      <span className={`steptask__mark is-${mark}`}>{t(MARK[mark])}</span>
    </Button>
  );
}

/** Said beside a task named in a message: how it is now, when it is not simply going. */
const TELLS: ReadonlySet<TaskMark> = new Set(["waiting", "paused", "done", "dropped", "expired"]);

/** A task named in a message, by a link or by its id: what it is about, its name and how it is now. */
export function TaskLink({ id, label, code }: { id: string; label?: ReactNode; code?: ReactNode }) {
  const t = useT();
  const task = useTasks((s) => s.tasks[id]);
  useEffect(() => ensureTask(id), [id]);
  const mark = task && markOf(task);
  if (!task && code) return code;
  return (
    <Button
      size="sm"
      variant="secondary"
      className="applink steptask"
      data-place="task"
      leadingIcon={task ? <TaskTile task={task} size={20} /> : <Icons.ListChecks size={13} />}
      trailingIcon={<Icons.ChevronRight size={12} />}
      onClick={() => go.task(id)}
    >
      <span className="steptask__title">{label ?? task?.title}</span>
      {mark && TELLS.has(mark) && <span className={`steptask__mark is-${mark}`}>{t(MARK[mark])}</span>}
    </Button>
  );
}

/** The face of a chat the owner took from a task: what the task is about; its agent's until it is known. */
export function TaskChatFace({ thread, size, fallback }: { thread: Thread; size: number; fallback: ReactNode }) {
  const id = thread.from_task ?? "";
  const task = useTasks((s) => s.tasks[id]);
  useEffect(() => ensureTask(id), [id]);
  return task ? <TaskTile task={task} size={size} /> : fallback;
}
