import { shapeOfDefinition } from "@apx/protocol/flow-shape";
import {
  AgentAvatar,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  FlowStepTile,
  IconButton,
  Icons,
  Menu,
  RunBars,
  SegmentedControl,
  Skeleton,
  Switch,
} from "@apx/ui";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { SectionPage } from "../common/SectionPage.tsx";
import { useFlowsChanged } from "../data/flowDrafts.ts";
import { blobOf } from "../data/identity.ts";
import { notify } from "../data/notices.ts";
import { loadRoutines, useRoutines } from "../data/routines.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { usePack, useT } from "../i18n/index.ts";
import { FlowDetail, FlowEditor, TablesView } from "../lazy.ts";
import { go, useNav } from "../shell/nav.ts";
import {
  agentOf,
  type Drafts,
  issueText,
  loadFlows,
  loadRuns,
  type Published,
  removeFlow,
  runFlowNow,
  type Schedules,
  setEnabled,
} from "./data.ts";
import { OutwardConfirm } from "./outward.tsx";
import { nextWhen, OUTCOME, outcomeOf, runWhen } from "./run-view.ts";
import { STARTERS, type Starter } from "./starters.ts";
import { chipsOf, type Flow, type FlowRun, isTrigger, STEP, type StepKind, scheduleName } from "./steps.tsx";
import "@apx/ui/flow.css";
import "./flows.css";

