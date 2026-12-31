import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { engineName, taskOf, workingNow, workSubject } from "../hooks/chatSelectors";
import { type InboxNode, inboxTree, nodeThreads, searchInbox } from "../hooks/inboxTree";
import type { Agent, Job, Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { NO_FILTER, sortLists } from "../tasks/taskLists";
import { ChatFilterSheet } from "../ui/ChatFilterSheet";
import { Icon } from "../ui/Icon";
import { BottomSheet, Button, EmptyState, Fab, ListRow, Page, PageHead, PillTabs, Spinner, TopBar } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { ALL_CHATS, type ChatFilter, filtering } from "../viewPrefs";
import { InboxRow, inboxTitle, ThreadAvatar } from "./InboxRows";
import { SessionsPage } from "./SessionsPage";
import { KeptRow } from "./TasksPage";

/**
 * As the panel's Inbox: chats and routine runs in a tab each, the open tasks agents keep, and the engines'
 * sessions. A task's chats are in the task.
 */
type Tab = "chats" | "routines" | "tasks" | "sessions";
type ListTab = Exclude<Tab, "sessions" | "tasks">;
const isList = (tab: Tab): tab is ListTab => tab === "chats" || tab === "routines";
const tabOf = (node: InboxNode): ListTab => (node.thread.kind === "routine" ? "routines" : "chats");
const TAB_TITLE = { chats: "chatsDirect", routines: "chatsOfRoutines" } as const;
const SEARCH = { chats: "searchChats", routines: "searchRoutines" } as const;

export function ChatsPage({
  data,
  open,
  create,
  refresh,
  filter = ALL_CHATS,
  setFilter,
  account,
  menu,
  openTask,
  openArchived,
  readThreads,
  sessions,
  find = 0,
}: {
  data: Workspace;
  open: (thread: Thread) => void;
  refresh: () => Promise<void>;
  /** A long press on a chat: its own actions. */
  menu?: (thread: Thread) => void;
  /** What a task at work opens from the strip on top. */
  openTask?: (taskId: string) => void;
  /** Opens the archived chats of every tab; offered from a long press on Chats. */
  openArchived?: () => void;
  /** Marks chats read; a long press on a tab offers it for that tab's chats. */
  readThreads?: (ids: string[]) => Promise<void>;
  /** Starting and resuming the engines' sessions, in their own tab (left out: no Sessions tab). */
  sessions?: {
    create: (engine: string, project: string) => Promise<Thread>;
    load: (engine: string) => Promise<void>;
    resume: (engine: string, id: string) => Promise<Thread>;
  };
  /** Each new number opens the search in the first list, for whoever asks for it from outside. */
  find?: number;
} & (
  | {
      /** Whose chats the main list shows; the filter button changes it. */
      filter: ChatFilter;
      setFilter: (next: ChatFilter) => void;
      create: () => void;
      account?: never;
    }
  | {
      account: { id: string; title: string; back: () => void; clear: () => void };
      filter?: never;
      setFilter?: never;
      create?: never;
    }
)) {
  const theme = useTheme();
  const s = useStyles();
  const [query, setQuery] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [filters, setFilters] = useState(false);
  const accountId = account?.id;
  const scoped = accountId !== undefined;
  const working = useMemo(
    () => (scoped ? [] : workingNow(data.threads, data.jobs.running)),
    [scoped, data.threads, data.jobs.running],
  );
  const [tab, setTab] = useState<Tab>("chats");
  // Search and filters belong to the lists; Sessions keeps the last list's.
  const [listTab, setListTab] = useState<ListTab>("chats");
  const pick = (next: Tab) => {
    setTab(next);
    if (isList(next)) setListTab(next);
  };
  const onList = isList(tab);
  useEffect(() => {
    if (!find) return;
    setTab("chats");
    setListTab("chats");
    setQuery((words) => words ?? "");
  }, [find]);
  /** The tab whose options a long press opened. */
  const [held, setHeld] = useState<ListTab>();
  const tree = useMemo(
    () =>
      inboxTree(
        data.threads,
        scoped
          ? { accountId, byChannel: false, routines: false, tasks: false }
          : { ...filter, routines: true, tasks: false },
        data.tasks,
      ),
    [data.threads, data.tasks, filter, scoped, accountId],
  );
  const rows = useMemo(() => {
    const shown = tree.filter((node) => tabOf(node) === listTab);
    return searchInbox(shown, query, (node) => inboxTitle(node, data));
  }, [tree, listTab, query, data]);
  const unread = useMemo(() => {
    const ids: Record<ListTab, string[]> = { chats: [], routines: [] };
    for (const node of tree)
      for (const thread of nodeThreads(node)) if (thread.unread > 0) ids[tabOf(node)].push(thread.id);
    return ids;
  }, [tree]);
  const news = (which: ListTab) => (unread[which].length ? t("unreadChats", { n: unread[which].length }) : undefined);
  const tasks = useMemo(
    () => sortLists(data.tasks, NO_FILTER, "", () => true).shown.tasks.filter((task) => task.state === "open"),
    [data.tasks],
  );
  const waiting = tasks.filter((task) => task.view === "waiting").length;
  const heldUnread = held ? unread[held] : [];
  const searching = !!query?.trim();
  const archived = useMemo(
    () =>
      inboxTree(data.threads, { routines: true, archived: true, tasks: false }, data.tasks).flatMap(nodeThreads).length,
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
    <Page>
      <TopBar
        title={account?.title ?? t("navChats")}
        back={account?.back}
        search={onList ? { value: query, set: setQuery, label: t(SEARCH[listTab]) } : undefined}
        actions={
          onList && !account
            ? [
                {
                  icon: "ListFilter",
                  label: t(filtered ? "filterChatsOn" : "filterChats"),
                  dot: filtered,
                  onPress: () => setFilters(true),
                },
              ]
            : []
        }
      />
      <PageHead>
        {account ? (
          <Button
            label={t("channelShowAllChats")}
            onPress={account.clear}
            icon="X"
            size="sm"
            variant="ghost"
            style={s.clearAccount}
          />
        ) : (
          <PillTabs
            value={tab}
            onChange={pick}
            onLongPress={(which) => {
              pick(which);
              if (isList(which)) setHeld(which);
            }}
            options={[
              { value: "chats", label: t(TAB_TITLE.chats), news: news("chats") },
              { value: "routines", label: t(TAB_TITLE.routines), news: news("routines") },
              ...(openTask
                ? [
                    {
                      value: "tasks" as const,
                      label: t("chatsOfTasks"),
                      news: waiting ? t("tasksWaiting", { n: waiting }) : undefined,
                    },
                  ]
                : []),
              ...(sessions ? [{ value: "sessions" as const, label: t("navSessions") }] : []),
            ]}
          />
        )}
      </PageHead>
      {tab === "tasks" && openTask ? <OpenTasks tasks={tasks} data={data} open={openTask} refresh={refresh} /> : null}
      {tab === "sessions" && sessions ? (
        <SessionsPage data={data} open={open} create={sessions.create} load={sessions.load} resume={sessions.resume} />
      ) : null}
      {/* Kept mounted under the other tabs, so the list keeps its place. */}
      <View style={[s.list, !onList && s.hidden]}>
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
              searching={searching}
              within={filter.projects.length === 1 ? filter.projects[0] : undefined}
            />
          )}
          initialNumToRender={14}
          windowSize={7}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 88 }}
          ListEmptyComponent={
            filtered || searching ? (
              <EmptyState title={t("filterNone")} icon="ListFilter" />
            ) : account ? (
              <EmptyState title={t("channelNoChats")} icon="MessageCircle" />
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
                {working.map(({ thread, job }) => {
                  // What a chat asks is answered in it; so is a task's that is no longer among the ones read.
                  const id = thread.state === "input-required" ? undefined : taskOf(thread, data);
                  const task = data.tasks.some((one) => one.id === id) ? id : undefined;
                  const go = () => (task && openTask ? openTask(task) : open(thread));
                  return <WorkChip key={thread.id} thread={thread} job={job} data={data} onPress={go} />;
                })}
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
      {/* Sessions has its own way to start one. */}
      {tab !== "sessions" && create ? <Fab icon="SquarePen" label={t("newChat")} onPress={create} /> : null}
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
      {filters && setFilter ? (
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
    </Page>
  );
}

/** The tasks agents have open: a tap opens one. Its options are in Tasks. */
function OpenTasks({
  tasks,
  data,
  open,
  refresh,
}: {
  tasks: Workspace["tasks"];
  data: Workspace;
  open: (id: string) => void;
  refresh: () => Promise<void>;
}) {
  const theme = useTheme();
  const s = useStyles();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <FlatList
      style={s.list}
      data={tasks}
      keyExtractor={(task) => task.id}
      renderItem={({ item }) => (
        <KeptRow task={item} data={data} onPress={() => open(item.id)} onMenu={() => open(item.id)} />
      )}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingTop: 8, paddingBottom: 88 }}
      ListEmptyComponent={<EmptyState title={t("noTasks")} body={t("noTasksBody")} icon="ListChecks" />}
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
  clearAccount: { alignSelf: "flex-start", marginHorizontal: 12 },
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
  list: { flex: 1 },
  hidden: { display: "none" },
}));
