import { useEffect, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { listWhen, textOrder } from "../format";
import { chatPreview, ofTask, stateMark } from "../hooks/chatSelectors";
import type { Engine, NativeSession, Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { EngineIcon } from "../ui/EngineIcon";
import { Icon } from "../ui/Icon";
import { BottomSheet, Button, Dot, EmptyState, ListRow, Screen, Spinner, useType } from "../ui/kit";
import { TaskMark } from "../ui/TaskMark";
import { makeStyles, useTheme } from "../ui/theme";

/** What shows of each list before "See all". */
const FEW = 5;
/** The last folder of a path: enough to tell sessions apart without showing the whole machine path. */
const folderOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export function SessionsPage({
  data,
  open,
  create,
  load,
  resume,
}: {
  data: Workspace;
  open: (thread: Thread) => void;
  create: (engine: string, project: string) => Promise<Thread>;
  load: (engine: string) => Promise<void>;
  resume: (engine: string, id: string) => Promise<Thread>;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [picking, setPicking] = useState<Engine>();
  const engines = data.engines.filter((engine) => engine.id !== "native" && engine.installed);
  const local = data.projects.filter((project) => project.path && project.registered !== false);
  const fail = (error: unknown) =>
    Alert.alert(t("couldNotStart"), error instanceof Error ? error.message : String(error));
  return (
    <Screen gap={14}>
      <Text style={[type.meta, s.lead]}>{t("sessionsLead")}</Text>
      {engines.map((engine) => (
        <EngineCard
          key={engine.id}
          engine={engine}
          data={data}
          open={open}
          create={() => setPicking(engine)}
          load={load}
          resume={(id) => void resume(engine.id, id).then(open).catch(fail)}
        />
      ))}
      {engines.length === 0 ? (
        <EmptyState title={t("engineMissing")} body={t("connectEngineHow")} icon="Terminal" />
      ) : null}
      <Pressable
        accessibilityRole="button"
        onPress={() => Alert.alert(t("connectEngine"), t("connectEngineHow"))}
        style={({ pressed }) => [s.connect, pressed && { backgroundColor: theme.fill }]}
      >
        <Icon name="Plus" size={16} color={theme.fgMuted} />
        <Text style={s.connectText}>{t("connectEngine")}</Text>
      </Pressable>
      <Text style={[type.meta, { textAlign: "center" }]}>{t("otherEngines")}</Text>
      {picking ? (
        <BottomSheet title={t("newSessionIn", { engine: picking.label })} onClose={() => setPicking(undefined)}>
          {local.length ? (
            local.map((project) => (
              <ListRow
                key={project.id}
                label={project.name}
                sub={project.path ? folderOf(project.path) : undefined}
                leading={<Icon name="Folder" size={18} color={theme.fgMuted} />}
                onPress={() => {
                  const engine = picking;
                  setPicking(undefined);
                  void create(engine.id, project.id).then(open).catch(fail);
                }}
              />
            ))
          ) : (
            <Text style={[type.muted, { padding: 12 }]}>{t("noLocalProjects")}</Text>
          )}
        </BottomSheet>
      ) : null}
    </Screen>
  );
}

function EngineCard({
  engine,
  data,
  open,
  create,
  load,
  resume,
}: {
  engine: Engine;
  data: Workspace;
  open: (thread: Thread) => void;
  create: () => void;
  load: (engine: string) => Promise<void>;
  resume: (id: string) => void;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const threads = data.threads
    .filter((thread) => thread.engine === engine.id && !thread.archived)
    .sort((a, b) => textOrder(b.updated_at, a.updated_at));
  // Sessions started outside APX (sessions.native already leaves out the ones APX resumed).
  const native = data.sessions[engine.id] ?? [];
  const [all, setAll] = useState(false);
  const shown = all ? undefined : FEW;
  const more = threads.length + native.length - Math.min(threads.length, FEW) - Math.min(native.length, FEW);
  useEffect(() => void load(engine.id), [load, engine.id]);
  const status = engine.logged_in ? "engineConnected" : engine.installed ? "engineSignedOut" : "engineMissing";
  return (
    <View style={s.card}>
      <View style={s.head}>
        <EngineIcon engine={engine.id} size={36} shape="tile" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.name}>{engine.label}</Text>
          <View style={s.status}>
            <Dot color={engine.logged_in ? theme.brand : engine.installed ? theme.warning : theme.fgSubtle} />
            <Text numberOfLines={1} style={type.meta}>
              {t(status)}
            </Text>
          </View>
        </View>
        <Button
          label={t("newSession")}
          icon="Plus"
          size="sm"
          variant="secondary"
          onPress={create}
          disabled={!engine.installed}
        />
      </View>
      {threads.slice(0, shown).map((thread) => (
        <SessionRow key={thread.id} thread={thread} data={data} onPress={() => open(thread)} />
      ))}
      {native.slice(0, shown).map((item) => (
        <NativeRow key={item.id} session={item} onPress={() => resume(item.id)} />
      ))}
      {!all && more > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAll(true)}
          style={({ pressed }) => [s.row, pressed && { backgroundColor: theme.fill }]}
        >
          <Text style={s.connectText}>{t("moreSessions", { n: more })}</Text>
        </Pressable>
      ) : null}
      {!threads.length && !native.length ? <Text style={[type.meta, s.none]}>{t("noSessions")}</Text> : null}
    </View>
  );
}

function SessionRow({ thread, data, onPress }: { thread: Thread; data: Workspace; onPress: () => void }) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const mark = stateMark(thread.state);
  const failed = mark === "failed";
  const queued = mark === "queued";
  const project = data.projects.find((item) => item.id === thread.project_id)?.name;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: theme.fill }]}
    >
      <View style={s.mark}>
        {queued ? (
          <Icon name="Clock" size={16} color={theme.fgSubtle} />
        ) : mark === "working" ? (
          <Spinner size={14} color={theme.brand} />
        ) : (
          <Icon name={failed ? "TriangleAlert" : "Check"} size={16} color={failed ? theme.danger : theme.fgSubtle} />
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={s.titled}>
          {ofTask(thread, data) ? <TaskMark /> : null}
          <Text numberOfLines={1} style={s.title}>
            {thread.title}
          </Text>
        </View>
        <Text numberOfLines={1} style={[s.sub, failed && { color: theme.danger }]}>
          {[project, queued ? t("queued") : undefined, chatPreview(thread)].filter(Boolean).join(" · ")}
        </Text>
      </View>
      <Text style={type.meta}>{listWhen(thread.updated_at)}</Text>
    </Pressable>
  );
}

