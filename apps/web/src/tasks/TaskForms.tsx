import type { ErrandPlace, Task, TaskKind, TaskPriority } from "@apx/protocol";
import { Button, Dialog, Field, Help, Input, TagInput, Textarea } from "@apx/ui";
import { useState } from "react";
import { ErrandPlaceField } from "../car/ErrandPlaceField.tsx";
import { AgentSelect } from "../common/pickers/AgentSelect.tsx";
import { ProjectSelect } from "../common/pickers/ProjectSelect.tsx";
import { realProjectId } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { createTask, deleteTask } from "../data/tasks.ts";
import { type MessageKey, type T, useT } from "../i18n/index.ts";
import { useDraftAttachments } from "./draftAttachments.ts";
import { TaskAttachments } from "./TaskAttachments.tsx";
import { DueField, KindControl, OwedByControl, PersonSelect, PrioritySelect, ReminderField } from "./TaskFields.tsx";
import { type Reminder, remindAt } from "./when.ts";

export { columnLabel } from "../common/taskStatus.ts";

/** A column's dot, in the tone of its group in the list; the backlog stays grey (nothing planned yet). */
export function ColumnDot({ id }: { id: string }) {
  const tone = id === "backlog" || id === "doing" || id === "review" ? id : "pending";
  return <span className={`col-dot is-${tone}`} aria-hidden="true" />;
}

const KIND_HINT: Record<TaskKind, MessageKey> = {
  task: "tasks.type.taskHint",
  commitment: "tasks.type.commitmentHint",
  errand: "tasks.type.errandHint",
};

const COLUMN_HELP: Record<string, MessageKey> = {
  backlog: "tasks.help.col.backlog",
  todo: "tasks.help.col.todo",
  doing: "tasks.help.col.doing",
  review: "tasks.help.col.review",
};

/** What a column means, said under it where it is picked. */
export function columnHint(id: string, t: T): string {
  return t(COLUMN_HELP[id] ?? "tasks.help.col.custom");
}

/** When to make a task, a commitment or an errand. */
export function KindHelp() {
  const t = useT();
  const kinds: TaskKind[] = ["task", "commitment", "errand"];
  return (
    <Help
      label={t("tasks.help.types")}
      title={t("tasks.help.typesTitle")}
      items={kinds.map((k) => ({ term: t(`tasks.type.${k}`), text: t(KIND_HINT[k]) }))}
    />
  );
}

