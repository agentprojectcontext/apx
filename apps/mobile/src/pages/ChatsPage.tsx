import { useMemo, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { engineName, workingNow, workSubject } from "../hooks/chatSelectors";
import { type InboxNode, inboxTree, nodeThreads, searchInbox } from "../hooks/inboxTree";
import { byAttention } from "../hooks/rowState";
import type { Agent, Job, Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { ChatFilterSheet } from "../ui/ChatFilterSheet";
import { Icon } from "../ui/Icon";
import { BottomSheet, Dot, EmptyState, IconButton, ListRow, OwnerAvatar, Spinner, TitleTabs } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { type ChatFilter, filtering } from "../viewPrefs";
import { InboxRow, inboxTitle, ThreadAvatar } from "./InboxRows";
import { SessionsPage } from "./SessionsPage";

/** As the panel's Inbox: chats, task chats and routine runs in a tab each, and the engines' sessions. */
type Tab = "chats" | "tasks" | "routines" | "sessions";
type ListTab = Exclude<Tab, "sessions">;
const TAB_OF = { thread: "chats", channel: "chats", calls: "chats", task: "tasks", routine: "routines" } as const;
// A run from before routines had ids is still a routine's.
const tabOf = (node: InboxNode): ListTab => (node.thread.kind === "routine" ? "routines" : TAB_OF[node.kind]);
const TAB_TITLE = { chats: "navChats", tasks: "navTasks", routines: "routines" } as const;
const SEARCH = { chats: "searchChats", tasks: "searchTasks", routines: "searchRoutines" } as const;

export function ChatsPage({
  data,
  online,
  open,
  create,
  account,
  refresh,
  filter,
  setFilter,
  menu,
  taskMenu,
  openArchived,
  readThreads,
  sessions,
}: {
  data: Workspace;
  online: boolean;
  open: (thread: Thread) => void;
  create: () => void;
  /** The owner's own page: the avatar beside the tabs opens it. */
  account: () => void;
  refresh: () => Promise<void>;
  /** Whose chats are listed (channels, agents, projects); the filter button changes it. */
  filter: ChatFilter;
  setFilter: (next: ChatFilter) => void;
  /** A long press on a chat: its own actions. */
  menu?: (thread: Thread) => void;
  /** A long press on a task's row: the task's options, with every chat it holds. */
  taskMenu?: (taskId: string, threads: Thread[]) => void;
  /** Opens the archived chats of every tab; offered from a long press on Chats. */
  openArchived?: () => void;
  /** Marks chats read; a long press on a tab offers it for that tab's chats. */
  readThreads?: (ids: string[]) => Promise<void>;
  /** Starting and resuming the engines' sessions, in their own tab (left out: no Sessions tab). */
  sessions?: {
    create: (engine: string, project: string) => Promise<Thread>;
    resume: (engine: string, id: string) => Promise<Thread>;
  };
}) {
  const theme = useTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [filters, setFilters] = useState(false);
  const working = useMemo(() => workingNow(data.threads, data.jobs.running), [data.threads, data.jobs.running]);
  const [tab, setTab] = useState<Tab>("chats");
  // Search and filters belong to the lists; Sessions keeps the last list's.
  const [listTab, setListTab] = useState<ListTab>("chats");
  const pick = (next: Tab) => {
    setTab(next);
    if (next !== "sessions") setListTab(next);
  };
  const onSessions = tab === "sessions";
  /** The tab whose options a long press opened. */
  const [held, setHeld] = useState<ListTab>();
  const tree = useMemo(
    () => inboxTree(data.threads, { ...filter, routines: true, tasks: true }, data.tasks),
    [data.threads, data.tasks, filter],
  );
  const rows = useMemo(() => {
    const shown = tree.filter((node) => tabOf(node) === listTab);
    // Tasks go by what needs the owner: waiting and running on top, dropped and done at the end.
    return searchInbox(listTab === "tasks" ? byAttention(shown, data.tasks) : shown, query, (node) =>
      inboxTitle(node, data),
    );
  }, [tree, listTab, query, data]);
  const unread = useMemo(() => {
    const ids: Record<ListTab, string[]> = { chats: [], tasks: [], routines: [] };
    for (const node of tree)
      for (const thread of nodeThreads(node)) if (thread.unread > 0) ids[tabOf(node)].push(thread.id);
    return ids;
  }, [tree]);
  const news = (which: ListTab) => (unread[which].length ? t("unreadChats", { n: unread[which].length }) : undefined);
  const heldUnread = held ? unread[held] : [];
  const searching = !!query?.trim();
  const archived = useMemo(
    () => inboxTree(data.threads, { routines: true, archived: true }, data.tasks).flatMap(nodeThreads).length,
    [data.threads, data.tasks],
  );
  const listedAgents = useMemo(
    () =>
      data.agents.filter(
        (agent) =>
          filter.agents.includes(agent.id) ||
          data.threads.some((thread) => !thread.archived && thread.agent_ids.includes(agent.id)),
      ),
    [data.agents, data.threads, filter.agents],
  );
  const projects = data.projects.filter((item) => item.registered !== false);
  const filtered = filtering(filter);
  return (
    // The search field sits at the bottom: the keyboard pushes it up, over the bar (see ChatScreen).
    <KeyboardAvoidingView style={s.root} behavior="padding" keyboardVerticalOffset={insets.top}>
      {/* The lists are the title; only what is under them scrolls. */}
      <View style={s.header}>
        <TitleTabs
          value={tab}
          onChange={pick}
          onLongPress={(which) => {
            pick(which);
            if (which !== "sessions") setHeld(which);
          }}
          options={[
            { value: "chats", label: t("navChats"), news: news("chats") },
            { value: "tasks", label: t("navTasks"), news: news("tasks") },
            { value: "routines", label: t("routines"), news: news("routines") },
            ...(sessions ? [{ value: "sessions" as const, label: t("navSessions") }] : []),
          ]}
        />
        <Pressable accessibilityRole="button" accessibilityLabel={t("settings")} onPress={account} style={s.account}>
          <OwnerAvatar name={data.owner} online={online} size={28} />
        </Pressable>
      </View>
      {onSessions && sessions ? (
        <SessionsPage data={data} open={open} create={sessions.create} resume={sessions.resume} embedded />
      ) : null}
      {/* Kept mounted under Sessions, so the list keeps its place. */}
      <View style={[s.list, onSessions && s.hidden]}>
        <FlatList
          testID="chats-list"
          data={rows}
          keyExtractor={(node) => node.key}
          renderItem={({ item }) => (
            <InboxRow
              node={item}
              data={data}
              open={open}
              {...(menu ? { menu } : {})}
              {...(taskMenu ? { taskMenu } : {})}
              searching={searching}
            />
          )}
          initialNumToRender={14}
          windowSize={7}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingTop: 2, paddingBottom: 16 }}
          ListEmptyComponent={
            filtered || searching ? (
              <EmptyState title={t("filterNone")} icon="ListFilter" />
            ) : listTab === "tasks" ? (
              <EmptyState title={t("emptyTaskChats")} icon="ListChecks" />
            ) : listTab === "routines" ? (
              <EmptyState title={t("emptyRoutineChats")} icon="Clock" />
            ) : (
              <EmptyState title={t("noChats")} body={t("noChatsBody")} icon="MessageCircle" />
            )
          }
          ListHeaderComponent={
            working.length > 0 ? (
              <ScrollView
                horizontal
                accessibilityLabel={t("workingNow", { n: working.length })}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={s.strip}
              >
                {working.map(({ thread, job }) => (
                  <WorkChip key={thread.id} thread={thread} job={job} data={data} onPress={() => open(thread)} />
                ))}
              </ScrollView>
            ) : null
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={theme.fgMuted}
              colors={[theme.fg]}
              progressBackgroundColor={theme.surfaceRaised}
              onRefresh={() => {
                setRefreshing(true);
                void refresh()
                  .catch(() => undefined)
                  .finally(() => setRefreshing(false));
              }}
            />
          }
        />
      </View>
      {/* Search, filters and a new chat at the thumb's reach. Sessions has its own way to start one. */}
      {onSessions ? null : (
        <View style={s.tools}>
          <View>
            <IconButton
              icon="ListFilter"
              label={t(filtered ? "filterChatsOn" : "filterChats")}
              size={18}
              color={filtered ? theme.fg : theme.fgMuted}
              style={s.filter}
              onPress={() => setFilters(true)}
            />
            {filtered ? <Dot size={8} style={s.filterDot} /> : null}
          </View>
          {query === undefined ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(SEARCH[listTab])}
              onPress={() => setQuery("")}
              style={({ pressed }) => [s.search, pressed && { backgroundColor: theme.fillHover }]}
            >
              <Icon name="Search" size={16} color={theme.fgMuted} />
              <Text numberOfLines={1} style={s.searchHint}>
                {t(SEARCH[listTab])}
              </Text>
            </Pressable>
          ) : (
            <View style={s.search}>
              <Icon name="Search" size={16} color={theme.fgMuted} />
              <TextInput
                autoFocus
                value={query}
                onChangeText={setQuery}
                accessibilityLabel={t(SEARCH[listTab])}
                placeholder={t(SEARCH[listTab])}
                placeholderTextColor={theme.fgSubtle}
                returnKeyType="search"
                style={s.searchInput}
              />
              <IconButton
                icon="X"
                label={t("closeSearch")}
                size={15}
                color={theme.fgMuted}
                style={s.searchClose}
                onPress={() => setQuery(undefined)}
              />
            </View>
          )}
          <IconButton
            icon="SquarePen"
            label={t("newChat")}
            size={18}
            color={theme.accentFg}
            style={s.create}
            onPress={create}
          />
        </View>
      )}
      {held ? (
        <BottomSheet title={t(TAB_TITLE[held])} onClose={() => setHeld(undefined)}>
          {(dismiss) => [
            <ListRow
              key="read"
              label={t("markAllRead")}
              sub={heldUnread.length ? t("unreadChats", { n: heldUnread.length }) : t("allRead")}
              leading={<Icon name="CheckCheck" size={18} color={theme.fgMuted} />}
              chevron={false}
              {...(heldUnread.length && readThreads
                ? { onPress: () => dismiss(() => void readThreads(heldUnread).catch(() => undefined)) }
                : {})}
            />,
            held === "chats" && openArchived ? (
              <ListRow
                key="archived"
                label={t("seeArchived")}
                sub={archived ? t("archivedCount", { n: archived }) : t("noArchivedChats")}
                leading={<Icon name="Archive" size={18} color={theme.fgMuted} />}
                onPress={() => dismiss(openArchived)}
              />
            ) : null,
          ]}
        </BottomSheet>
      ) : null}
      {filters ? (
        <ChatFilterSheet
          filter={filter}
          agents={listedAgents}
          projects={projects}
          channels={data.channels}
          threads={data.threads}
          onChange={setFilter}
          onClose={() => setFilters(false)}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const agentOf = (id: string | undefined, agents: Agent[]) => agents.find((agent) => agent.id === id);

function WorkChip({ thread, job, data, onPress }: { thread: Thread; job?: Job; data: Workspace; onPress: () => void }) {
  const agents = data.agents;
  const theme = useTheme();
  const s = useStyles();
  // An engine session is the engine at work, not the agent that opened it.
  const who = thread.engine
    ? engineName(thread.engine)
    : (agentOf(job?.agent_id ?? thread.agent_ids[0], agents)?.name ?? thread.title);
  const waiting = thread.state === "input-required";
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.work, pressed && { opacity: 0.85 }]}
    >
      <ThreadAvatar
        thread={thread}
        agents={agents}
        data={data}
        size={20}
        caller={data.threads.find((parent) => parent.id === thread.parent_id)?.agent_ids[0]}
      />
      <Text numberOfLines={1} style={s.workText}>
        <Text style={s.workTitle}>{who}</Text>{" "}
        {waiting ? t("waitsForYou") : (job?.activity ?? workSubject(thread, who, data))}
      </Text>
      {waiting ? <Icon name="Bell" size={14} color={theme.warning} /> : <Spinner size={14} />}
    </Pressable>
  );
}

