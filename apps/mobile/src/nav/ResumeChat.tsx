import { Pressable, Text } from "react-native";
import { isWorking } from "../hooks/chatSelectors";
import type { Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { inboxTitle, ThreadAvatar } from "../pages/InboxRows";
import { Icon } from "../ui/Icon";
import { CountBadge, Spinner } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

/** On top of the bar in every section: the conversation the owner left, one tap away. */
export function ResumeChat({ thread, data, open }: { thread: Thread; data: Workspace; open: () => void }) {
  const theme = useTheme();
  const s = useStyles();
  // A routine's run goes by its routine's name, as in the list.
  const title = inboxTitle(
    {
      kind: thread.kind === "routine" ? "routine" : "thread",
      ref: thread.routine_id ?? thread.id,
      key: thread.id,
      thread,
      children: [],
    },
    data,
  );
  const label = t("backToChat", { title });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={open}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: theme.fillStrong }]}
    >
      <ThreadAvatar thread={thread} agents={data.agents} data={data} size={18} />
      <Text numberOfLines={1} style={s.title}>
        {label}
      </Text>
      {isWorking(thread.state) ? <Spinner size={12} /> : null}
      {thread.unread > 0 ? <CountBadge count={thread.unread} small /> : null}
      <Icon name="ChevronRight" size={16} color={theme.fgSubtle} />
    </Pressable>
  );
}

const useStyles = makeStyles((theme) => ({
  row: {
    height: 40,
    marginHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: theme.fill,
  },
  title: { flex: 1, color: theme.fg, fontSize: 13 },
}));
