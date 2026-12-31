import "../../styles/chat-cards.css";
import "./work-offer.css";
import type { Agent, Autonomy, ModelChoice, Params, Task, WorkOffer } from "@apx/protocol";
import { AUTONOMY_MODES, DEFAULT_AUTONOMY, strictestMode } from "@apx/protocol/autonomy";
import { secureRequestKey } from "@apx/protocol/client";
import { hatName, hatsOf, offeredHat, offersHats, offerText } from "@apx/protocol/hat-place";
import {
  AgentAvatar,
  Button,
  Card,
  Field,
  IconButton,
  Icons,
  Menu,
  ProjectTile,
  Select,
  Textarea,
  Tooltip,
} from "@apx/ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { aheadLabel, dueLabel } from "../../common/format.ts";
import { HatMark } from "../../common/Hats.tsx";
import { AgentSelect } from "../../common/pickers/AgentSelect.tsx";
import { availableAgents } from "../../common/pickers/agents.ts";
import { ProjectSelect } from "../../common/pickers/ProjectSelect.tsx";
import { ModelChoicePicker } from "../../config/models/ModelPickers.tsx";
import { client } from "../../data/client.ts";
import { blobOf, DEFAULT_PID, projectEntries, projectInitial, projectTone } from "../../data/identity.ts";
import { effectiveChoice, inCatalog, splitRef, useModels } from "../../data/models.ts";
import { answerOffer, type OfferRefusal } from "../../data/offers.ts";
import { useData } from "../../data/state.ts";

import { useT } from "../../i18n/index.ts";
import { DueField } from "../../tasks/TaskFields.tsx";
import { momentOf, pickerValue } from "../../tasks/when.ts";

const AGENT_MODE = "~agent";

type Answer = Params<"offers.answer">;
type Props = { task: Task | undefined; part: WorkOffer; thread: string; message: string };

