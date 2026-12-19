import type { Task, TaskEvent, Thread } from "@apx/protocol";
import { Badge, Button, Icons, Select } from "@apx/ui";
import { duration, shortWhen } from "../common/format.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { updateTask, useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { DueField } from "./TaskFields.tsx";
import { ColumnDot, columnHint, columnLabel } from "./TaskForms.tsx";
import { taskMoment } from "./taskMoments.ts";
import { pickerValue } from "./when.ts";

/** State and dates in one line: its column (each explained in the list), whether it waits on the owner, the due date
 * (edited in place) and one time fact. Closed, how it ended. */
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
  const columns = useTasks((s) => s.columns);
  const agents = useShownAgents();
  const due = pickerValue(task.due_at);
  const moment = events && taskMoment(task, events, sessions, deliveredAt);
  const open = task.state === "open";
  return (
    <div className="taskpanel__status">
      {open ? (
        <Select
          size="sm"
          label={t("tasks.column")}
          className="taskpanel__column"
          value={task.status}
          onValueChange={(v) => v && v !== task.status && void updateTask(task.id, { status: v, awaits_owner: false })}
          options={columns.map((c) => ({
            value: c.id,
            label: columnLabel(c, t),
            description: columnHint(c.id, t),
            icon: <ColumnDot id={c.id} />,
          }))}
        />
      ) : (
        <Badge tone={task.state === "done" ? "brand" : "neutral"} className="taskpanel__ended">
          {task.state === "done" ? <Icons.Check size={12} /> : <Icons.X size={12} />}
          {t(task.state === "done" ? "tasks.done" : "tasks.dropped")}
        </Badge>
      )}
      {open && task.proposed && <Badge tone="violet">{t("tasks.row.proposed")}</Badge>}
      {open && !task.proposed && task.awaits_owner && (
        <Badge tone="warning" dot>
          {t("tasks.awaitsYou")}
        </Badge>
      )}
      {open && (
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
    return task.project_id ? null : (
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
