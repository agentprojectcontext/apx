import { Button, Icons, Tooltip } from "@apx/ui";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { ensureTask, useTasks } from "../data/tasks.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { markOf, type TaskMark } from "../tasks/taskLists.ts";

/** A task id as the core mints it (task_ + hex). */
const TASK_ID = /^task_[0-9a-f]{8,}$/;

/** A task an agent names in its text (`task_…`): its title with the tasks icon; a click opens it over the chat. */
function TaskChip({ id, code }: { id: string; code: ReactElement }) {
  const t = useT();
  const task = useTasks((s) => s.tasks[id]);
  useEffect(() => ensureTask(id), [id]);
  if (!task) return code;
  return (
    <Tooltip content={t("tasks.chipHint", { id })}>
      <button
        type="button"
        className={task.state === "open" ? "taskchip" : "taskchip is-closed"}
        onClick={() => go.task(id)}
      >
        <Icons.ListChecks size={12} className="taskchip__icon" />
        <span className="taskchip__title">{task.title}</span>
      </button>
    </Tooltip>
  );
}

const MARK = {
  waiting: "tasks.mark.waiting",
  paused: "tasks.mark.paused",
  scheduled: "tasks.mark.scheduled",
  queued: "tasks.mark.queued",
  working: "tasks.mark.working",
  pending: "tasks.mark.pending",
  done: "tasks.mark.done",
  dropped: "tasks.mark.dropped",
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
      leadingIcon={<Icons.ListChecks size={13} />}
      trailingIcon={<Icons.ChevronRight size={12} />}
      onClick={() => go.task(id)}
    >
      <span className="steptask__title">{task.title}</span>
      <span className={`steptask__mark${mark === "waiting" ? " is-waiting" : ""}`}>{t(MARK[mark])}</span>
    </Button>
  );
}

/** MarkdownView's renderCodeSpan: a task id becomes its chip, any other code stays code. */
export function taskCodeSpan(text: string, code: ReactElement, key: string): ReactNode {
  return TASK_ID.test(text) ? <TaskChip key={key} id={text} code={code} /> : code;
}
