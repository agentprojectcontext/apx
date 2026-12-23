import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type TakeRefusal, type TakeResult, taskChat } from "../hooks/taskChat";
import type { Task, Workspace } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import { Icon } from "../ui/Icon";
import { Button, useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { TaskTile } from "./TaskTile";

const REFUSED: Record<TakeRefusal, Key> = {
  busy: "tkTakeBusy",
  agent_inactive: "tkTakeAgentInactive",
  project_moving: "tkTakeProjectMoving",
  no_work: "tkTakeNoWork",
  other: "tkTakeFailed",
};

/** Under a task's work, where nobody writes: the owner may go on with it themselves, in a chat (DECISIONS.md#d-331). */
export function TaskToChat({
  task,
  data,
  take,
  openThread,
}: {
  task: Task;
  data: Workspace;
  /** Absent while there is no way to ask for it. */
  take: ((task: string) => Promise<TakeResult>) | undefined;
  openThread: (id: string) => void;
}) {
  const type = useType();
  const s = useStyles();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<TakeRefusal>();
  const chat = taskChat(task, data.threads);
  const goes = task.state === "open" && !task.paused_at;
  const press = async () => {
    // The core knows whether that chat still has all the task did: it opens that one or a new one.
    if (!take) return chat && openThread(chat.id);
    setBusy(true);
    setRefusal(undefined);
    const made = await take(task.id);
    setBusy(false);
    if (made.ok) openThread(made.thread.id);
    else setRefusal(made.reason);
  };
  return (
    <View style={s.bar}>
      <Text style={s.head}>{t(chat ? "tkTakeYours" : "tkTakeWork")}</Text>
      <Text style={type.muted}>{t(chat ? "tkTakeYoursHint" : goes ? "tkTakeGoesHint" : "tkTakeStillHint")}</Text>
      {refusal ? (
        <Text accessibilityRole="alert" style={s.refusal}>
          {t(REFUSED[refusal])}
        </Text>
      ) : null}
      <Button
        label={t(chat ? "tkOpenChat" : "tkTake")}
        busy={busy}
        disabled={!chat && !take}
        style={s.button}
        onPress={() => void press()}
      />
    </View>
  );
}

/** On top of a chat about a task, or one the owner took from it: the way to it, and how the taken one was left. */
export function FromTask({
  task,
  about,
  open,
}: {
  task: Task;
  about: boolean;
  open: ((id: string) => void) | undefined;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const words = about ? t("tkSeeTask") : t("tkTakeFrom", { title: task.title });
  const left = about ? undefined : task.state !== "open" ? "tkTakeEnded" : task.paused_at ? "tkTakeLeft" : undefined;
  return (
    <View style={s.from}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={words}
        disabled={!open}
        onPress={() => open?.(task.id)}
        style={s.chip}
      >
        <TaskTile task={task} size={26} />
        <Text numberOfLines={2} style={s.chipText}>
          {words}
        </Text>
        <Icon name="ChevronRight" size={16} color={theme.fgMuted} />
      </Pressable>
      {left ? <Text style={type.muted}>{t(left)}</Text> : null}
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  bar: {
    gap: 4,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
    borderTopWidth: 1,
    borderTopColor: theme.border,
  },
  head: { color: theme.fg, fontSize: 15, fontWeight: "600" },
  button: { marginTop: 10 },
  refusal: { color: theme.danger, fontSize: 13 },
  from: { gap: 8, paddingHorizontal: 16, paddingVertical: 10, alignItems: "flex-start" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    maxWidth: "100%",
    minHeight: 44,
    paddingLeft: 8,
    paddingRight: 12,
    paddingVertical: 6,
    borderRadius: 22,
    backgroundColor: theme.fill,
  },
  chipText: { flexShrink: 1, color: theme.fg, fontSize: 14, fontWeight: "500" },
}));