function useAnswer({ part, thread, message, task }: Props) {
  const [busy, setBusy] = useState<Answer["choice"]>();
  const [refusal, setRefusal] = useState<Exclude<OfferRefusal, "needs_assignee">>();
  const [preference, setPreference] = useState<Answer["preference"]>();
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let live = true;
    void client
      .call("offers.prefs", {})
      .then((r) => {
        if (live) setSaved(r[part.kind] !== "ask");
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [part.kind]);
  const attempt = useRef<{ intent: string; key: string } | undefined>(undefined);
  async function answer(choice: Answer["choice"], fields: Partial<Answer>) {
    if (busy) return;
    const params: Answer = {
      ...fields,
      thread,
      message,
      offer: part.offer_id,
      proposal_updated_at: task?.updated_at,
      choice,
      ...(choice === "here" ? { deliver: true } : {}),
      ...(preference === "start" && choice !== "discard" ? { remember: true } : { preference }),
    };
    const intent = JSON.stringify(params);
    if (attempt.current?.intent !== intent) attempt.current = { intent, key: secureRequestKey() };
    setBusy(choice);
    setRefusal(undefined);
    const r = await answerOffer(params, attempt.current.key);
    if (r.ok || r.final) attempt.current = undefined;
    setBusy(undefined);
    if (!r.ok) setRefusal(r.reason === "needs_assignee" ? "other" : r.reason);
    return !r.ok && r.reason === "proposal_changed";
  }
  return { answer, busy, refusal, remember: preference === undefined ? saved : preference !== "ask", setPreference };
}

function ProposalSummary({
  projectName,
  who,
  hat,
  modelName,
  capture,
}: {
  projectName: string;
  who: Agent | undefined;
  hat: Agent | undefined;
  modelName: string;
  capture: boolean;
}) {
  const t = useT();
  return (
    <>
      <span className="apx-cap">{projectName}</span>
      {!capture && (
        <>
          <span aria-hidden="true">·</span>
          <span className="taskoffer__agent">
            {who && <AgentAvatar name={who.name} blob={blobOf(who)} size={16} animated={false} />}
            <span className="apx-cap">{who?.name ?? t("workOffer.nobody")}</span>
            {hat?.look && (
              <span role="img" aria-label={hatName(hat)}>
                <HatMark look={hat.look} size={16} />
              </span>
            )}
          </span>
          {who && (
            <>
              <span aria-hidden="true">·</span>
              <span className="apx-cap">{modelName}</span>
            </>
          )}
        </>
      )}
    </>
  );
}

const NO_HAT = "~none";
function useOfferHat(
  { task, part }: Pick<Props, "task" | "part">,
  who: Agent | undefined,
  project: string | undefined,
  external: boolean,
) {
  const t = useT();
  const former = useData((s) => s.former);
  const projects = useData((s) => s.projects);
  const catalog = useModels((s) => s.catalog);
  const [picked, setPicked] = useState<string | null>();
  const original = task?.hat ?? part.hat;
  const offered =
    who?.id === (task?.assignee ?? part.agent_id) && project === (task?.project_id ?? part.project_id)
      ? original
      : undefined;
  const enabled =
    who &&
    !external &&
    offersHats(
      { id: part.offer_id, kind: project ? "code" : "loose", agent_ids: [who.id], project_id: project },
      projects,
      who,
    );
  const hats = enabled ? hatsOf(Object.values(former), project) : [];
  const legacy =
    !original && who?.id === part.agent_id && project === part.project_id ? offeredHat(hats, part.brief) : undefined;
  const id = picked === undefined ? (offered ?? legacy) : picked;
  const selected = hats.find((h) => h.id === id);
  const inherited =
    selected?.model_choice?.model && inCatalog(selected.model_choice.model, catalog)
      ? selected.model_choice
      : who?.model_choice;
  const control = (
    <Row label={t("taskCard.hat")}>
      <Select
        size="sm"
        label={t("taskCard.hat")}
        disabled={!hats.length}
        value={selected?.id ?? NO_HAT}
        onValueChange={(v) => setPicked(v === NO_HAT ? null : v)}
        options={[
          { value: NO_HAT, label: t("team.hats.chat.none"), icon: <Icons.UserRound /> },
          ...hats.map((h) => ({
            value: h.id,
            label: hatName(h),
            icon: h.look ? <HatMark look={h.look} size={16} /> : <Icons.UserRound />,
          })),
        ]}
      />
    </Row>
  );
  return {
    control,
    selected,
    inherited,
    reset: () => setPicked(undefined),
    legacy,
    choice: picked === undefined ? legacy : picked,
  };
}

function useDestination({ task, part }: Props) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const projects = useData((s) => s.projects);
  const base = useData((s) => s.base);
  const config = useModels((s) => s.config);
  const [selected, setSelected] = useState<string | null>();
  const [assignee, setAssignee] = useState<string>();
  const project = selected === undefined ? (task?.project_id ?? part.project_id) : (selected ?? undefined);
  const place = projects.find((p) => p.id === project);
  const projectName = projectEntries(projects).find((p) => p.id === (project ?? DEFAULT_PID))?.name ?? "";
  const candidates = availableAgents(Object.values(agents), project, false, "all", place?.parent).filter(
    (a) => a.id !== task?.reviewer,
  );
  const id =
    assignee ??
    task?.assignee ??
    part.agent_id ??
    (task?.tags.includes("Activity review") ? task.proposed_by : undefined);
  const who = candidates.find((a) => a.id === id);
  const [pickedModel, setModel] = useState<ModelChoice | null>();
  const [pickedMode, setMode] = useState<Autonomy | null>();
  const suggested = part.engine ? { model: part.model ?? part.engine, router: false } : null;
  const model = pickedModel === undefined ? (task?.model_choice ?? suggested) : pickedModel;
  const mode = pickedMode === undefined ? task?.mode : (pickedMode ?? undefined);
  const ownProject = projects.find((p) => p.id === who?.project_id);
  const parent = projects.find((p) => p.id === ownProject?.parent);
  const ownMode =
    who?.autonomy ??
    ownProject?.autonomy ??
    parent?.autonomy ??
    (!ownProject || ownProject.parent === DEFAULT_PID ? base.autonomy : undefined) ??
    DEFAULT_AUTONOMY;
  const modeName = (m: Autonomy) => t(`taskCard.mode.${m}`);
  const hat = useOfferHat({ task, part }, who, project, Boolean(part.engine && pickedModel === undefined));
  const effective = effectiveChoice(model, hat.inherited, config);
  const modelName = effective.model ? (splitRef(effective.model).model ?? effective.model) : t("models.router");
  const looser = (task?.proposal_from || part.untrusted) && mode && strictestMode(mode, ownMode) !== mode;
  const capture = task?.proposal_intent === "capture";
  const changeAgent = (id: string | undefined, pid: string | undefined) => {
    if (!id || id === who?.id) return;
    hat.reset();
    setAssignee(id);
    if (pid) setSelected(pid);
    setModel(null);
    setMode(null);
  };
  const fields: Partial<Answer> = {
    ...(project !== (task ? task.project_id : part.project_id) ? { project: project ?? null } : {}),
    ...(!capture
      ? {
          assignee: task || assignee ? who?.id : undefined,
          hat: hat.choice,
          model_choice: pickedModel,
          mode: pickedMode,
        }
      : {}),
    // Session starts must not silently ignore a different agent on a core that only accepts task assignees.
    ...(!task && assignee ? { project: project ?? null } : {}),
  };
  const summary = (
    <ProposalSummary projectName={projectName} who={who} hat={hat.selected} modelName={modelName} capture={capture} />
  );
  const controls = (
    <>
      {!capture && (
        <Row label={t("taskCard.agent")}>
          <AgentSelect
            size="sm"
            all
            label={t("taskCard.agent")}
            value={who?.id}
            exclude={task?.reviewer}
            onChange={changeAgent}
          />
        </Row>
      )}
      <Row label={t("taskCard.project")}>
        {who?.project_id && !capture ? (
          <span className="apx-field apx-field--sm apx-field-list__fixed">
            <span className="apx-select__icon">
              <ProjectTile tone={projectTone(who.project_id)} initial={projectInitial(projectName)} size={16} />
            </span>
            <span className="apx-select__value">{projectName}</span>
          </span>
        ) : (
          <ProjectSelect
            size="sm"
            label={t("taskCard.project")}
            value={project}
            onChange={(v) => {
              hat.reset();
              setSelected(v ?? null);
            }}
          />
        )}
      </Row>
      {!capture && (
        <>
          {hat.control}
          <Row label={t("taskCard.model")}>
            <ModelChoicePicker
              slim
              field
              text={modelName}
              icon={<Icons.Cpu />}
              align="start"
              label={t("taskCard.model")}
              value={model}
              {...(hat.inherited ? { inherited: hat.inherited } : {})}
              none={{
                title: t("composer.agentModel"),
                desc: t(task ? "taskCard.agentModelDesc" : "composer.agentModelDesc", {
                  name: who?.name ?? t("composer.yourAgent"),
                }),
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
                {
                  value: AGENT_MODE,
                  icon: <Icons.Gauge />,
                  label: t("taskCard.modeAgent", { mode: modeName(ownMode) }),
                },
                ...AUTONOMY_MODES.map((m) => ({ value: m, icon: <Icons.Gauge />, label: modeName(m) })),
              ]}
            />
          </Row>
        </>
      )}
    </>
  );
  return { controls, summary, fields, looser, legacy: hat.legacy, ready: (!project || !!place) && (capture || !!who) };
}