const useStyles = makeStyles((theme) => ({
  root: { flex: 1, backgroundColor: theme.bg },
  header: { height: 48, flexDirection: "row", alignItems: "center", paddingRight: 8 },
  account: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  strip: { gap: 6, paddingHorizontal: 16, paddingTop: 2, paddingBottom: 6 },
  work: {
    height: 36,
    maxWidth: 260,
    paddingLeft: 8,
    paddingRight: 12,
    borderRadius: 999,
    backgroundColor: theme.fill,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  workText: { flexShrink: 1, color: theme.fgMuted, fontSize: 12 },
  workTitle: { color: theme.fg, fontWeight: "600" },
  // One block with the bar under it.
  tools: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 2,
    backgroundColor: theme.sidebar,
    borderTopWidth: 1,
    borderColor: theme.border,
  },
  filter: { width: 40, height: 40, backgroundColor: theme.fill },
  search: {
    flex: 1,
    height: 40,
    paddingLeft: 14,
    borderRadius: 999,
    backgroundColor: theme.fill,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  searchHint: { flex: 1, color: theme.fgMuted, fontSize: 15 },
  searchInput: { flex: 1, color: theme.fg, fontSize: 15, paddingVertical: 0 },
  searchClose: { width: 36, height: 36 },
  create: { width: 40, height: 40, backgroundColor: theme.accent },
  list: { flex: 1 },
  hidden: { display: "none" },
  filterDot: { position: "absolute", top: 1, right: 1, backgroundColor: theme.brand },
}));
