import { Pressable, Text, View } from "react-native";
import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Icon } from "../ui/Icon";
import { useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { TaskTile } from "./TaskTile";

/** On top of a chat the owner took from a task: the way to it, and how the task was left. */
export function FromTask({ task, open }: { task: Task; open: ((id: string) => void) | undefined }) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const words = t("tkTakeFrom", { title: task.title });
  const left = task.state !== "open" ? "tkTakeEnded" : task.paused_at ? "tkTakeLeft" : undefined;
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
