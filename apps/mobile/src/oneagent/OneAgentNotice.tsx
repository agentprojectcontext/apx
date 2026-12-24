// Every project with one agent (DECISIONS.md#d-322): what changes and the owner's start, how it goes, how it ended.
import { randomUUID } from "expo-crypto";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Agent, Project } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import {
  type ApxClient,
  type CoreEvent,
  type HatsPreview,
  type HatsState,
  type HatsSwitch,
  hatsStep,
} from "../protocol";
import { Icon, type IconName } from "../ui/Icon";
import { AgentAvatar, BottomSheet, Button, HatMark, ListRow, ProjectAvatar, Spinner } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

const FIRST = 4;
const HATS = 5;
const NAMES = 4;
type Row = HatsSwitch["projects"][number];
type Picks = Readonly<Record<string, string | undefined>>;
/** The one the owner picked while it is still in the project, else the one proposed. */
const staysIn = (p: HatsPreview, picks: Picks): HatsPreview["agent"] =>
  p.agents.find((a) => a.id === picks[p.project]) ?? p.agent;
type Known = { agents: Agent[]; projects: Project[] };

export function OneAgentNotice({
  client,
  online,
  listen,
  agents,
  projects,
  openRoutines,
}: Known & {
  client: ApxClient;
  online: boolean;
  listen: (cb: (event: CoreEvent) => void) => () => void;
  openRoutines: () => void;
}) {
  const [state, setState] = useState<HatsState>();
  const [hidden, setHidden] = useState<string>();
  const load = useCallback(
    () =>
      void client.call("projects.hats_switch", {}).then(
        (s) => setState(s),
        // An older core asks nothing.
        () => undefined,
      ),
    [client],
  );
  useEffect(() => {
    if (!online) return;
    load();
    return listen((event) => event.type === "team.updated" && load());
  }, [online, listen, load]);
  const step = state && hatsStep(state);
  const last = state?.switch;
  const known = { agents, projects };
  if (!step || (step !== "ask" && !last)) return null;
  if (step === "going" && hidden === last?.id) return null;
  const hide = () => setHidden(last?.id);
  const seen = () => {
    if (!last) return;
    setState({ due: [], switch: { ...last, seen: true } });
    client.call("projects.hats_seen", { id: last.id }, randomUUID()).catch(() => undefined);
  };
  // Android's Back: the question is answered, not closed.
  const back = { ask: () => undefined, going: hide, done: seen }[step];
  let page: ReactNode;
  if (step === "ask")
    page = (
      <Ask
        {...known}
        client={client}
        due={state?.due ?? []}
        failed={last?.state === "stopped" ? last.error : undefined}
        onStarted={(s) => setState({ due: [], switch: s })}
      />
    );
  else if (last && step === "going") page = <Going {...known} now={last} onHide={hide} />;
  else if (last) page = <Done {...known} client={client} now={last} onSeen={seen} openRoutines={openRoutines} />;
  // One window for the three: iOS goes black when one closes while the next opens.
  return (
    <Modal animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={back}>
      {page}
    </Modal>
  );
}

/** The whole screen: a title, what scrolls and the button that answers it. */
function Sheet({
  title,
  lead,
  note,
  action,
  children,
}: {
  title: string;
  lead: string;
  note?: string;
  action: ReactNode;
  children: ReactNode;
}) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.root, { paddingTop: insets.top + 16 }]}>
      <ScrollView contentContainerStyle={s.body} showsVerticalScrollIndicator={false}>
        <Text accessibilityRole="header" style={s.title}>
          {title}
        </Text>
        <Text style={s.muted}>{lead}</Text>
        {children}
      </ScrollView>
      <View style={[s.foot, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        {note ? <Text style={s.note}>{note}</Text> : null}
        {action}
      </View>
    </View>
  );
}

/** Some names, and how many more. */
const namesOf = (list: readonly string[]): string => {
  const once = [...new Set(list)];
  const over = once.length - NAMES;
  return (over > 1 ? [...once.slice(0, NAMES), t("oaNamesMore", { n: over })] : once).join(", ");
};

const PROBLEM: Record<"no_room" | "copy_failed" | "start", Key> = {
  no_room: "oaErrorRoom",
  copy_failed: "oaErrorCopy",
  start: "oaErrorStart",
};

