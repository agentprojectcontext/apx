import type { Task, TaskEvent, Thread } from "@apx/protocol";
import { Button, Icons } from "@apx/ui";
import { duration, shortWhen } from "../common/format.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { updateTask } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { DueField } from "./TaskFields.tsx";
import { listOf } from "./taskLists.ts";
import { taskMoment } from "./taskMoments.ts";
import { pickerValue } from "./when.ts";

/** Its dates in one line: when it is due, edited in place, and one time fact. How it stands is on top (TaskHead). */
export function TaskStatusLine({
  task,
  events,
  sessions,
  deliveredAt,
}: {
  task: Task;
  events: TaskEvent[] | undefined;
  sessions: Thread[] | undefined;
  deliveredAt: string | undefined;
}) {
  const t = useT();
  const agents = useShownAgents();
  const due = pickerValue(task.due_at);
  const moment = events && taskMoment(task, events, sessions, deliveredAt);
  const open = task.state === "open";
  return (
    <div className="taskpanel__status">
      {open && (due || listOf(task) !== "ideas") && (
        <span className="taskpanel__due">
          <DueField
            size="sm"
            value={due}
            onChange={(v) => v !== due && void updateTask(task.id, { due_at: v ?? null })}
          />
        </span>
      )}
      {moment && (
        <span className="taskpanel__since">
          {moment.key === "closed"
            ? t("taskPanel.moment.closed", { when: shortWhen(moment.at), took: duration(moment.took) })
            : moment.key === "proposed"
              ? t("taskPanel.moment.proposed", {
                  name: moment.by === "owner" ? t("tasks.reviewerOwner") : (agents[moment.by]?.name ?? moment.by),
                  when: shortWhen(moment.at),
                })
              : t(`taskPanel.moment.${moment.key}`, { when: shortWhen(moment.at) })}
        </span>
      )}
    </div>
  );
}

/** The project the task belongs to, opening it; a dashed chip when it has none. */
export function ProjectChip({ task }: { task: Task }) {
  const t = useT();
  const project = useData((s) => s.projects.find((p) => p.id === task.project_id));
  // One out of reach shows no chip rather than its bare id.
  if (!project)
    return task.project_id || listOf(task) === "ideas" ? null : (
      <span className="taskpanel__project taskpanel__project--none">
        <Icons.Folder size={12} />
        {t("taskPanel.project.none")}
      </span>
    );
  return (
    <Button
      size="sm"
      variant="secondary"
      className="taskpanel__project"
      aria-label={t("taskPanel.project.open", { name: project.name })}
      leadingIcon={<Icons.Folder size={12} />}
      trailingIcon={<Icons.ChevronRight size={12} />}
      onClick={() => go.project(project.id)}
    >
      {project.name}
    </Button>
  );
}
