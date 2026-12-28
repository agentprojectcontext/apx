import type { Task } from "@apx/protocol";
import { Button, Dialog, Field, Select, Textarea } from "@apx/ui";
import { useRef, useState } from "react";
import { availableAgents } from "../common/pickers/agents.ts";
import { ProjectSelect } from "../common/pickers/ProjectSelect.tsx";
import { useData } from "../data/state.ts";
import { type AcceptanceChoice, acceptReviewedTasks, convertIdea } from "../data/tasks.ts";
import { usePack, useT } from "../i18n/index.ts";
import "./accept-proposals.css";

/**
 * Accepting proposed tasks, or turning a saved idea into one: who does each and, when it has none, its brief. `onAccept` takes the reviewed choices in
 * place of the board's own accept (a card that starts its task another way).
 */
export function AcceptProposals({
  tasks,
  onClose,
  onAccept = (rows) =>
    rows.every((r) => r.task.proposed)
      ? acceptReviewedTasks(rows)
      : Promise.all(rows.map((r) => convertIdea(r.task, r.choice))).then(() => undefined),
}: {
  tasks: Task[];
  onClose(): void;
  onAccept?: (rows: { task: Task; choice: AcceptanceChoice }[]) => Promise<void>;
}) {
  const t = useT();
  const packed = usePack("taskPanel");
  const agents = useData((s) => s.agents);
  const projects = useData((s) => s.projects);
  const [choices, setChoices] = useState<Record<string, AcceptanceChoice>>({});
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const rows = tasks.map((task) => {
    const choice = choices[task.id] ?? {};
    // What a person asked comes with no project: picking one brings the agents that work there.
    const project = task.project_id ?? choice.project ?? undefined;
    const parent = projects.find((p) => p.id === project)?.parent;
    const options = availableAgents(Object.values(agents), project, false, "all", parent).filter(
      (agent) => agent.id !== task.reviewer,
    );
    const existing = options.find((a) => a.id === task.assignee);
    // One the owner starts asks only for a yes: the super-agent does it unless they pick somebody else.
    const usual = task.proposed ? undefined : options.find((a) => a.kind === "secretary");
    const assignee = options.find((a) => a.id === choice.assignee) ?? existing ?? usual;
    const legacy =
      task.proposed &&
      !task.proposal_intent &&
      !task.assignee &&
      task.status !== "review" &&
      !task.start_at &&
      !task.reviewer;
    const capture = Boolean(task.proposed && (task.proposal_intent === "capture" || (legacy && choice.save_proposal)));
    return { task, choice, options, existing, assignee, legacy, capture };
  });
  // The owner's own idea is often a title and a line: that is enough to start it.
  const ready = rows.every(
    ({ task, choice, assignee, capture }) =>
      capture || (assignee && (!task.proposed || (choice.description ?? task.description).trim())),
  );
  const allCaptures = rows.every((r) => r.capture);
  const one = tasks.length === 1;
  const converting = tasks.every((task) => !task.proposed);
  const change = (id: string, choice: AcceptanceChoice) =>
    setChoices((prev) => ({ ...prev, [id]: { ...prev[id], ...choice } }));
  const accept = async () => {
    if (pending.current || !ready) return;
    pending.current = true;
    setBusy(true);
    try {
      await onAccept(
        rows.map(({ task, assignee, capture, choice }) => ({
          task,
          choice: capture
            ? { save_proposal: choice.save_proposal }
            : {
                ...(assignee?.id === task.assignee ? {} : { assignee: assignee?.id }),
                ...(choice.project ? { project: choice.project } : {}),
                ...(choice.description === undefined ? {} : { description: choice.description.trim() }),
              },
        })),
      );
      onClose();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  if (!packed) return null;
  return (
    <Dialog
      open
      size="sm"
      title={t(
        converting
          ? tasks.every((task) => task.kind === "commitment")
            ? "tasks.convert.requestTitle"
            : "tasks.convert.title"
          : one && allCaptures
            ? "tasks.proposal.saveTitle"
            : one
              ? "tasks.acceptAll.titleOne"
              : "tasks.acceptAll.title",
      )}
      description={one ? undefined : t("tasks.acceptAll.body", { n: tasks.length })}
      closeLabel={t("common.close")}
      onOpenChange={(open) => !open && !pending.current && onClose()}
      footer={
        <>
          <Button autoFocus variant="secondary" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={!ready} onClick={() => void accept()}>
            {one && allCaptures
              ? t("tasks.proposal.save")
              : converting
                ? t("tasks.convert")
                : t(one ? "tasks.acceptAll.confirmOne" : "tasks.acceptAll.confirm", { n: tasks.length })}
          </Button>
        </>
      }
    >
      <ul className="proposal-review">
        {rows.map(({ task, choice, options, existing, assignee, legacy, capture }) => (
          <li className="proposal-review__row" key={task.id}>
            <strong>{task.title}</strong>
            {legacy && (
              <Select
                label={t("tasks.proposal.action")}
                value={capture ? "capture" : "work"}
                onValueChange={(value) => change(task.id, { save_proposal: value === "capture" ? true : undefined })}
                disabled={busy}
                options={[
                  { value: "work", label: t("tasks.proposal.run") },
                  { value: "capture", label: t("tasks.proposal.save") },
                ]}
              />
            )}
            {capture ? (
              <p>{t("tasks.proposal.savedOnly")}</p>
            ) : (
              <>
                {task.kind === "commitment" && !task.project_id && projects.length > 0 && (
                  <Field label={t("pickers.project")}>
                    <ProjectSelect
                      value={choice.project ?? undefined}
                      onChange={(project) => change(task.id, { project, assignee: undefined })}
                    />
                  </Field>
                )}
                {existing ? (
                  <p>{t("tasks.proposal.assigned", { name: existing.name })}</p>
                ) : options.length ? (
                  <Field label={t("tasks.proposal.responsible")}>
                    <Select
                      label={t("tasks.proposal.responsible")}
                      placeholder={t("tasks.proposal.choose")}
                      value={assignee?.id ?? null}
                      onValueChange={(value) => change(task.id, { assignee: value ?? undefined })}
                      options={options.map((a) => ({ value: a.id, label: a.name }))}
                      disabled={busy}
                    />
                  </Field>
                ) : (
                  <p>{t("tasks.proposal.noAgents")}</p>
                )}
                {task.proposed && !task.description.trim() && (
                  <Field label={t("tasks.proposal.brief")}>
                    {(id) => (
                      <Textarea
                        id={id}
                        rows={3}
                        maxLength={10000}
                        disabled={busy}
                        value={choice.description ?? ""}
                        onChange={(e) => change(task.id, { description: e.currentTarget.value })}
                      />
                    )}
                  </Field>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