function Ask({
  client,
  due,
  failed,
  agents,
  onStarted,
}: Known & {
  client: ApxClient;
  due: string[];
  failed: HatsSwitch["error"];
  onStarted: (s: HatsSwitch) => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  const [seen, setSeen] = useState<HatsPreview[]>();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"start">();
  const [picking, setPicking] = useState<HatsPreview>();
  // Who the owner picked in each project: shown at once, and kept when the list is read again.
  const [picks, setPicks] = useState<Picks>({});
  const picked = useRef(picks);
  const setPick = (project: string, agent: string | undefined) => {
    picked.current = { ...picked.current, [project]: agent };
    setPicks(picked.current);
  };
  const read = useCallback(async () => {
    try {
      const { projects } = await client.call("projects.hats_all", {});
      const list = projects.filter((p) => p.agent && due.includes(p.project));
      setSeen(
        await Promise.all(
          list.map((p) => {
            const agent = staysIn(p, picked.current)?.id;
            if (!agent || agent === p.agent?.id) return p;
            return client.call("projects.hats_preview", { project: p.project, agent }).catch(() => p);
          }),
        ),
      );
    } catch {
      // Read again with the next change.
    }
  }, [client, due]);
  useEffect(() => void read(), [read]);
  if (!seen?.length) return null;
  const pick = async (project: string, agent: string) => {
    const before = picked.current[project];
    setPick(project, agent);
    // An answer for one they changed again since is not theirs any more.
    const still = () => picked.current[project] === agent;
    try {
      const p = await client.call("projects.hats_preview", { project, agent });
      if (still()) setSeen((list) => list?.map((x) => (x.project === project ? p : x)));
    } catch {
      if (!still()) return;
      setPick(project, before);
      void read();
    }
  };
  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const chosen = seen.flatMap((p) => {
        const agent = staysIn(p, picks)?.id;
        return agent ? [{ project: p.project, agent }] : [];
      });
      onStarted(await client.call("projects.hats_start", { id: randomUUID(), projects: chosen }, randomUUID()));
    } catch {
      setError("start");
      setBusy(false);
      void read();
    }
  };
  const agentOf = (id: string | undefined) => agents.find((a) => a.id === id);
  const toRead = seen.reduce((n, p) => n + p.chats_read_only, 0);
  const answers = seen.flatMap((p) => p.answers.map((a) => a.name));
  const limits = seen.flatMap((p) => p.limits.flatMap((l) => agentOf(l.hat)?.name ?? []));
  const asks = seen.flatMap((p) => p.routines.filter((r) => r.asks_more).map((r) => r.name));
  const facts: Array<[IconName, string]> = [
    ["Check", t("oaGoes")],
    ...(toRead ? [["MessageCircle", t("oaChats", { n: toRead })] as [IconName, string]] : []),
    ...(answers.length ? [["Users", t("oaAnswers", { names: namesOf(answers) })] as [IconName, string]] : []),
    ...(limits.length ? [["KeyRound", t("oaLimits", { names: namesOf(limits) })] as [IconName, string]] : []),
    ...(asks.length ? [["Bell", t("oaAsks", { names: namesOf(asks) })] as [IconName, string]] : []),
    ["Pencil", t("oaWords")],
  ];
  const more = seen.length - FIRST;
  const problem = error ?? failed;
  return (
    <Sheet
      title={t("oaTitle")}
      lead={t("oaLead")}
      note={t("oaNote")}
      action={<Button style={s.wide} label={t("oaStart")} busy={busy} onPress={() => void start()} />}
    >
      {problem ? (
        <Text accessibilityRole="alert" style={s.alert}>
          {t(PROBLEM[problem])}
        </Text>
      ) : null}
      <View>
        {(all || more < 1 ? seen : seen.slice(0, FIRST)).map((p, i) => (
          <Pressable
            key={p.project}
            accessibilityRole="button"
            accessibilityLabel={t("oaRow", { agent: staysIn(p, picks)?.name ?? "", project: p.project_name })}
            disabled={busy}
            onPress={() => setPicking(p)}
            style={({ pressed }) => [s.row, i > 0 && s.line, pressed && s.pressed]}
          >
            <Who agent={agentOf(staysIn(p, picks)?.id)} project={p.project_name} changes />
            <View style={s.hats}>
              {p.hats.slice(0, HATS).map((h) => (h.look ? <HatMark key={h.id} look={h.look} size={22} /> : null))}
              {p.hats.length > HATS ? <Text style={s.muted}>+{p.hats.length - HATS}</Text> : null}
            </View>
          </Pressable>
        ))}
      </View>
      {!all && more > 0 ? (
        <Button
          style={s.wide}
          variant="ghost"
          size="sm"
          label={t("oaMore", { n: more })}
          onPress={() => setAll(true)}
        />
      ) : null}
      {facts.map(([icon, text]) => (
        <View key={icon} style={s.fact}>
          <Icon name={icon} size={17} color={theme.fgMuted} />
          <Text style={s.factText}>{text}</Text>
        </View>
      ))}
      {picking ? (
        <BottomSheet title={t("oaWho", { project: picking.project_name })} onClose={() => setPicking(undefined)}>
          {(dismiss) =>
            picking.agents.map((a) => {
              const agent = agentOf(a.id);
              const on = a.id === staysIn(picking, picks)?.id;
              return (
                <ListRow
                  key={a.id}
                  label={a.name}
                  {...(agent?.role ? { sub: agent.role } : {})}
                  leading={<AgentAvatar name={a.name} blob={agent?.blob} id={a.id} size={40} />}
                  chevron={false}
                  selected={on}
                  trailing={on ? <Icon name="Check" size={17} color={theme.fg} /> : null}
                  onPress={() => dismiss(() => !on && void pick(picking.project, a.id))}
                />
              );
            })
          }
        </BottomSheet>
      ) : null}
    </Sheet>
  );
}

