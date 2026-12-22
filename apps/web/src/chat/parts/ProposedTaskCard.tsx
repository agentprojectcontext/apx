import "../../styles/chat-cards.css";
import "./work-offer.css";
import type { Autonomy, ModelChoice, Task } from "@apx/protocol";
import { AUTONOMY_MODES, DEFAULT_AUTONOMY, strictestMode } from "@apx/protocol/autonomy";
import { teamHead } from "@apx/protocol/team-tree";
import { Button, Field, Icons, Select, Textarea } from "@apx/ui";
import { type ReactNode, useState } from "react";
import { aheadLabel, dueLabel } from "../../common/format.ts";
import { availableAgents } from "../../common/pickers/agents.ts";
import { ModelChoicePicker } from "../../config/models/ModelPickers.tsx";
import { DEFAULT_PID, projectEntries } from "../../data/identity.ts";
import { choiceLabel, effectiveChoice, splitRef, useModels } from "../../data/models.ts";
import { useData } from "../../data/state.ts";
import { type AcceptanceChoice, acceptReviewedTasks, closeTask } from "../../data/tasks.ts";
import { useT } from "../../i18n/index.ts";
import { DueField } from "../../tasks/TaskFields.tsx";
import { momentOf, pickerValue } from "../../tasks/when.ts";

const AGENT_MODE = "~agent";

/**
 * A task an agent proposed, waiting for the owner (DECISIONS.md#d-322): what will happen, Options to change its
 * project, agent, model, mode and dates (all prefilled), and Create task, or Schedule task when it has a start.
 */