function NativeRow({ session, onPress }: { session: NativeSession; onPress: () => void }) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={t("resume")}
      onPress={onPress}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: theme.fill }]}
    >
      <View style={s.mark}>
        <Icon name="History" size={16} color={theme.fgSubtle} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={s.title}>
          {session.title}
        </Text>
        <Text numberOfLines={1} style={s.sub}>
          {[session.app, folderOf(session.cwd)].filter(Boolean).join(" · ")}
        </Text>
      </View>
      <Text style={type.meta}>{listWhen(session.updated_at)}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((theme) => ({
  lead: { paddingTop: 8, paddingHorizontal: 4 },
  card: {
    borderRadius: theme.radiusLg,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    overflow: "hidden",
  },
  head: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14 },
  name: { color: theme.fg, fontSize: 15, fontWeight: "600" },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderTopWidth: 1,
    borderColor: theme.border,
  },
  mark: { width: 20, alignItems: "center" },
  titled: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flexShrink: 1, color: theme.fg, fontSize: 14 },
  sub: { color: theme.fgSubtle, fontSize: 12, fontFamily: theme.mono },
  none: { paddingHorizontal: 14, paddingBottom: 14 },
  connect: {
    height: 52,
    borderRadius: theme.radiusLg,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: theme.borderStrong,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  connectText: { color: theme.fgMuted, fontSize: 14 },
}));