const WAITS: Record<NonNullable<Row["waits"]>[number]["code"], Key> = {
  active_work: "oaWaitsWork",
  kept_work: "oaWaitsKept",
  folder_missing: "oaWaitsFolder",
  agent_move: "oaWaitsMove",
  no_agents: "oaWaiting",
};
const waitsFor = (p: Row): string | undefined => {
  const w = p.waits?.[0];
  return w && t(WAITS[w.code], { names: w.names.join(", ") });
};
const rowsOf = (now: HatsSwitch) => now.projects.filter((p) => p.state !== "skipped");

function Going({ now, onHide, agents, projects }: Known & { now: HatsSwitch; onHide: () => void }) {
  const theme = useTheme();
  const s = useStyles();
  const rows = rowsOf(now);
  // One at a time, in order: the first still to do is the one under way.
  const current = now.state === "going" ? rows.find((p) => p.state === "waiting" && !p.waits) : undefined;
  return (
    <Sheet
      title={t("oaGoing")}
      lead={t(now.state === "copying" ? "oaCopying" : "oaGoingLead")}
      note={t("oaCount", { done: rows.filter((p) => p.state !== "waiting").length, all: rows.length })}
      action={<Button style={s.wide} variant="secondary" label={t("oaKeepUsing")} onPress={onHide} />}
    >
      <View>
        {rows.map((p, i) => (
          <View key={p.project} style={[s.row, i > 0 && s.line]}>
            <Who
              agent={agents.find((a) => a.id === p.agent)}
              project={projects.find((x) => x.id === p.project)?.name ?? ""}
              note={
                waitsFor(p) ?? t(p.state === "failed" ? "oaFailed" : p.state === "waiting" ? "oaWaiting" : "oaDone")
              }
            />
            {p === current ? (
              <Spinner size={18} />
            ) : p.state === "done" ? (
              <Icon name="Check" size={18} color={theme.fg} />
            ) : null}
          </View>
        ))}
      </View>
    </Sheet>
  );
}

