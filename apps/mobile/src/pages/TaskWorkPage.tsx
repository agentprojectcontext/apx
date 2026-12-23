import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { clock, dayLabel } from "../format";
import type { Task, Workspace } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import type { TaskWorkEntry, TaskWorkPage as WorkPage } from "../protocol";
import type { TaskActions } from "../tasks/TaskMenu";
import { TaskToChat } from "../tasks/TaskToChat";
import { joinWork } from "../tasks/workPages";
import { stepLabel } from "../ui/chat/toolKind";
import { Button, EmptyState, Page, Screen, Spinner, TopBar, useType } from "../ui/kit";
import { makeStyles } from "../ui/theme";

/** What was done on a task, by day, newest first: to look at, or to go on with in a chat. */
export function TaskWorkPage({
  task,
  data,
  back,
  load,
  take,
  openThread,
}: {
  task?: Task | undefined;
  data: Workspace;
  back: () => void;
  load: (taskId: string, before?: string) => Promise<WorkPage>;
  take: TaskActions["toChat"];
  openThread: (id: string) => void;
}) {
  const type = useType();
  const s = useStyles();
  const [log, setLog] = useState<WorkPage>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const id = task?.id;
  // Its chats move while it is worked: the newest page is read again each time one does.
  const moved = data.threads.reduce((at, c) => (c.task_id === id && c.updated_at > at ? c.updated_at : at), "");
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when its chats or the task move, or on a retry.
  useEffect(() => {
    if (!id) return;
    let current = true;
    load(id).then(
      (page) => {
        if (!current) return;
        setFailed(false);
        setLog((had) => (had ? { ...had, entries: joinWork(had.entries, page.entries) } : page));
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [id, task?.activity_at, moved, tries, load]);
  const older = async () => {
    if (!id || !log?.next || busy) return;
    setBusy(true);
    try {
      const page = await load(id, log.next);
      setLog((had) => ({ ...page, entries: joinWork(had?.entries ?? [], page.entries) }));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const entries = log?.entries ?? [];
  const several = new Set(entries.map((e) => e.by)).size > 1;
  const nameOf = (by: string) =>
    by === "owner" ? t("tkYou") : (data.agents.find((agent) => agent.id === by)?.name ?? by);
  // The foot reaches the bar whole: only what scrolls dissolves there.
  const foot = Boolean(task && entries.length);
  return (
    <Page fade={!foot}>
      <TopBar title={t("tkTheWork")} back={back} />
      <Screen gap={0}>
        {task ? <Text style={[type.muted, s.task]}>{task.title}</Text> : null}
        {!log && !failed && task ? <Spinner size={18} /> : null}
        {!task ? <EmptyState title={t("tkGone")} icon="ListChecks" /> : null}
        {log && !entries.length ? <EmptyState title={t("tkWorkEmpty")} icon="Eye" /> : null}
        {entries.map((e, i) => {
          const day = dayLabel(e.at);
          const above = entries[i - 1];
          return (
            <View key={e.id}>
              {above && dayLabel(above.at) === day ? null : (
                <Text accessibilityRole="header" style={s.day}>
                  {day}
                </Text>
              )}
              <View style={s.line}>
                <Text style={s.time}>{clock(e.at)}</Text>
                <View style={s.words}>
                  <Text style={[s.text, e.kind === "stage" && s.stage]}>
                    {e.kind === "step" ? stepLabel(e.tool ?? "", e.text) : e.text}
                  </Text>
                  <Under entry={e} by={several ? nameOf(e.by) : undefined} />
                </View>
              </View>
            </View>
          );
        })}
        {failed ? (
          <View accessibilityRole="alert" style={s.foot}>
            <Text style={type.body}>{t("tkWorkError")}</Text>
            <Button label={t("retry")} size="sm" variant="secondary" onPress={() => setTries((n) => n + 1)} />
          </View>
        ) : log?.next ? (
          <View style={s.foot}>
            <Button label={t("tkOlder")} size="sm" variant="secondary" busy={busy} onPress={() => void older()} />
          </View>
        ) : null}
      </Screen>
      {task && foot ? <TaskToChat task={task} data={data} take={take} openThread={openThread} /> : null}
    </Page>
  );
}

const stateOf = (e: TaskWorkEntry): Key | undefined => {
  if (e.kind === "stage") return e.state === "done" ? "tkWorkStageDone" : "tkWorkStageBegun";
  return e.status === "error" ? "tkWorkFailed" : e.status === "running" ? "tkStageDoing" : undefined;
};

/** What a line needs said under it: how it stands, and who, when several worked it. */
function Under({ entry, by }: { entry: TaskWorkEntry; by: string | undefined }) {
  const type = useType();
  const s = useStyles();
  const state = stateOf(entry);
  const words = [state && t(state), by].filter(Boolean).join(" · ");
  return words ? <Text style={[type.meta, entry.status === "error" && s.failed]}>{words}</Text> : null;
}

const useStyles = makeStyles((theme) => ({
  task: { marginBottom: 8 },
  day: { color: theme.fg, fontSize: 15, fontWeight: "600", marginTop: 10, marginBottom: 12 },
  line: { flexDirection: "row", gap: 12, paddingBottom: 16 },
  time: { width: 48, color: theme.fgSubtle, fontSize: 13, lineHeight: 20, fontVariant: ["tabular-nums"] },
  words: { flex: 1, gap: 2 },
  text: { color: theme.fg, fontSize: 15, lineHeight: 20 },
  stage: { fontWeight: "600" },
  failed: { color: theme.danger },
  foot: { gap: 10, paddingVertical: 8, alignItems: "flex-start" },
}));
