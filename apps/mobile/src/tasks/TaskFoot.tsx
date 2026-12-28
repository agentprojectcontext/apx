import { Pressable, Text, View } from "react-native";
import type { TaskTalk } from "../hooks/taskTalk";
import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Icon } from "../ui/Icon";
import { makeStyles, useTheme } from "../ui/theme";
import { talkHint } from "./talkOf";
import { toApprove } from "./taskStands";
import { HINT_KEY } from "./taskWords";

/** At the foot of a task: its box, which opens the task's chat ready to write, with what was last said there. */
export function TaskFoot({
  task,
  talk,
  onOpen,
}: {
  task: Task;
  talk: TaskTalk | undefined;
  onOpen: (talk: TaskTalk) => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  if (!talk) return null;
  // Delivered or ended, the page already shows what it said last: the result.
  const last = task.state === "open" && !toApprove(task) && talk.thread.preview;
  const label = t(HINT_KEY[talkHint(task, talk.own)], { name: talk.name });
  return (
    <View style={s.bar}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} style={s.box} onPress={() => onOpen(talk)}>
        <View style={s.words}>
          {last ? (
            <Text numberOfLines={1} style={s.last}>
              {last}
            </Text>
          ) : null}
          <Text numberOfLines={1} style={s.hint}>
            {label}
          </Text>
        </View>
        <Icon name="ArrowUp" size={18} color={theme.fgSubtle} />
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  bar: { paddingHorizontal: 12, paddingVertical: 10 },
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 26,
    backgroundColor: theme.fill,
  },
  words: { flex: 1, gap: 2 },
  last: { color: theme.fg, fontSize: 14 },
  hint: { color: theme.fgSubtle, fontSize: 15 },
}));