export function NewTask({
  projectId,
  kind: first = "task",
  idea,
  onCreated,
  onClose,
}: {
  projectId?: string | undefined;
  /** The type it starts as: the one of the list it is added from. */
  kind?: TaskKind;
  /** An idea is a title and a line: the rest comes when it starts. */
  idea?: boolean;
  onCreated?: (task: Task) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<TaskKind>(first);
  const [project, setProject] = useState(realProjectId(projectId));
  const [assignee, setAssignee] = useState<string>();
  const [person, setPerson] = useState<string>();
  const [owedBy, setOwedBy] = useState<"owner" | "person">("owner");
  const [due, setDue] = useState<string>();
  const [reminder, setReminder] = useState<Reminder>("due");
  const [customRemind, setCustomRemind] = useState<string>();
  const [priority, setPriority] = useState<TaskPriority>("normal");
  const [tags, setTags] = useState<string[]>([]);
  const [place, setPlace] = useState<ErrandPlace>();
  const { attachments, change: setAttachments, consumed } = useDraftAttachments();
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const agents = useData((s) => s.agents);
  // Inside a project the task belongs there; from the global list the owner picks where.
  const global = projectId === undefined;

  const pickProject = (id: string | undefined) => {
    setProject(id);
    // An agent from another project cannot take it.
    const owner = assignee ? agents[assignee]?.project_id : undefined;
    if (owner && owner !== id) setAssignee(undefined);
  };
  const save = async () => {
    if (uploading || saving) return;
    setSaving(true);
    const remind = remindAt(due, reminder, customRemind);
    const made = await createTask({
      title: title.trim(),
      kind,
      priority,
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(project ? { project } : {}),
      ...(assignee ? { assignee } : {}),
      ...(kind === "commitment" && person ? { person, owed_by: owedBy } : {}),
      ...(kind === "errand" && place ? { place } : {}),
      ...(due ? { due_at: due } : {}),
      ...(remind ? { remind_at: remind } : {}),
      ...(tags.length ? { tags } : {}),
      ...(attachments.length ? { attachments: attachments.map((a) => a.id) } : {}),
    });
    setSaving(false);
    if (made) {
      consumed();
      onCreated?.(made);
      onClose();
    }
  };
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && !saving && onClose()}
      title={t(idea ? "taskPanel.newIdea" : "tasks.new")}
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!title.trim() || uploading || saving} loading={saving} onClick={() => void save()}>
            {t(idea ? "taskPanel.saveIdea" : "tasks.create")}
          </Button>
        </>
      }
    >
      <div className="taskform">
        <Field label={t("tasks.title")}>
          {(id) => (
            <Input
              id={id}
              autoFocus
              placeholder={t(idea ? "taskPanel.ideaHint" : "tasks.titleHint")}
              value={title}
              onChange={(e) => setTitle(e.currentTarget.value)}
            />
          )}
        </Field>
        <Field
          label={t(idea ? "taskPanel.idea" : "tasks.description")}
          hint={idea ? undefined : t("tasks.descriptionHelp")}
        >
          {(id) => (
            <Textarea
              id={id}
              placeholder={t(idea ? "taskPanel.ideaLine" : "tasks.descriptionHint")}
              rows={idea ? 2 : 3}
              value={description}
              onChange={(e) => setDescription(e.currentTarget.value)}
            />
          )}
        </Field>
        {!idea && (
          <>
            <TaskAttachments value={attachments} onChange={setAttachments} onBusy={setUploading} disabled={saving} />
            <Field label={t("tasks.type")} hint={t(KIND_HINT[kind])}>
              <KindControl value={kind} onChange={setKind} />
            </Field>
            {kind === "commitment" && (
              <div className="taskform__row">
                <Field label={t("commitments.person.label")}>
                  <PersonSelect value={person} onChange={setPerson} />
                </Field>
                <Field label={t("commitments.who")}>
                  <OwedByControl value={owedBy} onChange={setOwedBy} />
                </Field>
              </div>
            )}
            {kind === "errand" && (
              <Field label={t("tasks.errandWhere")} hint={t("tasks.errandWhereHint")}>
                <ErrandPlaceField value={place} onChange={setPlace} />
              </Field>
            )}
            <div className="taskform__row">
              {global && (
                <Field label={t("pickers.project")}>
                  <ProjectSelect value={project} onChange={pickProject} />
                </Field>
              )}
              <Field label={t("tasks.assignee")} hint={global ? t("tasks.assigneeHint") : undefined}>
                <AgentSelect
                  value={assignee}
                  projectId={project}
                  all={global && !project}
                  globalAgents={project ? "secretary" : "all"}
                  none={t("tasks.nobody")}
                  onChange={(id, agentProject) => {
                    setAssignee(id);
                    // Picking a project's agent puts the task in that project.
                    if (agentProject) setProject(agentProject);
                  }}
                />
              </Field>
            </div>
            <div className="taskform__row">
              <Field label={t("commitments.due")}>
                <DueField value={due} onChange={setDue} />
              </Field>
              <Field label={t("tasks.reminder")}>
                <ReminderField
                  due={due}
                  choice={reminder}
                  custom={customRemind}
                  onChange={(c, v) => {
                    setReminder(c);
                    setCustomRemind(v);
                  }}
                />
              </Field>
            </div>
            <div className="taskform__row">
              <Field label={t("tasks.priority")}>
                <PrioritySelect value={priority} onChange={setPriority} />
              </Field>
              <Field label={t("tasks.tags")} hint={t("tasks.tagsHint")}>
                <TagInput
                  label={t("tasks.tags")}
                  removeLabel={t("tasks.tagRemove")}
                  placeholder={t("tasks.tagsPlaceholder")}
                  value={tags}
                  onValueChange={setTags}
                />
              </Field>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Asks before deleting a task: it stops and leaves the lists; it can be brought back for 30 days. */
export function DeleteTask({ task, onClose }: { task: Task; onClose: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await deleteTask(task.id);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title={t("tasks.delete.title")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void remove()}>
            {t("tasks.delete")}
          </Button>
        </>
      }
    >
      {t("tasks.delete.what", { title: task.title })}
    </Dialog>
  );
}
