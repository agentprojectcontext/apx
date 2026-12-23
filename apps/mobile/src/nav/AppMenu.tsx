import { useMemo } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { isWorking, ofTask } from "../hooks/chatSelectors";
import { type InboxNode, inboxTree, nodeFailed, nodeThreads } from "../hooks/inboxTree";
import { ownerFace } from "../hooks/ownerFace";
import type { Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { DiskWarning } from "../pages/DiskWarning";
import { inboxTitle } from "../pages/InboxRows";
import { Icon } from "../ui/Icon";
import { Dot, OwnerAvatar, RoundButton, Spinner, useType } from "../ui/kit";
import { OwnerName } from "../ui/OwnerName";
import { TaskMark } from "../ui/TaskMark";
import { makeStyles, useTheme } from "../ui/theme";
import { SectionRows } from "./MoreSheet";
import type { Place } from "./places";

const DISCORD = "https://discord.gg/vxdZuT5WuE";
const RECENT = 6;

/** The app's menu: who the owner is and what the phone is paired with, the latest chats, every section, and at the thumb's reach the settings, the search and a new chat. */
export function AppMenu({
  data,
  host,
  online,
  current,
  go,
  openChat,
  search,
  newChat,
  close,
  freeSpace,
}: {
  data: Workspace;
  host: string;
  online: boolean;
  /** Where the owner is now: its row shows it. */
  current: Place;
  go: (place: Place) => void;
  openChat: (thread: Thread) => void;
  search: () => void;
  newChat: () => void;
  /** Slides the menu away; `then` runs at once, while it slides. */
  close: (then?: () => void) => void;
  /** Removes what APX rebuilds on its own, when the disk is almost full; the bytes it freed. */
  freeSpace?: () => Promise<number>;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const face = ownerFace(data);
  const recent = useMemo(
    () => inboxTree(data.threads, { routines: false }, data.tasks).slice(0, RECENT),
    [data.threads, data.tasks],
  );
  return (
    <View style={s.root}>
      <View style={s.head}>
        <OwnerAvatar name={face.name} photo={face.photo} size={40} />
        <View style={s.words}>
          <Text accessibilityRole="header" numberOfLines={1} style={s.owner}>
            <OwnerName data={data} />
          </Text>
          <View style={s.status}>
            <Dot color={online ? theme.brand : theme.warning} />
            <Text numberOfLines={1} style={[type.meta, { flexShrink: 1 }]}>
              {online ? t("connectedTo", { host }) : t("offline")}
            </Text>
          </View>
        </View>
        <RoundButton icon="Info" label={t("about")} onPress={() => close(() => go("about"))} />
      </View>
      <ScrollView style={s.scroll} contentContainerStyle={s.body} showsVerticalScrollIndicator={false}>
        {data.disk?.low && freeSpace ? <DiskWarning free={data.disk.free_bytes} freeSpace={freeSpace} /> : null}
        {recent.length ? (
          <>
            <Text style={s.label}>{t("recentChats")}</Text>
            {recent.map((node) => {
              const title = inboxTitle(node, data);
              const mark = markOf(node);
              return (
                <Pressable
                  key={node.key}
                  accessibilityRole="button"
                  accessibilityLabel={title}
                  {...(mark ? { accessibilityValue: { text: t(mark) } } : {})}
                  onPress={() => close(() => openChat(node.thread))}
                  style={({ pressed }) => [s.row, pressed && s.on]}
                >
                  {ofTask(node.thread, data) ? <TaskMark size={16} /> : null}
                  <Text numberOfLines={1} style={s.rowText}>
                    {title}
                  </Text>
                  {mark ? <Mark is={mark} /> : null}
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="button"
              onPress={() => close(() => go("chats"))}
              style={({ pressed }) => [s.row, pressed && s.on]}
            >
              <Text style={[s.rowText, { color: theme.fgMuted }]}>{t("allChats")}</Text>
            </Pressable>
          </>
        ) : null}
        <Text style={s.label}>{t("sections")}</Text>
        <SectionRows data={data} current={current} go={(id) => close(() => go(id))} />
        <Pressable
          accessibilityRole="link"
          onPress={() => void Linking.openURL(DISCORD)}
          style={({ pressed }) => [s.row, pressed && s.on]}
        >
          <Icon name="ExternalLink" size={20} color={theme.fgMuted} />
          <Text style={s.rowText}>{t("joinDiscord")}</Text>
        </Pressable>
      </ScrollView>
      <View style={s.foot}>
        <RoundButton icon="Settings" label={t("settings")} onPress={() => close(() => go("settings"))} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("searchChats")}
          onPress={() => close(search)}
          style={({ pressed }) => [s.search, pressed && s.on]}
        >
          <Icon name="Search" size={18} color={theme.fgMuted} />
          <Text numberOfLines={1} style={s.searchText}>
            {t("searchChats")}
          </Text>
        </Pressable>
        <RoundButton icon="SquarePen" label={t("newChat")} strong onPress={() => close(newChat)} />
      </View>
    </View>
  );
}

type MarkKind = "waitsForYou" | "stateRunning" | "inboxFailed" | "unread";

/** What a chat asks of the owner, the most pressing first. */
function markOf(node: InboxNode): MarkKind | undefined {
  const threads = nodeThreads(node);
  if (threads.some((thread) => thread.state === "input-required")) return "waitsForYou";
  if (threads.some((thread) => isWorking(thread.state))) return "stateRunning";
  if (nodeFailed(node)) return "inboxFailed";
  return threads.some((thread) => thread.unread > 0) ? "unread" : undefined;
}

function Mark({ is }: { is: MarkKind }) {
  const theme = useTheme();
  if (is === "stateRunning") return <Spinner size={14} />;
  if (is === "waitsForYou") return <Icon name="Hand" size={17} color={theme.warning} />;
  return <Dot size={8} color={is === "inboxFailed" ? theme.danger : theme.brand} />;
}

const useStyles = makeStyles((theme) => ({
  root: { flex: 1 },
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 20, paddingRight: 14, height: 72 },
  words: { flex: 1, minWidth: 0 },
  owner: { color: theme.fg, fontSize: 18, lineHeight: 24, fontWeight: "700" },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  scroll: { flex: 1 },
  body: { paddingHorizontal: 12, paddingBottom: 16 },
  label: { color: theme.fgMuted, fontSize: 13, paddingHorizontal: 12, paddingTop: 16, paddingBottom: 6 },
  row: {
    height: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 12,
    borderRadius: 23,
  },
  on: { backgroundColor: theme.fill },
  rowText: { flex: 1, color: theme.fg, fontSize: 16 },
  foot: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  search: {
    flex: 1,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: theme.fill,
  },
  searchText: { flex: 1, color: theme.fgMuted, fontSize: 15 },
}));
