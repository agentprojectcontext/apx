import "./AnswerTasks.css";
import type { Thread } from "@apx/protocol";
import { Button, Icons } from "@apx/ui";
import { type ReactNode, useEffect, useState } from "react";
import { ensureTask, useTasks } from "../data/tasks.ts";
import { usePack, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { TaskTile } from "../tasks/TaskTile.tsx";
import { type StandName, standsAs } from "../tasks/taskStands.ts";
import { stateOf } from "../tasks/taskWords.ts";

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
  const packed = usePack("taskPanel");
  const task = useTasks((s) => s.tasks[id]);
  useEffect(() => ensureTask(id), [id]);
  if (!task) return null;
  const { word, tone } = stateOf(task, t);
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
      {packed && <span className={`steptask__mark is-${tone}`}>{word}</span>}
    </Button>
  );
}

/** Said beside a task named in a message: how it is now, when it is not simply going. */
const TELLS: ReadonlySet<StandName> = new Set(["waiting", "toReview", "stopped", "done", "dropped", "expired"]);

/** A task named in a message, by a link or by its id: what it is about, its name and how it is now. */
export function TaskLink({ id, label, code }: { id: string; label?: ReactNode; code?: ReactNode }) {
  const t = useT();
  const task = useTasks((s) => s.tasks[id]);
  useEffect(() => ensureTask(id), [id]);
  const packed = usePack("taskPanel");
  const says = packed && task && TELLS.has(standsAs(task).stand) ? stateOf(task, t) : undefined;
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
      {says && <span className={`steptask__mark is-${says.tone}`}>{says.word}</span>}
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