function Done({
  client,
  now,
  onSeen,
  openRoutines,
  agents,
  projects,
}: Known & { client: ApxClient; now: HatsSwitch; onSeen: () => void; openRoutines: () => void }) {
  const s = useStyles();
  const [busy, setBusy] = useState<string>();
  const agentOf = (p: Row) => agents.find((a) => a.id === p.agent);
  const nameOf = (p: Row) => projects.find((x) => x.id === p.project)?.name ?? "";
  const rows = rowsOf(now);
  const retry = (p: Row) => {
    setBusy(p.project);
    client
      .call(
        "projects.hats_start",
        { id: randomUUID(), projects: [{ project: p.project, agent: p.agent }] },
        randomUUID(),
      )
      .catch((e) => Alert.alert(t("oaFailed"), e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(undefined));
  };
  return (
    <Sheet
      title={t("oaDoneTitle")}
      lead={t("oaDoneLead")}
      action={<Button style={s.wide} label={t("oaOk")} onPress={onSeen} />}
    >
      {rows
        .filter((p) => p.state === "done" && p.asks_more?.length)
        .map((p) => (
          <View key={p.project} style={s.asked}>
            <Text style={s.askedTitle}>{t("oaAsked", { project: nameOf(p) })}</Text>
            <Text style={s.askedText}>
              {t("oaAskedBody", { agent: agentOf(p)?.name ?? "", names: namesOf(p.asks_more ?? []) })}
            </Text>
            <Button
              variant="secondary"
              size="sm"
              style={s.start}
              label={t("oaSeeRoutines")}
              onPress={() => {
                onSeen();
                openRoutines();
              }}
            />
          </View>
        ))}
      <View>
        {rows.map((p, i) => (
          <View key={p.project} style={[s.row, i > 0 && s.line]}>
            <Who
              agent={agentOf(p)}
              project={nameOf(p)}
              note={
                waitsFor(p) ??
                (p.state === "failed"
                  ? t("oaFailed")
                  : p.answers?.length
                    ? t("oaAnswers", { names: namesOf(p.answers) })
                    : undefined)
              }
            />
            {p.state === "failed" ? (
              <Button
                variant="secondary"
                size="sm"
                label={t("oaRetry")}
                busy={busy === p.project}
                onPress={() => retry(p)}
              />
            ) : null}
          </View>
        ))}
      </View>
    </Sheet>
  );
}

function Who({
  agent,
  project,
  note,
  changes,
}: {
  agent: Agent | undefined;
  project: string;
  note?: string | undefined;
  /** Pressing it picks another. */
  changes?: boolean;
}) {
  const theme = useTheme();
  const s = useStyles();
  return (
    <>
      <AgentAvatar name={agent?.name ?? ""} blob={agent?.blob} id={agent?.id} size={44} />
      <View style={s.who}>
        <View style={s.project}>
          <Text style={[s.name, s.shrink]}>{agent?.name}</Text>
          {changes ? <Icon name="ChevronDown" size={14} color={theme.fgSubtle} /> : null}
        </View>
        <View style={s.project}>
          <ProjectAvatar name={project} size={17} />
          <Text numberOfLines={1} style={[s.muted, s.shrink]}>
            {project}
          </Text>
        </View>
        {note ? <Text style={s.muted}>{note}</Text> : null}
      </View>
    </>
  );
}

const useStyles = makeStyles((theme) => ({
  root: { flex: 1, backgroundColor: theme.bg },
  body: { paddingHorizontal: 18, paddingBottom: 20, gap: 14 },
  title: { color: theme.fg, fontSize: 24, lineHeight: 30, fontWeight: "700" },
  muted: { color: theme.fgMuted, fontSize: 14, lineHeight: 20 },
  shrink: { flexShrink: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 68, paddingVertical: 10 },
  line: { borderTopWidth: 1, borderColor: theme.border },
  pressed: { opacity: 0.6 },
  who: { flex: 1, gap: 2 },
  name: { color: theme.fg, fontSize: 16, fontWeight: "600" },
  project: { flexDirection: "row", alignItems: "center", gap: 6 },
  hats: { flexDirection: "row", alignItems: "center", gap: 3 },
  fact: { flexDirection: "row", gap: 12 },
  factText: { flex: 1, color: theme.fg, fontSize: 15, lineHeight: 21 },
  alert: {
    padding: 14,
    borderRadius: theme.radiusLg,
    overflow: "hidden",
    backgroundColor: theme.tones.warning.bg,
    color: theme.tones.warning.fg,
    fontSize: 14,
    lineHeight: 20,
  },
  asked: { gap: 6, padding: 14, borderRadius: theme.radiusLg, backgroundColor: theme.tones.warning.bg },
  askedTitle: { color: theme.tones.warning.fg, fontSize: 15, fontWeight: "600" },
  askedText: { color: theme.fg, fontSize: 14, lineHeight: 20 },
  start: { alignSelf: "flex-start", marginTop: 4 },
  wide: { alignSelf: "stretch" },
  foot: { gap: 10, paddingHorizontal: 18, paddingTop: 14, borderTopWidth: 1, borderColor: theme.border },
  note: { color: theme.fgMuted, fontSize: 13, textAlign: "center" },
}));