export function ProposalCard(props: Props) {
  const t = useT();
  const { task, part } = props;
  const dest = useDestination(props);
  const { answer, busy, remember, setPreference, refusal } = useAnswer(props);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const [options, setOptions] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [start, setStart] = useState(pickerValue(task?.start_at));
  const [due, setDue] = useState(pickerValue(task?.due_at));
  const [brief, setBrief] = useState("");
  const capture = task?.proposal_intent === "capture";
  const needsBrief = task && !capture && !task.description.trim();
  const later = start && momentOf(start) > new Date() ? start : undefined;
  const detail = task?.description || offerText(part.brief, dest.legacy) || task?.goal || part.title;
  const session = part.kind === "session" && !start && !due;
  const Mark = session ? Icons.MessageCircle : Icons.ListChecks;
  const invalidDates = Boolean(start && due && momentOf(start) > momentOf(due));
  const send = async (choice: Answer["choice"]) => {
    const changed = await answer(choice, {
      ...dest.fields,
      ...(needsBrief && brief.trim() ? { description: brief.trim() } : {}),
      ...(start !== pickerValue(task?.start_at) ? { start_at: start ?? null } : {}),
      ...(due !== pickerValue(task?.due_at) ? { due_at: due ?? null } : {}),
    });
    if (changed) setOpen(true);
  };
  const ask = t("workOffer.askNext"),
    dont = t("workOffer.dontAsk");
  return (
    <div className={`inputcard workoffer${task ? " taskoffer" : ""}`}>
      <div className="workoffer__head">
        <span className="workoffer__kind">
          <Mark aria-hidden="true" size="var(--apx-icon-md)" />
          <span className="apx-cap">{t(session ? "workOffer.proposedSession" : "tasks.card.proposed")}</span>
        </span>
        <IconButton
          size="sm"
          label={t("tasks.drop")}
          icon={<Icons.X />}
          disabled={!!busy}
          onClick={() => setConfirm(!confirm)}
        />
      </div>
      <div className="workoffer__body">
        <p className="workoffer__title">{task?.title ?? part.title}</p>
        <div className="workoffer__options">
          <Button variant="link" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t(open ? "workOffer.less" : "workOffer.all")}
          </Button>
        </div>
        {open && <p className="inputcard__description workoffer__brief">{detail}</p>}
        <Tooltip content={t("workOffer.optionsHint")}>
          <Button
            variant="secondary"
            size="md"
            fullWidth
            className="taskoffer__summary"
            aria-expanded={options}
            aria-controls={options ? panelId : undefined}
            trailingIcon={options ? <Icons.ChevronUp /> : <Icons.ChevronDown />}
            onClick={() => setOptions(!options)}
          >
            {dest.summary}
          </Button>
        </Tooltip>
        {dest.looser && <p className="taskoffer__warn">{t("taskCard.looser")}</p>}
        {(capture || later || due || (open && task)) && (
          <p className="taskoffer__what">
            <span>
              {capture
                ? t("taskCard.saved")
                : later
                  ? t("taskCard.startsAt", { when: aheadLabel(momentOf(later).toISOString()) })
                  : t("taskCard.startsNow")}
            </span>
            {due && <span>{t("taskCard.dueAt", { when: dueLabel(momentOf(due).toISOString()).text })}</span>}
          </p>
        )}
        {options && (
          <Card variant="soft" padding="sm">
            <dl id={panelId} className="apx-field-list taskoffer__panel">
              {dest.controls}
              {!capture && (
                <Row label={t("taskCard.when")}>
                  <DueField size="sm" label={t("taskCard.now")} value={start} onChange={setStart} />
                </Row>
              )}
              <Row label={t("taskCard.due")}>
                <DueField size="sm" label={t("taskCard.due")} value={due} onChange={setDue} />
              </Row>
            </dl>
            {invalidDates && (
              <p role="alert" className="taskoffer__warn">
                {t("taskCard.dateOrder")}
              </p>
            )}
          </Card>
        )}
        {needsBrief && options && (
          <Field label={t("tasks.proposal.brief")}>
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                maxLength={10000}
                disabled={!!busy}
                value={brief}
                onChange={(e) => setBrief(e.currentTarget.value)}
              />
            )}
          </Field>
        )}
        {refusal && (
          <p className="inputcard__reason" role="alert">
            {t(`workOffer.error.${refusal}`)}
          </p>
        )}
        <div className="workoffer__actions">
          {confirm ? (
            <>
              <span>{t("workOffer.confirm")}</span>
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setConfirm(false)}>
                {t("workOffer.cancel")}
              </Button>
              <Button size="sm" disabled={!!busy} onClick={() => void send("discard")}>
                {t("workOffer.discard")}
              </Button>
            </>
          ) : (
            <>
              {!capture && (
                <Menu
                  align="start"
                  trigger={
                    <Button variant="ghost" size="sm" className="workoffer__pref" trailingIcon={<Icons.ChevronDown />}>
                      {remember ? dont : ask}
                    </Button>
                  }
                  items={[
                    { label: ask, checked: !remember, onSelect: () => setPreference("ask") },
                    { label: dont, checked: remember, onSelect: () => setPreference("start") },
                  ]}
                />
              )}
              <div className="workoffer__buttons">
                {!capture && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!!busy}
                    loading={busy === "here"}
                    onClick={() => void send("here")}
                  >
                    {t("workOffer.here")}
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={!!busy || invalidDates || !dest.ready || !!(needsBrief && !brief.trim())}
                  loading={busy === "start"}
                  onClick={() => void send("start")}
                >
                  {session ? (
                    t("workOffer.newSession")
                  ) : later ? (
                    <>
                      {t("taskCard.schedule")}
                      <span className="taskoffer__date"> · {aheadLabel(momentOf(later).toISOString())}</span>
                    </>
                  ) : (
                    t("taskCard.create")
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="apx-cap">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}
