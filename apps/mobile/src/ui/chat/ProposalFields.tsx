import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type CatalogEngine, type ModelChoice, splitRef } from "../../chat/models";
import { dueWhen } from "../../format";
import type { OfferAnswer, WorkOffer } from "../../hooks/answerWorkOffer";
import type { Agent } from "../../hooks/useWorkspace";
import { type Key, t } from "../../i18n";
import { type ApxClient, hatName, hatsOf, offeredHat, offersHats, offerText, type Result } from "../../protocol";
import { momentOf, pickerValue } from "../../tasks/when";
import { DateSheet } from "../DateSheet";
import { Icon } from "../Icon";
import { AgentAvatar, HatMark } from "../kit";
import { ModelSheet } from "../ModelSheet";
import { OptionSheet } from "../OptionSheet";
import { makeStyles, useTheme } from "../theme";

export type Destination = {
  part: WorkOffer;
  agents: Agent[];
  former: Agent[];
  projects: readonly { id: string; name: string; hats?: string }[];
  client: ApxClient | undefined;
};
type Mode = NonNullable<OfferAnswer["mode"]>;
type Sheet = "who" | "project" | "hat" | "model" | "mode" | "start" | "due";
const modes: Record<Mode, Key> = {
  manual: "offerManual",
  auto: "router",
  accept_edits: "offerEdits",
  plan: "offerPlan",
  total: "offerTotal",
};
const labels: Record<Sheet, Key> = {
  who: "offerAgent",
  project: "tkProject",
  hat: "hatRow",
  model: "offerModel",
  mode: "offerMode",
  start: "offerWhen",
  due: "tkDue",
};
const none = "~none";
const hatMark = (hat: Agent, size: number) => (hat.look ? <HatMark look={hat.look} size={size} /> : null);
function useDetails({ client, part }: Destination) {
  const [task, setTask] = useState<Result<"tasks.get">["task"]>();
  const [revision, refresh] = useState(0);
  const readKey = `${part.task_updated_at ?? ""}:${revision}`;
  useEffect(() => {
    let live = true;
    if (readKey && part.state === "offered" && part.task_id && client) {
      void client
        .call("tasks.get", { task: part.task_id })
        .then((r) => {
          if (live) setTask(r.task);
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [client, part.task_id, part.state, readKey]);
  return { task, refresh: () => refresh((v) => v + 1) };
}
export function useProposal(props: Destination) {
  const { part, agents, former, projects } = props;
  const { task, refresh } = useDetails(props);
  const [expanded, expand] = useState(false);
  const [sheet, show] = useState<Sheet>();
  const [edit, change] = useState<Partial<OfferAnswer>>({});
  const capture = task?.proposal_intent === "capture";
  const agent = agents.find((a) => a.id === (edit.assignee ?? task?.assignee ?? part.agent_id));
  const project = edit.project === undefined ? (task?.project_id ?? part.project_id) : edit.project;
  const place = projects.find((p) => p.id === project);
  const projectName = place?.name ?? t("defaultProject");
  const chat = { id: part.offer_id, kind: project ? "code" : "loose", agent_ids: agent ? [agent.id] : [] };
  const offered = !part.engine && offersHats({ ...chat, ...(project ? { project_id: project } : {}) }, projects, agent);
  const hats = offered ? hatsOf(former, project ?? undefined) : [];
  const legacy = !part.hat && !edit.assignee && edit.project === undefined ? offeredHat(hats, part.brief) : undefined;
  const hat = hats.find((h) => h.id === (edit.hat === undefined ? (task?.hat ?? part.hat ?? legacy) : edit.hat));
  const model =
    edit.model_choice === undefined
      ? (task?.model_choice ?? (part.engine ? { model: part.model ?? part.engine, router: false } : undefined))
      : edit.model_choice;
  const ref = (model ?? hat?.model_choice ?? agent?.model_choice)?.model;
  const modelLabel = ref ? (splitRef(ref).model ?? ref) : t("offerAuto");
  const mode = edit.mode === undefined ? task?.mode : edit.mode;
  const start = edit.start_at === undefined ? pickerValue(task?.start_at) : (edit.start_at ?? undefined);
  const due = edit.due_at === undefined ? pickerValue(task?.due_at) : (edit.due_at ?? undefined);
  const invalid = Boolean(start && due && momentOf(start) > momentOf(due));
  const fields: Partial<OfferAnswer> = { ...edit, ...(legacy && edit.hat === undefined ? { hat: legacy } : {}) };
  const chooseAgent = () => {
    expand(true);
    show("who");
  };
  const select = (value: string) => {
    const id = value === none ? null : value;
    if (sheet === "who") {
      const next = agents.find((a) => a.id === value);
      change({
        ...edit,
        assignee: value,
        project: next?.project_id ?? project ?? null,
        hat: null,
        model_choice: undefined,
        mode: undefined,
      });
    } else if (sheet === "project") change({ ...edit, project: id, hat: null });
    else if (sheet === "hat") change({ ...edit, hat: id });
    else if (sheet === "mode") change({ ...edit, mode: id as Mode | null });
  };
  const s = useStyles();
  const theme = useTheme();
  const row = (key: Sheet, value: string, disabled = false, leading?: ReactNode) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t(labels[key])}: ${value}`}
      disabled={disabled}
      style={s.row}
      onPress={() => show(key)}
    >
      <Text style={s.label}>{t(labels[key])}</Text>
      {leading}
      <Text numberOfLines={2} style={s.value}>
        {value}
      </Text>
      {!disabled ? <Icon name="ChevronDown" color={theme.fgMuted} size={14} /> : null}
    </Pressable>
  );
  const view = (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={t("offerHint")}
        accessibilityState={{ expanded }}
        onPress={() => expand(!expanded)}
        style={s.summary}
      >
        <Text style={s.short} numberOfLines={1}>
          {projectName}
        </Text>
        {!capture ? (
          <>
            <Text style={s.short}>·</Text>
            {agent ? <AgentAvatar id={agent.id} name={agent.name} blob={agent.blob} size={20} /> : null}
            <Text style={s.short} numberOfLines={1}>
              {agent?.name ?? t("offerUnassigned")}
            </Text>
            {hat ? (
              <View accessible accessibilityRole="image" accessibilityLabel={hatName(hat)}>
                {hatMark(hat, 20)}
              </View>
            ) : null}
            {agent ? (
              <Text numberOfLines={1} style={s.short}>
                · {modelLabel}
              </Text>
            ) : null}
          </>
        ) : null}
        <Icon name={expanded ? "ChevronUp" : "ChevronDown"} color={theme.fg} size={16} />
      </Pressable>
      {expanded ? (
        <View style={s.panel}>
          {!capture ? row("who", agent?.name ?? t("offerUnassigned")) : null}
          {row("project", projectName, !!agent?.project_id && !capture)}
          {!capture ? (
            <>
              {row("hat", hat ? hatName(hat) : t("hatNone"), !hats.length, hat && hatMark(hat, 20))}
              {row("model", modelLabel)}
              {row("mode", mode ? t(modes[mode]) : t("offerInherit"))}
              {row("start", start ? dueWhen(momentOf(start).toISOString()) : t("tkStartsNow"))}
            </>
          ) : null}
          {row("due", due ? dueWhen(momentOf(due).toISOString()) : "—")}
        </View>
      ) : null}
      {invalid ? (
        <Text accessibilityRole="alert" style={s.warning}>
          {t("offerInvalid")}
        </Text>
      ) : null}
      {(part.untrusted || task?.proposal_from) && mode && mode !== "manual" && mode !== "plan" ? (
        <Text style={s.warning}>{t("offerWarn")}</Text>
      ) : null}
      {sheet ? (
        <Pick
          {...props}
          sheet={sheet}
          hats={hats}
          reviewer={task?.reviewer}
          agent={agent}
          current={model ?? undefined}
          start={start}
          due={due}
          pick={select}
          update={(patch) => change({ ...edit, ...patch })}
          close={() => show(undefined)}
        />
      ) : null}
    </>
  );
  return {
    view,
    refresh,
    fields,
    chooseAgent,
    capture,
    invalid,
    ready: capture || !!agent,
    dated: !!(start || due),
    later: start && momentOf(start) > new Date(),
    version: task?.updated_at ?? part.task_updated_at,
    needsBrief: !!task && !capture && !task.description?.trim(),
    title: task?.title ?? part.title,
    detail: task?.description || offerText(part.brief, legacy) || task?.goal || part.title,
  };
}
function Pick({
  sheet,
  agents,
  projects,
  hats,
  agent,
  client,
  reviewer,
  current,
  start,
  due,
  pick,
  update,
  close,
}: Destination & {
  sheet: Sheet;
  hats: Agent[];
  agent: Agent | undefined;
  reviewer: string | undefined;
  current: ModelChoice | undefined;
  start: string | undefined;
  due: string | undefined;
  pick: (id: string) => void;
  update: (patch: Partial<OfferAnswer>) => void;
  close: () => void;
}) {
  const load = useCallback(
    async () => (client ? ((await client.call("models.list", {})).engines as CatalogEngine[]) : []),
    [client],
  );
  const title = t(labels[sheet]);
  if (sheet === "model")
    return (
      <ModelSheet
        {...(current ? { current } : {})}
        agentName={agent?.name ?? t("agent")}
        loadCatalog={load}
        onPick={(v) => {
          update({ model_choice: v });
          close();
        }}
        onClose={close}
      />
    );
  if (sheet === "start" || sheet === "due") {
    const value = sheet === "start" ? start : due;
    return (
      <DateSheet
        title={title}
        {...(value ? { value } : {})}
        onPick={(v) => {
          update(sheet === "start" ? { start_at: v ?? null } : { due_at: v ?? null });
          close();
        }}
        onClose={close}
      />
    );
  }
  const options =
    sheet === "who"
      ? agents
          .filter((a) => !a.is_hat && a.id !== reviewer)
          .map((a) => ({
            value: a.id,
            label: a.name,
            sub: projects.find((p) => p.id === a.project_id)?.name ?? t("defaultProject"),
            leading: <AgentAvatar id={a.id} name={a.name} blob={a.blob} size={24} />,
          }))
      : sheet === "project"
        ? [{ value: none, label: t("defaultProject") }, ...projects.map((p) => ({ value: p.id, label: p.name }))]
        : sheet === "hat"
          ? [
              { value: none, label: t("hatNone") },
              ...hats.map((h) => ({ value: h.id, label: hatName(h), leading: hatMark(h, 24) })),
            ]
          : [
              { value: none, label: t("offerInherit") },
              ...Object.entries(modes).map(([value, key]) => ({ value, label: t(key) })),
            ];
  return <OptionSheet title={title} options={options} onPick={pick} onClose={close} />;
}
const useStyles = makeStyles((theme) => ({
  summary: {
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    backgroundColor: theme.fill,
    borderRadius: theme.radiusLg,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  short: { color: theme.fg, fontSize: 14, flexShrink: 1 },
  panel: { paddingHorizontal: 12, backgroundColor: theme.fill, borderRadius: theme.radiusLg },
  row: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  label: { width: "36%", color: theme.fgMuted, fontSize: 14 },
  value: { flex: 1, color: theme.fg, fontSize: 14 },
  warning: { color: theme.danger, fontSize: 14 },
}));
