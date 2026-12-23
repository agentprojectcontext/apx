import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { hasNativeVoice } from "../modules/apx-voice";
import { ChatScreen } from "./ChatScreen";
import { useCarNative, useCarSync, useCarTrip } from "./car/hooks";
import { tripSummary } from "./car/model";
import { DocumentNavigation, type DocumentRef } from "./chat/documents";
import { isNewChat, newChatThread } from "./chat/newChat";
import type { Creds } from "./creds";
import { inboxThreads } from "./hooks/chatSelectors";
import { inboxItems } from "./hooks/inboxItems";
import { useConnection } from "./hooks/useConnection";
import { useNotifications } from "./hooks/useNotifications";
import type { Routine, Thread } from "./hooks/useWorkspace";
import { useWorkspace } from "./hooks/useWorkspace";
import { t } from "./i18n";
import { MoreSheet } from "./nav/MoreSheet";
import { type Place, sectionOf } from "./nav/places";
import { ResumeChat } from "./nav/ResumeChat";
import { useLastChat, usePlaces } from "./nav/usePlaces";
import { setViewingThread } from "./notifications";
import { AboutPage } from "./pages/AboutPage";
import { ArchivedChatsPage } from "./pages/ArchivedChatsPage";
import { CarModePage } from "./pages/CarModePage";
import { ChatsPage } from "./pages/ChatsPage";
import { DocumentPage } from "./pages/DocumentPage";
import { FilesPage } from "./pages/FilesPage";
import { InboxPage } from "./pages/InboxPage";
import { MemoryPage } from "./pages/MemoryPage";
import { MoreDetailPage } from "./pages/MoreDetailPage";
import { NewProjectPage } from "./pages/NewProjectPage";
import { NewTaskPage } from "./pages/NewTaskPage";
import { RoutineDetailPage } from "./pages/RoutineDetailPage";
import { RoutineEditPage } from "./pages/RoutineEditPage";
import { RoutinesPage } from "./pages/RoutinesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SharedFilesPage } from "./pages/SharedFilesPage";
import { TaskDetailPage } from "./pages/TaskDetailPage";
import { TasksPage } from "./pages/TasksPage";
import { TripPage } from "./pages/TripPage";
import type { Surface } from "./protocol";
import { centerMode, voiceNoteTarget } from "./roby/center";
import { RobyButton } from "./roby/RobyButton";
import { SurfacesScreen, SurfaceView } from "./SurfacesScreen";
import { TaskMenu } from "./tasks/TaskMenu";
import { ChatMenu } from "./ui/ChatMenu";
import { ChatPicker } from "./ui/ChatPicker";
import { ConnectionBanner, ConnectionEmpty } from "./ui/ConnectionState";
import { Icon } from "./ui/Icon";
import { BottomSheet, ListRow, type StackPage, StackSlide, usePageStack } from "./ui/kit";
import { BottomNav, type NavItem } from "./ui/kit/BottomNav";
import { MediaClient } from "./ui/media/context";
import { makeStyles, useTheme } from "./ui/theme";
import { useChatFilter } from "./viewPrefs";
import { boss, callAgent, useNativeVoice } from "./voice";

/** The bar: two on each side of the super-agent's button. `section` is the one last used, `more` a sheet with them all. */
type NavId = "chats" | "inbox" | "section" | "more";
/** Kept mounted once opened, so each keeps its scroll and state while another place is shown. */
const KEPT = ["chats", "inbox", "tasks"] as const;
type Kept = (typeof KEPT)[number];
const isKept = (place: Place): place is Kept => (KEPT as readonly Place[]).includes(place);

/** What opens over a place and its bar: a chat, an app, a routine, a task, the archived chats. */
type Page =
  | { kind: "chat"; thread: Thread; focus?: string }
  | { kind: "surface"; surface: Surface }
  | { kind: "archived" }
  | { kind: "document"; document: DocumentRef }
  | { kind: "routine" | "routineEdit"; routine: Routine }
  | { kind: "task"; id: string }
  | { kind: "newTask" }
  | { kind: "newProject" }
  | { kind: "car" }
  | { kind: "trip" };