/** Flows across projects: a list, a flow's runs, and the full-screen editor, all on this one screen. */
export default function FlowsScreen({ projectId }: { projectId?: string | undefined }) {
  const ready = usePack("flow");
  const flowId = useNav((s) => s.flowId);
  const flowEdit = useNav((s) => s.flowEdit);
  const tables = useNav((s) => s.flowTables);
  const table = useNav((s) => s.flowTable);
  const [data, setData] = useState<Awaited<ReturnType<typeof loadFlows>>>();
  const [failed, setFailed] = useState(false);
  // A new flow's editor, before it has an id to link to.
  const [creating, setCreating] = useState<Starter>();
  // The flow a new editor first saved: the same editor stays open on it, without reloading.
  const [born, setBorn] = useState<string>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    void loadRoutines();
  }, []);
  // A Flow an agent made, or a drawing saved elsewhere, shows in the list as soon as it is saved.
  const elsewhere = useFlowsChanged();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision reads the flows again
  useEffect(() => {
    let live = true;
    setFailed(false);
    loadFlows().then(
      (list) => live && setData(list),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [revision, elsewhere]);
  if (!ready) return <Skeleton width="100%" height={80} />;
  const flows = data?.flows;
  const open = flowId ? flows?.find((f) => f.id === flowId) : undefined;
  // A new flow's editor stays open while its first save comes back as a flow with an id.
  if (creating && open) setCreating(undefined);
  const show = (id?: string, edit = false) => {
    setCreating(undefined);
    setBorn(undefined);
    go.flows(projectId, id, edit);
  };
  return (
    <>
      {open ? (
        <Suspense fallback={<Skeleton width="100%" height="100%" />}>
          <FlowDetail
            key={open.id}
            flow={open}
            schedule={data?.schedules[open.id]}
            timeZone={data?.timeZone ?? "UTC"}
            onBack={() => show()}
            onEdit={() => show(open.id, true)}
            onChanged={refresh}
          />
        </Suspense>
      ) : (
        <FlowList
          flows={flows}
          published={data?.published ?? {}}
          drafts={data?.drafts ?? {}}
          schedules={data?.schedules ?? {}}
          timeZone={data?.timeZone ?? "UTC"}
          failed={failed}
          projectId={projectId}
          tables={tables}
          table={table}
          revision={revision}
          retry={refresh}
          onOpen={(id) => show(id)}
          onEdit={(id) => show(id, true)}
          onNew={(starter) => {
            setBorn(undefined);
            go.flows(projectId);
            setCreating(starter);
          }}
          onChanged={refresh}
        />
      )}
      {(creating || (open && flowEdit)) && (
        <Suspense fallback={null}>
          <FlowEditor
            key={creating || (born && born === open?.id) ? "new" : open?.id}
            flow={open}
            starter={creating}
            projectId={projectId}
            // A flow saved for the first time closes to its page, even before the list has it back.
            onClose={() => show(open?.id ?? born)}
            onSaved={(id) => {
              if (creating) setBorn(id);
              refresh();
              go.flows(projectId, id, true);
            }}
          />
        </Suspense>
      )}
      <OutwardConfirm />
    </>
  );
}

function FlowList(props: {
  flows: Flow[] | undefined;
  published: Published;
  drafts: Drafts;
  schedules: Schedules;
  timeZone: string;
  failed: boolean;
  projectId: string | undefined;
  /** The project's tables instead of its Flows, with one open. */
  tables: boolean;
  table: string | undefined;
  revision: number;
  retry: () => void;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onNew: (starter: Starter) => void;
  onChanged: () => void;
}) {
  const { flows, projectId } = props;
  const t = useT();
  const projects = useData((s) => s.projects);
  const shown = useMemo(() => flows?.filter((f) => !projectId || f.projectId === projectId), [flows, projectId]);
  const pick = (id: string) => {
    const v = id === "all" ? undefined : id;
    if (props.tables) go.tables(v);
    else go.flows(v);
  };
  return (
    <SectionPage
      className="flows"
      label={t("flow.title")}
      title={t("flow.title")}
      lead={t(props.tables ? "flow.tables.lead" : "flow.lead")}
      action={
        props.tables
          ? undefined
          : { label: t("flow.new"), hint: t("section.flows.newHint"), onClick: () => props.onNew(STARTERS.blank) }
      }
      tabs={
        <SegmentedControl
          label={t("flow.tab.label")}
          value={props.tables ? "tables" : "flows"}
          onValueChange={(v) => (v === "tables" ? go.tables(projectId) : go.flows(projectId))}
          options={[
            {
              value: "flows",
              label: (
                <span className="secpage__tab">
                  {t("flow.tab.flows")}
                  {shown && <span className="secpage__count">{shown.length}</span>}
                </span>
              ),
            },
            { value: "tables", label: t("flow.tab.tables") },
          ]}
        />
      }
      scopes={
        projects.length
          ? {
              label: t("flow.projectFilter"),
              value: projectId ?? "all",
              onChange: pick,
              options: [
                { id: "all", label: t("section.scope.all") },
                ...projects.map((p) => ({ id: p.id, label: p.name })),
              ],
            }
          : undefined
      }
    >
      <div className="flows__page">
        {props.tables ? (
          <Suspense fallback={<Skeleton width="100%" height={160} />}>
            <TablesView projectId={projectId} table={props.table} />
          </Suspense>
        ) : props.failed ? (
          <EmptyState
            variant="dashed"
            icon={<Icons.TriangleAlert />}
            title={t("flow.loadFailed")}
            action={
              <Button size="sm" variant="secondary" onClick={props.retry}>
                {t("common.retry")}
              </Button>
            }
          />
        ) : !shown ? (
          <Skeleton width="100%" height={160} />
        ) : shown.length === 0 ? (
          <Starters project={Boolean(projectId)} onNew={props.onNew} />
        ) : (
          <div className="flowlist">
            <div className="flowlist__head" aria-hidden="true">
              <span>{t("flow.col.flow")}</span>
              <span>{t("flow.col.steps")}</span>
              <span>{t("flow.col.model")}</span>
              <span>{t("flow.col.runs")}</span>
              <span>{t("flow.col.next")}</span>
              <span />
            </div>
            <ul className="flowlist__rows">
              {shown.map((f) => (
                <FlowRow
                  key={f.id}
                  flow={f}
                  // A draft not running yet is what the owner is building: it shows instead, marked.
                  kinds={props.drafts[f.id]?.kinds ?? props.published[f.id]?.kinds}
                  draft={Boolean(props.drafts[f.id])}
                  published={Boolean(props.published[f.id])}
                  schedule={props.schedules[f.id]}
                  timeZone={props.timeZone}
                  revision={props.revision}
                  onOpen={() => props.onOpen(f.id)}
                  onEdit={() => props.onEdit(f.id)}
                  onChanged={props.onChanged}
                />
              ))}
            </ul>
            <div className="flowlist__legend">
              <span>
                <span className="apx-runbars__bar" /> {t("flow.legend.ran")}
              </span>
              <span>
                <span className="apx-runbars__bar apx-runbars__bar--cut" /> {t("flow.legend.cut")}
              </span>
              <span>
                <span className="apx-runbars__bar apx-runbars__bar--failed" /> {t("flow.legend.failed")}
              </span>
              <span className="flowlist__spacer" />
              <Button variant="link" size="sm" onClick={() => go.config("devices")}>
                {t("flow.access")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </SectionPage>
  );
}

function Starters({ project, onNew }: { project: boolean; onNew: (s: Starter) => void }) {
  const t = useT();
  return (
    <div className="flows__empty">
      <span className="flows__emptyart" aria-hidden="true">
        <FlowStepTile icon={STEP.webhook.icon} tone="warning" size="lg" />
        <span />
        <FlowStepTile icon={STEP.table_write.icon} tone="info" size="lg" />
        <span />
        <FlowStepTile icon={STEP.agent.icon} tone="violet" size="lg" />
      </span>
      <div className="flows__emptytext">
        <h2>{t(project ? "flow.emptyProject" : "flow.emptyTitle")}</h2>
        <p>{t("flow.emptyBody")}</p>
      </div>
      <div className="flows__starters">
        {Object.values(STARTERS).map((s) => (
          <button key={s.title} type="button" className="flows__starter" onClick={() => onNew(s)}>
            <span className="flows__chips">
              {s.kinds.map((k) => (
                <FlowStepTile key={k} icon={STEP[k].icon} tone={STEP[k].tone} size="sm" />
              ))}
              {!s.kinds.length && <FlowStepTile icon={<Icons.Plus />} size="sm" />}
            </span>
            <span className="flows__startertext">
              <strong>{t(s.title)}</strong>
              <span>{t(s.body)}</span>
            </span>
          </button>
        ))}
      </div>
      <Button variant="link" size="sm" onClick={() => go.config("devices")}>
        {t("flow.access")}
      </Button>
    </div>
  );
}

function FlowRow(props: {
  flow: Flow;
  /** A drawing's step kinds, in the order they run; its old definition says nothing then. */
  kinds: string[] | undefined;
  /** The kinds are a saved draft's, not what runs. */
  draft: boolean;
  /** Something runs when it is on: a drawing was published, or it has an old definition. */
  published: boolean;
  /** Its schedule and next time, when it starts on one. */
  schedule: Schedules[string] | undefined;
  timeZone: string;
  revision: number;
  onOpen: () => void;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const { flow } = props;
  const t = useT();
  const agents = useShownAgents();
  const projects = useData((s) => s.projects);
  const routines = useRoutines((s) => s.routines);
  const [runs, setRuns] = useState<FlowRun[]>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision reads the runs again
  useEffect(() => {
    let live = true;
    void loadRuns(flow.id).then(
      // An owner's test shows on the Flow's page, not as how the Flow is doing.
      (r) => live && setRuns(r.events.filter((e) => !e.test)),
      () => live && setRuns([]),
    );
    return () => {
      live = false;
    };
  }, [flow.id, props.revision]);
  const drawn = props.kinds?.filter((k): k is StepKind => !isTrigger(k) && k in STEP);
  const { schedule } = props;
  const chips = drawn ?? chipsOf(shapeOfDefinition(flow));
  const crew = drawn?.filter((k) => k === "agent" || k === "routine" || k === "llm").length;
  const agent = drawn ? undefined : agentOf(flow.action, agents, routines);
  const who = drawn
    ? crew
      ? t("flow.crewSteps", { count: crew })
      : undefined
    : flow.action.kind === "agent"
      ? (agent?.name ?? flow.action.agent)
      : flow.action.kind === "routine"
        ? (routines.find((r) => r.id === (flow.action as { routine: string }).routine)?.name ?? flow.action.routine)
        : undefined;
  const last = runs?.[0];
  const lastOutcome = last ? outcomeOf(last, flow.predicates.length) : undefined;
  const project = projects.find((p) => p.id === flow.projectId)?.name ?? flow.projectId;
  // A schedule Flow starts at once; a webhook one opens its page, where its body is filled in.
  const runNow = async () => {
    if (!schedule) return props.onOpen();
    try {
      const r = await runFlowNow(flow);
      notify(t(r.state === "ignored" ? "flow.now.empty" : "flow.now.startedList"), "info");
      props.onChanged();
    } catch {
      notify(t("flow.now.failed"));
    }
  };
  const remove = async () => {
    try {
      await removeFlow(flow);
      notify(t("flow.removed", { name: flow.name }), "info");
    } catch {
      notify(t("flow.removeFailed"));
    }
    props.onChanged();
  };
  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await setEnabled(flow, on);
      props.onChanged();
    } catch (e) {
      notify(issueText(e, undefined, t) ?? t("flow.ed.saveFailed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className={flow.enabled ? "flowrow" : "flowrow is-off"}>
      <button type="button" className="flowrow__open" onClick={props.onOpen}>
        <span className="flowrow__name">
          <FlowStepTile icon={STEP[schedule ? "schedule" : "webhook"].icon} tone="warning" size="lg" />
          <span className="flowrow__text">
            <strong>{flow.name}</strong>
            <span>
              {project} · {schedule ? scheduleName(schedule.cron, t) : t("flow.kind.webhook")}
            </span>
          </span>
        </span>
        <span className="flowrow__chips">
          {chips.map((k, i) => (
            // Chips are positions in the chain.
            // biome-ignore lint/suspicious/noArrayIndexKey: positional
            <FlowStepTile key={i} icon={STEP[k].icon} tone={STEP[k].tone} size="sm" label={t(STEP[k].label)} />
          ))}
          {props.draft && <Badge tone="neutral">{t("flow.card.draft")}</Badge>}
        </span>
        <span className="flowrow__model">
          {who ? (
            <>
              {!drawn && <AgentAvatar name={agent?.name ?? who} blob={blobOf(agent)} size={20} animated={false} />}
              <span>{who}</span>
            </>
          ) : (
            <span className="flowrow__muted">{t("flow.noModel")}</span>
          )}
        </span>
        <span className="flowrow__runs">
          {runs?.length ? (
            <RunBars
              label={t("flow.runsLast")}
              runs={[...runs].reverse().map((e) => {
                const o = outcomeOf(e, flow.predicates.length);
                return {
                  id: e.event_id,
                  state: OUTCOME[o].bar,
                  label: `${runWhen(e.created_at)} · ${t(OUTCOME[o].label)}`,
                };
              })}
            />
          ) : (
            <span className="flowrow__muted">{runs ? t("flow.noRuns") : ""}</span>
          )}
        </span>
        <span className="flowrow__next">
          <span>
            {!flow.enabled
              ? t("flow.off")
              : schedule
                ? schedule.next_at
                  ? nextWhen(schedule.next_at, props.timeZone, t)
                  : t("flow.next.none")
                : t("flow.nextHook")}
          </span>
          {last && (
            <span className={lastOutcome === "failed" ? "flowrow__last is-failed" : "flowrow__last"}>
              {t("flow.last", { when: runWhen(last.created_at) })}
            </span>
          )}
        </span>
      </button>
      <span className="flowrow__actions">
        <Switch
          aria-label={t("flow.toggle", { name: flow.name })}
          checked={flow.enabled}
          disabled={busy}
          onCheckedChange={(on) => void toggle(on)}
        />
        <IconButton
          className="flowrow__edit"
          label={t("flow.edit")}
          icon={<Icons.Pencil size={14} />}
          variant="secondary"
          onClick={props.onEdit}
        />
        <Menu
          align="end"
          trigger={<IconButton label={t("common.more")} icon={<Icons.Ellipsis size={14} />} variant="ghost" />}
          items={[
            ...(flow.enabled && (props.published || !drawn)
              ? [{ label: t("flow.now.run"), icon: <Icons.Play size={14} />, onSelect: () => void runNow() }]
              : []),
            { label: t("flow.edit"), icon: <Icons.Pencil size={14} />, onSelect: props.onEdit },
            { type: "separator" as const },
            {
              label: t("flow.remove"),
              icon: <Icons.Trash2 size={14} />,
              danger: true,
              onSelect: () => setRemoving(true),
            },
          ]}
        />
      </span>
      {removing && (
        <ConfirmDialog
          title={t("flow.removeTitle", { name: flow.name })}
          description={t("flow.removeBody")}
          confirmLabel={t("flow.remove")}
          cancelLabel={t("common.cancel")}
          closeLabel={t("common.close")}
          onConfirm={remove}
          onClose={() => setRemoving(false)}
        />
      )}
    </li>
  );
}
