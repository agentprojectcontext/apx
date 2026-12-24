import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Task } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import { Icon } from "../ui/Icon";
import { makeStyles, useTheme } from "../ui/theme";
import { TaskTile } from "./TaskTile";
import { markOf, type TaskMark } from "./taskLists";

const MARK: Record<TaskMark, Key> = {
  waiting: "tkAtWaiting",
  paused: "tkAtPaused",
  scheduled: "tkAtScheduled",
  queued: "tkAtQueued",
  working: "tkAtWorking",
  pending: "tkAtPending",
  done: "tkAtDone",
  dropped: "tkAtDropped",
  expired: "tkOutcomeExpired",
};

/** An answer that went through many tasks shows the first ones; the rest on a tap. */
const SHOWN = 3;

/** The tasks an answer read or changed, each with where it stands now; a tap opens it. */
export function TaskChips({ ids, tasks, open }: { ids: string[]; tasks: readonly Task[]; open: (id: string) => void }) {
  const theme = useTheme();
  const s = useStyles();
  const [all, setAll] = useState(false);
  const known = ids.flatMap((id) => tasks.find((task) => task.id === id) ?? []);
  if (!known.length) return null;
  const shown = all ? known : known.slice(0, SHOWN);
  return (
    <View style={s.chips}>
      {shown.map((task) => {
        const mark = markOf(task);
        const word = t(MARK[mark]);
        return (
          <Pressable
            key={task.id}
            accessibilityRole="button"
            accessibilityLabel={`${task.title}, ${word}`}
            hitSlop={4}
            onPress={() => open(task.id)}
            style={({ pressed }) => [s.chip, pressed && { backgroundColor: theme.fillStrong }]}
          >
            <TaskTile task={task} size={24} />
            <Text numberOfLines={1} style={s.title}>
              {task.title}
            </Text>
            <Text style={[s.mark, mark === "waiting" ? s.waiting : mark === "done" && s.done]}>{word}</Text>
            <Icon name="ChevronRight" size={14} color={theme.fgMuted} />
          </Pressable>
        );
      })}
      {known.length > shown.length ? (
        <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setAll(true)} style={s.more}>
          <Text style={s.mark}>{t("tkAtMore", { n: known.length - shown.length })}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** What of the owner's a task was given, word for word: they see it was not retold. */
export function PassedWords({ words }: { words: string[] }) {
  const s = useStyles();
  return words.map((said) => (
    <View key={said} style={s.passed}>
      <Text style={s.mark}>{t("tkPassed")}</Text>
      <Text style={s.words}>{`“${said}”`}</Text>
    </View>
  ));
}

const useStyles = makeStyles((theme) => ({
  chips: { alignSelf: "stretch", alignItems: "flex-start", gap: 6, marginVertical: 4 },
  chip: {
    maxWidth: "100%",
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 7,
    paddingRight: 12,
    borderRadius: 999,
    backgroundColor: theme.fill,
  },
  passed: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    gap: 2,
    marginVertical: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: theme.fill,
  },
  words: { color: theme.fg, fontSize: 15, lineHeight: 21 },
  more: { minHeight: 32, justifyContent: "center", paddingHorizontal: 12 },
  title: { flexShrink: 1, color: theme.fg, fontSize: 14 },
  mark: { color: theme.fgMuted, fontSize: 13 },
  waiting: { color: theme.warningSoftFg, fontWeight: "600" },
  done: { color: theme.brandSoftFg, fontWeight: "600" },
}));
