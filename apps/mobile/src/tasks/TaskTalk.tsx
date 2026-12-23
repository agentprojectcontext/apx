import { Pressable, Text, View } from "react-native";
import { newChatThread } from "../chat/newChat";
import type { Task, Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Icon } from "../ui/Icon";
import { makeStyles, useTheme } from "../ui/theme";

/** The owner's chat with their super-agent about this task; a new one until the first message (DECISIONS.md#d-332). */
export function talkOf(task: Task, data: Pick<Workspace, "threads" | "agents">): Thread | undefined {
  const agent = data.agents.find((item) => item.kind === "secretary")?.id;
  const [last] = data.threads
    .filter((chat) => chat.about_task === task.id)
    .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  return last ?? (agent ? newChatThread({ agent, task: task.id }, task.title) : undefined);
}

/** At the foot of a task: what was last said about it, and the box, which opens that chat ready to write. */
export function TaskTalk({ task, data, talk }: { task: Task; data: Workspace; talk: (chat: Thread) => void }) {
  const theme = useTheme();
  const s = useStyles();
  const chat = talkOf(task, data);
  if (!chat) return null;
  const name = data.agents.find((agent) => agent.kind === "secretary")?.name ?? "APX";
  const label = t("tkReply", { name });
  return (
    <View style={s.bar}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} style={s.box} onPress={() => talk(chat)}>
        <View style={s.words}>
          {chat.preview ? (
            <Text numberOfLines={1} style={s.last}>
              {chat.preview}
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
