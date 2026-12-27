import type { Task } from "@apx/protocol";
import { Select, TagInput } from "@apx/ui";
import type { ReactNode } from "react";
import { ErrandPlaceField } from "../car/ErrandPlaceField.tsx";
import { AgentSelect } from "../common/pickers/AgentSelect.tsx";
import { ProjectSelect } from "../common/pickers/ProjectSelect.tsx";
import type { TaskDetail } from "../data/task-detail.ts";
import { updateTask, useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { DueField, KindControl, OwedByControl, PersonSelect, PrioritySelect, ReminderField } from "./TaskFields.tsx";
import { ColumnDot, columnHint, columnLabel, KindHelp } from "./TaskForms.tsx";
import { TaskParent, TaskSubtasks } from "./TaskWork.tsx";
import { listOf } from "./taskLists.ts";
import { pickerValue, type Reminder, remindAt, reminderOf } from "./when.ts";

/** Every property, editable where it is shown; changes save at once. */
export function TaskDetails({ task, detail }: { task: Task; detail: TaskDetail | undefined }) {
  const t = useT();
  const columns = useTasks((s) => s.columns);
  const due = pickerValue(task.due_at);
  const remind = pickerValue(task.remind_at);
  const reminder = reminderOf(due, remind);
  const setReminder = (choice: Reminder, custom: string | undefined) => {
    const next = remindAt(due, choice, custom);
    if ((next ?? null) !== (remind ?? null)) void updateTask(task.id, { remind_at: next ?? null });
  };
  return (
    <dl className="taskprops">
      <Prop label={t("tasks.type")} help={<KindHelp />}>
        <KindControl value={task.kind} onChange={(kind) => void updateTask(task.id, { kind })} />
      </Prop>
      {task.state === "open" && listOf(task) !== "ideas" && (
        <Prop label={t("tasks.column")}>
          <Select
            size="sm"
            label={t("tasks.column")}
            value={task.status}
            onValueChange={(v) =>
              v && v !== task.status && void updateTask(task.id, { status: v, awaits_owner: false })
            }
            options={columns.map((c) => ({
              value: c.id,
              label: columnLabel(c, t),
              description: columnHint(c.id, t),
              icon: <ColumnDot id={c.id} />,
            }))}
          />
        </Prop>
      )}
      {task.kind === "commitment" && (
        <Prop label={t("commitments.person.label")}>
          <div className="taskprops__pair">
            <PersonSelect
              size="sm"
              value={task.person_id}
              onChange={(id) => void updateTask(task.id, { person: id ?? null })}
            />
            {task.person_id && (
              <OwedByControl
                value={task.owed_by ?? "owner"}
                onChange={(owed_by) => void updateTask(task.id, { owed_by })}
              />
            )}
          </div>
        </Prop>
      )}
      {task.kind === "errand" && (
        <Prop label={t("tasks.errandWhere")} top>
          <ErrandPlaceField
            size="sm"
            value={task.place}
            onChange={(place) => void updateTask(task.id, { place: place ?? null })}
          />
        </Prop>
      )}
      <Prop label={t("pickers.project")}>
        <ProjectSelect
          size="sm"
          value={task.project_id}
          onChange={(project) => project !== task.project_id && void updateTask(task.id, { project: project ?? null })}
        />
      </Prop>
      <Prop label={t("taskPanel.hat")}>
        <AgentSelect
          size="sm"
          label={t("taskPanel.hat")}
          value={task.assignee}
          projectId={task.project_id}
          globalAgents={task.project_id ? "secretary" : "all"}
          none={t("tasks.nobody")}
          onChange={(id) => id !== task.assignee && void updateTask(task.id, { assignee: id ?? null })}
        />
      </Prop>
      <Prop label={t("tasks.reviewer")}>
        <AgentSelect
          size="sm"
          label={t("tasks.reviewer")}
          value={task.reviewer}
          projectId={task.project_id}
          globalAgents={task.project_id ? "secretary" : "all"}
          none={t("tasks.reviewerOwner")}
          onChange={(id) => id !== task.reviewer && void updateTask(task.id, { reviewer: id ?? null })}
        />
      </Prop>
      {task.parent_id && (
        <Prop label={t("tasks.parent")}>
          <TaskParent id={task.parent_id} />
        </Prop>
      )}
      {detail && detail.subtasks.length > 0 && (
        <Prop label={t("tasks.subtasks")} top>
          <TaskSubtasks subtasks={detail.subtasks} />
        </Prop>
      )}
      {task.state === "open" && task.kind === "task" && detail && !detail.sessions.length && (
        <Prop label={t("tasks.start")}>
          <DueField
            size="sm"
            label={t("tasks.startNow")}
            value={pickerValue(task.start_at)}
            onChange={(v) => v !== pickerValue(task.start_at) && void updateTask(task.id, { start_at: v ?? null })}
          />
        </Prop>
      )}
      <Prop label={t("tasks.reminder")}>
        <ReminderField size="sm" due={due} choice={reminder} custom={remind} onChange={setReminder} />
      </Prop>
      <Prop label={t("tasks.priority")}>
        <PrioritySelect
          size="sm"
          value={task.priority}
          onChange={(priority) => void updateTask(task.id, { priority })}
        />
      </Prop>
      <Prop label={t("tasks.tags")}>
        <TagInput
          label={t("tasks.tags")}
          removeLabel={t("tasks.tagRemove")}
          placeholder={t("tasks.tagsPlaceholder")}
          value={task.tags}
          onValueChange={(tags) => void updateTask(task.id, { tags })}
        />
      </Prop>
    </dl>
  );
}

/** One property; `top` keeps its label at the first line of a value that runs several lines (a list). */
function Prop({ label, help, top, children }: { label: string; help?: ReactNode; top?: boolean; children: ReactNode }) {
  return (
    <>
      <dt className={top ? "taskprops__label taskprops__label--top" : "taskprops__label"}>
        {label}
        {help}
      </dt>
      <dd className="taskprops__value">{children}</dd>
    </>
  );
}