export function ProposedTaskCard({ task }: { task: Task }) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const projects = useData((s) => s.projects);
  const catalog = useModels((s) => s.catalog);
  const config = useModels((s) => s.config);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState(false);
  const [busy, setBusy] = useState<"create" | "drop">();
  const [project, setProject] = useState(task.project_id);
  const [assignee, setAssignee] = useState<string>();
  // What the owner picked here; undefined = untouched (the task's, as it is now), null = back to the agent's own.
  const [pickedModel, setModel] = useState<ModelChoice | null>();
  const [pickedMode, setMode] = useState<Autonomy | null>();
  const model = pickedModel === undefined ? (task.model_choice ?? null) : pickedModel;
  const mode = pickedMode === undefined ? task.mode : (pickedMode ?? undefined);
  const [start, setStart] = useState(pickerValue(task.start_at));
  const [due, setDue] = useState(pickerValue(task.due_at));
  const [brief, setBrief] = useState("");

  const capture = task.proposal_intent === "capture";
  const place = projects.find((p) => p.id === project);
  const candidates = availableAgents(Object.values(agents), project, false, "all", place?.parent).filter(
    (a) => a.id !== task.reviewer,
  );
  const lead = teamHead(candidates.filter((a) => a.project_id && a.project_id === project))?.agent;
  const who =
    candidates.find((a) => a.id === assignee) ??
    candidates.find((a) => a.id === task.assignee) ??
    lead ??
    (candidates.length === 1 ? candidates[0] : undefined);
  const needsBrief = !capture && !task.description.trim();
  // Who does it is asked first when nobody is on it and there is a choice to make: Options opens on its own.
  const shown = options || (!capture && !who && candidates.length > 1);
  const ready = capture || (who && (!needsBrief || brief.trim()));
  // Every mode is offered: the core keeps a task's mode within what its project allows.
  const ownMode: Autonomy = who?.autonomy ?? place?.autonomy ?? DEFAULT_AUTONOMY;
  const modeName = (m: Autonomy) => t(`taskCard.mode.${m}`);
  const later = start && momentOf(start) > new Date() ? start : undefined;

  const effective = effectiveChoice(model, who?.model_choice, config);
  const modelName = effective.model
    ? (splitRef(effective.model).model ?? effective.model)
    : choiceLabel(effective, catalog, config);
  const projectName = projectEntries(projects).find((p) => p.id === (project ?? DEFAULT_PID))?.name ?? "";
  // From outside content, a mode that asks less than its agent's own is the owner's to take, told plainly.
  const looser = Boolean(task.proposal_from && mode && strictestMode(mode, ownMode) !== mode);
  const summary = capture ? projectName : [projectName, modelName, modeName(mode ?? ownMode)].join(" · ");

  const create = async () => {
    if (busy || !ready) return;
    const choice: AcceptanceChoice = capture
      ? { ...(project !== task.project_id ? { project: project ?? null } : {}) }
      : {
          ...(project !== task.project_id ? { project: project ?? null } : {}),
          ...(who && (who.id !== task.assignee || project !== task.project_id) ? { assignee: who.id } : {}),
          ...(needsBrief ? { description: brief.trim() } : {}),
          // Back to the agent's own: null clears what was picked before.
          ...(pickedModel !== undefined ? { model_choice: pickedModel } : {}),
          ...(pickedMode !== undefined ? { mode: pickedMode } : {}),
          ...(start !== pickerValue(task.start_at) ? { start_at: start ?? null } : {}),
        };
    if (due !== pickerValue(task.due_at)) choice.due_at = due ?? null;
    setBusy("create");
    await acceptReviewedTasks([{ task, choice }]).finally(() => setBusy(undefined));
  };
  const drop = () => {
    if (busy) return;
    setBusy("drop");
    void closeTask(task.id, "dropped").finally(() => setBusy(undefined));
  };

  const line = capture
    ? t("taskCard.saved")
    : later
      ? t("taskCard.startsAt", { when: aheadLabel(momentOf(later).toISOString()) })
      : t("taskCard.startsNow");
  return (
    <div className="inputcard workoffer taskoffer">
      <div className="workoffer__head">{t("tasks.card.proposed")}</div>
      <div className="workoffer__body">
        {task.description.trim() ? (
          <Button
            variant="link"
            size="sm"
            className="workoffer__title"
            aria-expanded={open}
            trailingIcon={open ? <Icons.ChevronUp size={14} /> : <Icons.ChevronDown size={14} />}
            onClick={() => setOpen((o) => !o)}
          >
            {task.title}
          </Button>
        ) : (
          <p className="workoffer__title">{task.title}</p>
        )}
        {open && task.description.trim() && (
          <p className="inputcard__description workoffer__brief">{task.description}</p>
        )}
        {task.proposal_from && <p className="inputcard__reason">{t(`taskCard.from.${task.proposal_from}`)}</p>}
        <p className="taskoffer__what">
          <span>{line}</span>
          {due && <span>{t("taskCard.dueAt", { when: dueLabel(momentOf(due).toISOString()).text })}</span>}
        </p>
        {needsBrief && (
          <Field label={t("tasks.proposal.brief")}>
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                maxLength={10000}
                disabled={Boolean(busy)}
                value={brief}
                onChange={(e) => setBrief(e.currentTarget.value)}
              />
            )}
          </Field>
        )}
        <div className="workoffer__options">
          <span className="workoffer__label">{t("workOffer.options")}</span>
          <Button
            variant="ghost"
            size="sm"
            className="taskoffer__summary"
            aria-expanded={shown}
            aria-label={`${t("workOffer.options")}: ${summary}`}
            trailingIcon={shown ? <Icons.ChevronUp size={14} /> : <Icons.ChevronDown size={14} />}
            onClick={() => setOptions(!shown)}
          >
            <span className="taskoffer__summarytext">{summary}</span>
          </Button>
        </div>
        {shown && (
          <dl className="taskoffer__panel">
            <Row label={t("taskCard.project")}>
              <Select
                size="sm"
                label={t("taskCard.project")}
                value={project ?? DEFAULT_PID}
                onValueChange={(id) => {
                  setProject(id && id !== DEFAULT_PID ? id : undefined);
                  setAssignee(undefined);
                }}
                options={projectEntries(projects).map((p) => ({ value: p.id, label: p.name }))}
              />
            </Row>
            {!capture && candidates.length > 1 && (
              <Row label={t("taskCard.agent")}>
                <Select
                  size="sm"
                  label={t("taskCard.agent")}
                  placeholder={t("tasks.proposal.choose")}
                  value={who?.id ?? null}
                  onValueChange={(id) => id && setAssignee(id)}
                  options={candidates.map((a) => ({ value: a.id, label: a.name }))}
                />
              </Row>
            )}
            {!capture && (
              <>
                <Row label={t("taskCard.model")}>
                  <ModelChoicePicker
                    slim
                    align="start"
                    label={t("taskCard.model")}
                    value={model}
                    {...(who?.model_choice ? { inherited: who.model_choice } : {})}
                    none={{
                      title: t("composer.agentModel"),
                      desc: t("taskCard.agentModelDesc", { name: who?.name ?? t("composer.yourAgent") }),
                      action: t("composer.backToAgentModel"),
                    }}
                    onChange={setModel}
                  />
                </Row>
                <Row label={t("taskCard.mode")}>
                  <Select
                    size="sm"
                    label={t("taskCard.mode")}
                    value={mode ?? AGENT_MODE}
                    onValueChange={(v) => setMode(v && v !== AGENT_MODE ? (v as Autonomy) : null)}
                    options={[
                      { value: AGENT_MODE, label: t("taskCard.modeAgent", { mode: modeName(ownMode) }) },
                      ...AUTONOMY_MODES.map((m) => ({ value: m, label: modeName(m) })),
                    ]}
                  />
                  {looser && <p className="taskoffer__warn">{t("taskCard.looser")}</p>}
                </Row>
                <Row label={t("taskCard.when")}>
                  <DueField size="sm" label={t("taskCard.now")} value={start} onChange={setStart} />
                </Row>
              </>
            )}
            <Row label={t("taskCard.due")}>
              <DueField size="sm" label={t("taskCard.due")} value={due} onChange={setDue} />
            </Row>
          </dl>
        )}
        {!capture && !candidates.length && <p className="inputcard__reason">{t("tasks.proposal.noAgents")}</p>}
        <div className="workoffer__actions">
          <Button variant="ghost" size="sm" loading={busy === "drop"} disabled={Boolean(busy)} onClick={drop}>
            {t("tasks.drop")}
          </Button>
          <Button
            size="sm"
            loading={busy === "create"}
            disabled={Boolean(busy) || !ready}
            onClick={() => void create()}
          >
            {later ? (
              <>
                {t("taskCard.schedule")}
                <span className="taskoffer__date"> · {aheadLabel(momentOf(later).toISOString())}</span>
              </>
            ) : (
              t("taskCard.create")
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="workoffer__label">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}