export function WorkspaceScreen({
  creds,
  onUnpair,
  focus,
  onFocused,
}: {
  creds: Creds;
  onUnpair: () => void;
  /** A chat to bring up (from a scanned link); `onFocused` once it is taken. */
  focus?: string;
  onFocused?: () => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  const workspace = useWorkspace(creds);
  useNativeVoice(creds, workspace.data.agents);
  const insets = useSafeAreaInsets();
  const host = useMemo(() => {
    try {
      const name = new URL(creds.url).hostname;
      // A machine name reads better without its network suffix (".local", a tailnet's domain); an IP stays whole.
      return /^[\d.:[\]]+$/.test(name) ? name : (name.split(".")[0] ?? name);
    } catch {
      return creds.url;
    }
  }, [creds.url]);
  const connection = useConnection(creds.url, workspace.online, workspace.loading);
  const retry = () => {
    void workspace.refresh();
    void connection.check();
  };
  const inbox = useMemo(() => inboxItems(workspace.data), [workspace.data]);
  // Car mode: the native side is told the core and key; the trip's banner and page follow the core's trip.
  const superAgent = workspace.data.agents.find((agent) => agent.kind === "secretary")?.name;
  useCarSync(creds, superAgent);
  const car = useCarNative();
  const trip = useCarTrip(workspace.call, workspace.listen, car.status?.trip?.id);
  const tripNow = tripSummary(trip.view, car.status);
  useNotifications(creds);
  const lead = boss(workspace.data.agents);
  // Whether the computer can carry a call now; asked again each time the core comes back.
  const [callsReady, setCallsReady] = useState<boolean>();
  const { client, online } = workspace;
  useEffect(() => {
    if (!hasNativeVoice || !online) return;
    let live = true;
    client
      .call("calls.status", {})
      .then((result) => live && setCallsReady(result.ready === true))
      .catch(() => live && setCallsReady(false));
    return () => {
      live = false;
    };
  }, [client, online]);
  const lastChat = useLastChat(workspace.data.threads);
  const { place, section, go } = usePlaces();
  const [visited, setVisited] = useState<ReadonlySet<Place>>(() => new Set(["chats"]));
  useEffect(() => setVisited((seen) => (seen.has(place) ? seen : new Set([...seen, place]))), [place]);
  /** The sheet with every section, from the bar or from a chat. */
  const [more, setMore] = useState(false);
  const stack = usePageStack<Page>();
  const [chatFilter, setChatFilter] = useChatFilter();
  const unreadChats = useMemo(
    () => inboxThreads(workspace.data.threads, true).reduce((n, thread) => n + thread.unread, 0),
    [workspace.data.threads],
  );
  const fileActions = useMemo(
    () => ({ tree: workspace.fileTree, read: workspace.readFile, media: workspace.fileMedia }),
    [workspace.fileTree, workspace.readFile, workspace.fileMedia],
  );
  const sharedActions = useMemo(
    () => ({ list: workspace.sharedFiles, poster: workspace.videoPoster }),
    [workspace.sharedFiles, workspace.videoPoster],
  );
  const memoryActions = useMemo(
    () => ({ list: workspace.memories, add: workspace.addMemory, remove: workspace.removeMemory }),
    [workspace.memories, workspace.addMemory, workspace.removeMemory],
  );
  const routineActions = useMemo(
    () => ({ toggle: workspace.toggleRoutine, run: workspace.runRoutine, runs: workspace.routineRuns }),
    [workspace.toggleRoutine, workspace.runRoutine, workspace.routineRuns],
  );
  const taskActions = useMemo(
    () => ({
      detail: workspace.taskDetail,
      update: workspace.updateTask,
      close: workspace.closeTask,
      remove: workspace.deleteTask,
    }),
    [workspace.taskDetail, workspace.updateTask, workspace.closeTask, workspace.deleteTask],
  );
  const sessionActions = useMemo(
    () => ({
      create: async (engine: string, project: string) => workspace.newSession(engine, project),
      resume: workspace.resumeSession,
    }),
    [workspace.newSession, workspace.resumeSession],
  );
  const [picker, setPicker] = useState<"switch" | "new">();
  /** A chat's long-press sheet, or the Chats tab's ("mark all read"). */
  const [menu, setMenu] = useState<Thread | "all">();
  /** A task's options, from a long press on its row in Chats, with the chats that row holds. */
  const [taskMenu, setTaskMenu] = useState<{ id: string; threads: string[] }>();
  const [noticeThread, setNoticeThread] = useState<string>();
  const top = stack.top;
  // News about the chat on screen does not sound; the others still do.
  const viewing = top?.kind === "chat" ? top.thread.id : undefined;
  useEffect(() => {
    setViewingThread(viewing);
    return () => setViewingThread(undefined);
  }, [viewing]);
  useEffect(() => {
    const receive = (response: Notifications.NotificationResponse) => {
      const id = response.notification.request.content.data?.thread_id;
      if (typeof id === "string") setNoticeThread(id);
      Notifications.clearLastNotificationResponse();
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(receive);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) receive(response);
    });
    return () => subscription.remove();
  }, []);
  const { push, back, replace, clear, gone } = stack;
  const { readThreads } = workspace;
  const { opened: chatOpened } = lastChat;
  /** A chat opens over what is on screen; the one already on top stays as it is. */
  const showChat = useCallback(
    (thread: Thread, how: "push" | "replace" = "push", focus?: string) => {
      if (viewing === thread.id && !focus) return;
      (how === "replace" ? replace : push)({ kind: "chat", thread, ...(focus ? { focus } : {}) });
      chatOpened(thread);
      if (!isNewChat(thread.id) && thread.unread > 0) void readThreads([thread.id]).catch(() => undefined);
    },
    [viewing, push, replace, readThreads, chatOpened],
  );
  useEffect(() => {
    const found = workspace.data.threads.find((item) => item.id === noticeThread);
    if (!found) return;
    setNoticeThread(undefined);
    showChat(found);
  }, [noticeThread, workspace.data.threads, showChat]);
  const { openThread: openOnCore } = workspace;
  useEffect(() => {
    if (!focus) return;
    onFocused?.();
    void openOnCore(focus)
      .then((result) => showChat(result.thread as Thread))
      .catch(() => undefined);
  }, [focus, onFocused, openOnCore, showChat]);
  // Android's back button climbs out of the open page before it leaves the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (picker) setPicker(undefined);
      else if (back()) return true;
      else if (place !== "chats") go("chats");
      else return false;
      return true;
    });
    return () => sub.remove();
  }, [picker, back, place, go]);
  /** A chat by id, from the list or asked of the core; `focus` scrolls it to one of its messages. */
  const openById = (id: string, focus?: string, how: "push" | "replace" = "push") => {
    const found = workspace.data.threads.find((item) => item.id === id);
    if (found) return showChat(found, how, focus);
    void workspace
      .openThread(id)
      .then((result) => showChat(result.thread as Thread, how, focus))
      .catch(() => undefined);
  };
  const newChat = () => setPicker("new");
  // Another page's "its chats": the filter narrows to that project ("all": every project).
  const toChats = (project: string) => {
    setChatFilter({ ...chatFilter, projects: project === "all" ? [] : [project] });
    clear();
    go("chats");
  };
  /** Another place, from the bar or the sheet: what was open over the last one closes (a chat stays one tap away). */
  const goTo = (next: Place) => {
    clear();
    go(next);
  };
  const page = (item: StackPage<Page>) => {
    switch (item.kind) {
      case "surface":
        return <SurfaceView surface={item.surface} client={workspace.client} onBack={back} />;
      case "chat":
        return (
          <ChatScreen
            refreshInputs={workspace.refreshInputs}
            key={item.thread.id}
            creds={creds}
            onUnpair={onUnpair}
            onPlaces={() => setMore(true)}
            base={item.thread}
            {...(item.focus ? { focus: item.focus } : {})}
            data={workspace.data}
            onSwitch={() => setPicker("switch")}
            onNewChat={newChat}
            make={workspace.makeChat}
            onMade={(made) => showChat(made, "replace")}
            onOpenThread={openById}
            routineRuns={workspace.routineRuns}
            onOpenRun={(id) => openById(id, undefined, "replace")}
            onRoutine={(id) => {
              const routine = workspace.data.routines.find((item) => item.id === id);
              if (routine) push({ kind: "routine", routine });
            }}
            onBack={back}
          />
        );
      case "document":
        return <DocumentPage document={item.document} client={workspace.client} back={back} />;
      case "archived":
        return <ArchivedChatsPage data={workspace.data} back={back} open={showChat} menu={setMenu} />;
      case "routine":
      case "routineEdit": {
        const routine = workspace.data.routines.find((r) => r.id === item.routine.id) ?? item.routine;
        return item.kind === "routineEdit" ? (
          <RoutineEditPage routine={routine} data={workspace.data} back={back} save={workspace.saveRoutine} />
        ) : (
          <RoutineDetailPage
            routine={routine}
            edit={() => push({ kind: "routineEdit", routine })}
            data={workspace.data}
            back={back}
            actions={routineActions}
            openThread={openById}
          />
        );
      }
      case "newTask":
        return (
          <NewTaskPage
            data={workspace.data}
            back={back}
            create={workspace.createTask}
            created={(created) => replace({ kind: "task", id: created.id })}
          />
        );
      case "task":
        return (
          <TaskDetailPage
            task={workspace.data.tasks.find((t) => t.id === item.id)}
            data={workspace.data}
            back={back}
            actions={taskActions}
            openThread={openById}
          />
        );
      case "car":
        return <CarModePage creds={creds} call={workspace.call} back={back} />;
      case "trip":
        return <TripPage view={trip.view} answer={trip.answer} back={back} />;
      case "newProject":
        return (
          <NewProjectPage
            host={host}
            back={back}
            create={workspace.createProject}
            created={(project) => toChats(project.id)}
          />
        );
    }
  };
  /** A section behind More; the bar stays under it, so back and Chats both leave it. */
  const leave = () => go("chats");
  const sectionPage = (id: Exclude<Place, Kept>) => {
    switch (id) {
      case "apps":
        return (
          <SurfacesScreen
            client={workspace.client}
            onBack={leave}
            open={(surface) => push({ kind: "surface", surface })}
          />
        );
      case "routines":
        return (
          <RoutinesPage
            data={workspace.data}
            back={leave}
            open={(routine) => push({ kind: "routine", routine })}
            actions={routineActions}
          />
        );
      case "about":
        return <AboutPage data={workspace.data} url={creds.url} back={leave} load={workspace.serverInfo} />;
      case "files":
        return <FilesPage data={workspace.data} back={leave} actions={fileActions} />;
      case "shared":
        return (
          <SharedFilesPage
            data={workspace.data}
            back={leave}
            actions={sharedActions}
            openMessage={(thread, message) => openById(thread, message)}
          />
        );
      case "memory":
        return <MemoryPage data={workspace.data} back={leave} actions={memoryActions} />;
      case "settings":
        return (
          <SettingsPage
            creds={creds}
            data={workspace.data}
            call={workspace.call}
            host={host}
            back={leave}
            disconnect={onUnpair}
            load={workspace.noticePrefs}
            save={workspace.setNoticePrefs}
            openCar={() => push({ kind: "car" })}
            voice={workspace.voiceStatus}
            online={workspace.online}
            saveWakeWords={workspace.setWakeWords}
          />
        );
      default:
        return (
          <MoreDetailPage
            id={id}
            data={workspace.data}
            back={leave}
            openProject={toChats}
            chatWith={(agent) => showChat(newChatThread({ agent: agent.id }, t("newChat")))}
            newProject={() => push({ kind: "newProject" })}
          />
        );
    }
  };
  // The kept places under an opened page re-render only when what they show changes, not each time a page opens or closes.
  const latest = useRef({ showChat, openById, newChat, push });
  latest.current = { showChat, openById, newChat, push };
  const on = useMemo(
    () => ({
      showChat: (thread: Thread) => latest.current.showChat(thread),
      openById: (id: string) => latest.current.openById(id),
      newChat: () => latest.current.newChat(),
      push: (page: Page) => latest.current.push(page),
    }),
    [],
  );
  const keptPage = (id: Kept) => {
    switch (id) {
      case "chats":
        return (
          <ChatsPage
            data={workspace.data}
            online={workspace.online}
            open={on.showChat}
            create={on.newChat}
            account={() => go("settings")}
            refresh={workspace.refresh}
            filter={chatFilter}
            setFilter={setChatFilter}
            menu={setMenu}
            taskMenu={(id, threads) => setTaskMenu({ id, threads: threads.map((thread) => thread.id) })}
            openArchived={() => on.push({ kind: "archived" })}
            readThreads={workspace.readThreads}
            sessions={sessionActions}
          />
        );
      case "inbox":
        return (
          <InboxPage
            data={workspace.data}
            items={inbox}
            open={on.openById}
            read={workspace.readNotice}
            respond={workspace.respond}
            rerun={workspace.runRoutine}
            continueSession={workspace.continueDelegation}
            muteEvent={async (series, title) => {
              await workspace.client.call("integrations.mute_event", { series, title, muted: true });
            }}
          />
        );
      case "tasks":
        return (
          <TasksPage
            data={workspace.data}
            actions={taskActions}
            open={(item) => on.push({ kind: "task", id: item.id })}
            create={() => on.push({ kind: "newTask" })}
            openThread={on.openById}
            {...(tripNow.active ? { trip: { waiting: tripNow.waiting, open: () => on.push({ kind: "trip" }) } } : {})}
          />
        );
    }
  };
  const shown = KEPT.filter((id) => visited.has(id) || id === place);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keptPage reads only these and the stable `on` handlers
  const kept = useMemo(
    () =>
      shown.map((id) => (
        <View key={id} style={[s.place, id !== place && s.hidden]}>
          {keptPage(id)}
        </View>
      )),
    [
      place,
      visited,
      workspace.data,
      workspace.online,
      inbox,
      chatFilter,
      taskActions,
      host,
      s,
      tripNow.active,
      tripNow.waiting,
    ],
  );
  if (workspace.loading && workspace.data.threads.length === 0)
    return (
      <View style={s.loading}>
        <ActivityIndicator color={theme.brand} />
        {workspace.error ? <Text style={s.error}>{workspace.error}</Text> : null}
      </View>
    );
  if (connection.offline && workspace.data.threads.length === 0)
    return <ConnectionEmpty offline={connection.offline} host={host} checking={connection.checking} retry={retry} />;
  const menuThread =
    menu && menu !== "all" ? (workspace.data.threads.find((x) => x.id === menu.id) ?? menu) : undefined;
  const taskMenuTask = taskMenu ? workspace.data.tasks.find((task) => task.id === taskMenu.id) : undefined;
  const taskThreads = workspace.data.threads.filter((thread) => taskMenu?.threads.includes(thread.id));
  const taskUnread = taskThreads.filter((thread) => thread.unread > 0).map((thread) => thread.id);
  const unreadIds = workspace.data.threads.filter((thread) => thread.unread > 0).map((thread) => thread.id);
  const slot = sectionOf(section);
  const bar: Array<NavItem<NavId>> = [
    { id: "chats", label: t("navChats"), icon: "MessageCircle", badge: unreadChats },
    { id: "inbox", label: t("navInbox"), icon: "Inbox", badge: inbox.length },
    ...(slot ? [{ id: "section" as const, label: t(slot.label), icon: slot.icon }] : []),
    { id: "more", label: t("navMore"), icon: "LayoutGrid", sheet: true },
  ];
  const at: NavId = place === "chats" || place === "inbox" ? place : place === section ? "section" : "more";
  const pickNav = (id: NavId) => (id === "more" ? setMore(true) : goTo(id === "section" ? section : id));
  const resume = place === "chats" ? undefined : lastChat.thread;
  return (
    <DocumentNavigation.Provider value={(document) => push({ kind: "document", document })}>
      <MediaClient.Provider value={workspace.client}>
        <View style={s.root}>
          <View style={s.content}>
            {kept}
            {isKept(place) ? null : (
              <View key={place} style={s.place}>
                {sectionPage(place)}
              </View>
            )}
          </View>
          {connection.offline && !top ? (
            <ConnectionBanner offline={connection.offline} checking={connection.checking} retry={retry} />
          ) : null}
          {resume ? <ResumeChat thread={resume} data={workspace.data} open={() => showChat(resume)} /> : null}
          <BottomNav
            items={bar}
            value={at}
            onChange={pickNav}
            onLongPress={(id) => id === "chats" && unreadIds.length > 0 && setMenu("all")}
            joined={place === "chats" || Boolean(resume)}
            center={
              lead ? (
                <RobyButton
                  agent={lead}
                  mode={centerMode({ nativeVoice: hasNativeVoice, callsReady })}
                  client={workspace.client}
                  target={() => voiceNoteTarget(workspace.data.threads, lead.id, lastChat.id)}
                  make={() => workspace.makeChat(newChatThread({ agent: lead.id }, t("newChat")))}
                  call={() => void callAgent(lead.id)}
                />
              ) : undefined
            }
          />
          {stack.pages.map((item) => (
            <StackSlide key={item.key} leaving={item.leaving} onGone={() => gone(item.key)}>
              <View
                style={[s.page, { paddingBottom: insets.bottom }]}
                accessibilityElementsHidden={item.key !== top?.key}
                importantForAccessibility={item.key === top?.key ? "auto" : "no-hide-descendants"}
                pointerEvents={item.key === top?.key ? "auto" : "none"}
              >
                {page(item)}
              </View>
            </StackSlide>
          ))}
          {more ? (
            <MoreSheet
              data={workspace.data}
              host={host}
              online={workspace.online}
              // Over a chat no section is the current one.
              {...(top ? {} : { current: place })}
              go={goTo}
              onClose={() => setMore(false)}
              freeSpace={workspace.freeSpace}
            />
          ) : null}
          {picker ? (
            <ChatPicker
              data={workspace.data}
              mode={picker}
              onClose={() => setPicker(undefined)}
              onOpen={(thread) => showChat(thread, top?.kind === "chat" ? "replace" : "push")}
              // Made in the core with its first message (see chat/newChat.ts).
              onCreate={async (agent, projectId) =>
                showChat(
                  newChatThread({ agent: agent.id, ...(projectId ? { project: projectId } : {}) }, t("newChat")),
                  top?.kind === "chat" ? "replace" : "push",
                )
              }
            />
          ) : null}
          {menuThread ? (
            <ChatMenu
              thread={menuThread}
              onClose={() => setMenu(undefined)}
              onRead={() => workspace.readThreads([menuThread.id])}
              update={(patch) => workspace.updateThread(menuThread.id, patch)}
              remove={() => workspace.deleteThread(menuThread.id)}
            />
          ) : null}
          {taskMenuTask ? (
            <TaskMenu
              task={taskMenuTask}
              data={workspace.data}
              actions={taskActions}
              onClose={() => setTaskMenu(undefined)}
              onOpen={() => push({ kind: "task", id: taskMenuTask.id })}
              openThread={openById}
              {...(taskUnread.length ? { onRead: () => workspace.readThreads(taskUnread) } : {})}
              {...(taskThreads.length
                ? {
                    onArchive: async () => {
                      for (const thread of taskThreads) await workspace.updateThread(thread.id, { archived: true });
                    },
                  }
                : {})}
            />
          ) : null}
          {menu === "all" ? (
            <BottomSheet title={t("navChats")} onClose={() => setMenu(undefined)}>
              {(dismiss) => (
                <ListRow
                  label={t("markAllRead")}
                  sub={t("unreadChats", { n: unreadIds.length })}
                  leading={<Icon name="CheckCheck" size={18} color={theme.fgMuted} />}
                  chevron={false}
                  onPress={() => dismiss(() => void workspace.readThreads(unreadIds).catch(() => undefined))}
                />
              )}
            </BottomSheet>
          ) : null}
        </View>
      </MediaClient.Provider>
    </DocumentNavigation.Provider>
  );
}
const useStyles = makeStyles((theme) => ({
  root: { flex: 1, backgroundColor: theme.bg },
  content: { flex: 1 },
  place: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  hidden: { display: "none" },
  page: { flex: 1 },
  loading: { flex: 1, gap: 12, alignItems: "center", justifyContent: "center", backgroundColor: theme.bg },
  error: { color: theme.danger, paddingHorizontal: 24, textAlign: "center" },
}));
