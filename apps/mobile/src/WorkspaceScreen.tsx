import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, BackHandler, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { hasNativeVoice } from "../modules/apx-voice";
import { ChatScreen, type ChatSpot } from "./ChatScreen";
import { useCarNative, useCarSync, useCarTrip } from "./car/hooks";
import { tripSummary } from "./car/model";
import { DocumentNavigation, type DocumentRef } from "./chat/documents";
import { isNewChat, newChatThread } from "./chat/newChat";
import type { Creds } from "./creds";
import type { HatForm } from "./hats/hats";
import { useHats } from "./hats/useHats";
import { channelName, inboxThreads, ofTask, taskTalked } from "./hooks/chatSelectors";
import { inboxItems } from "./hooks/inboxItems";
import { useCallsReady } from "./hooks/useCallsReady";
import { useConnection } from "./hooks/useConnection";
import { useNotifications } from "./hooks/useNotifications";
import type { Routine, Thread } from "./hooks/useWorkspace";
import { useWorkspace } from "./hooks/useWorkspace";
import { t } from "./i18n";
import { AppMenu } from "./nav/AppMenu";
import { MoreSheet } from "./nav/MoreSheet";
import { type Place, sectionOf } from "./nav/places";
import { ResumeChat } from "./nav/ResumeChat";
import { useLastChat, usePlaces } from "./nav/usePlaces";
import { setViewingThread } from "./notifications";
import { OneAgentNotice } from "./oneagent/OneAgentNotice";
import { AboutPage } from "./pages/AboutPage";
import { AgentFolderPage } from "./pages/AgentFolderPage";
import { ArchivedChatsPage } from "./pages/ArchivedChatsPage";
import { CarModePage } from "./pages/CarModePage";
import { ChatsPage } from "./pages/ChatsPage";
import { DeletedTasksPage } from "./pages/DeletedTasksPage";
import { DocumentPage } from "./pages/DocumentPage";
import { FilesPage } from "./pages/FilesPage";
import { HatEditPage } from "./pages/HatEditPage";
import { HatPage } from "./pages/HatPage";
import { HatsImportPage } from "./pages/HatsImportPage";
import { HatsPage } from "./pages/HatsPage";
import { InboxPage } from "./pages/InboxPage";
import { MemoryPage } from "./pages/MemoryPage";
import { MoreDetailPage } from "./pages/MoreDetailPage";
import { NewProjectPage } from "./pages/NewProjectPage";
import { NewTaskPage } from "./pages/NewTaskPage";
import { RoutineDetailPage } from "./pages/RoutineDetailPage";
import { RoutineEditPage } from "./pages/RoutineEditPage";
import { RoutinesPage } from "./pages/RoutinesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { type SettingsTopic, SettingsTopicPage } from "./pages/SettingsTopicPage";
import { SharedFilesPage } from "./pages/SharedFilesPage";
import { TaskDetailPage } from "./pages/TaskDetailPage";
import { type NewEntry, TasksPage } from "./pages/TasksPage";
import { TripPage } from "./pages/TripPage";
import { type NoticeRef, noticeRef } from "./pairing";
import { ApxError, noticeTarget, type Surface } from "./protocol";
import { centerMode, voiceNoteTarget } from "./roby/center";
import { RobyButton } from "./roby/RobyButton";
import { SurfacesScreen, SurfaceView } from "./SurfacesScreen";
import { ChatMenu } from "./ui/ChatMenu";
import { ChatPicker } from "./ui/ChatPicker";
import { Connecting, ConnectionBanner, ConnectionEmpty } from "./ui/ConnectionState";
import { flash } from "./ui/Flash";
import { Icon } from "./ui/Icon";
import { BottomSheet, Drawer, ListRow, MenuContext, PageView, type StackPage, useDrawer, usePageStack } from "./ui/kit";
import { BottomNav, type NavItem } from "./ui/kit/BottomNav";
import { MediaClient } from "./ui/media/context";
import { LinkClient } from "./ui/openLink";
import { makeStyles, useTheme } from "./ui/theme";
import { ALL_CHATS, useChatFilter } from "./viewPrefs";
import { boss, callAgent, useNativeVoice } from "./voice";

/** Kept mounted once opened, so each keeps its scroll and state while another place is shown. */
const KEPT = ["chats", "inbox", "tasks"] as const;
type Kept = (typeof KEPT)[number];
const isKept = (place: Place): place is Kept => (KEPT as readonly Place[]).includes(place);

/** What opens over a place, with the bar still under it: a chat, an app, a routine, a task, the archived chats. */
type Page =
  | { kind: "chat"; thread: Thread; focus?: ChatSpot; write?: boolean }
  | { kind: "channelInbox"; id: string; title: string }
  | { kind: "surface"; surface: Surface }
  | { kind: "archived" }
  | { kind: "deletedTasks" }
  | { kind: "document"; document: DocumentRef }
  | { kind: "routine" | "routineEdit"; routine: Routine }
  | { kind: "task"; id: string }
  | { kind: "newTask"; as?: NewEntry }
  | { kind: "newProject" }
  | { kind: "hat"; id: string }
  | { kind: "hatsImport" }
  /** Writing a hat: a new one, or a change to one as it was read. */
  | { kind: "hatEdit"; id?: string; from?: HatForm }
  /** A project with two versions of its agents: which one stays. */
  | { kind: "agentFolder"; project: string }
  | { kind: "car" }
  | { kind: "trip" }
  | { kind: "settings"; topic: SettingsTopic };

export function WorkspaceScreen({
  creds,
  onUnpair,
  focus,
  onFocused,
}: {
  creds: Creds;
  onUnpair: () => void;
  /** What to bring up (from a scanned link, or a notice in the ntfy app); `onFocused` once it is taken. */
  focus?: NoticeRef;
  onFocused?: () => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  const workspace = useWorkspace(creds);
  const hats = useHats(workspace.call, workspace.data.former);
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
  const callsReady = useCallsReady(workspace.client, workspace.online);
  const lastChat = useLastChat(workspace.data.threads);
  const { place, from, section, go } = usePlaces();
  const [visited, setVisited] = useState<ReadonlySet<Place>>(() => new Set(["chats"]));
  useEffect(() => setVisited((seen) => (seen.has(place) ? seen : new Set([...seen, place]))), [place]);
  const drawer = useDrawer();
  /** The list of sections that rises from the bar. */
  const [more, setMore] = useState(false);
  /** Goes up each time the menu asks for the chats' search. */
  const [find, setFind] = useState(0);
  const stack = usePageStack<Page>();
  const [chatFilter, setChatFilter] = useChatFilter();
  const [chatListKey, setChatListKey] = useState(0);
  const { threads, tasks } = workspace.data;
  const unreadChats = useMemo(
    () =>
      inboxThreads(threads, true)
        .filter((thread) => thread.unread > 0 && !ofTask(thread, { threads, tasks }))
        .reduce((n, thread) => n + thread.unread, 0),
    [threads, tasks],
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
      pause: workspace.pauseTask,
      toChat: workspace.taskToChat,
      start: workspace.startTask,
    }),
    [
      workspace.taskDetail,
      workspace.updateTask,
      workspace.closeTask,
      workspace.deleteTask,
      workspace.pauseTask,
      workspace.taskToChat,
      workspace.startTask,
    ],
  );
  const sessionActions = useMemo(
    () => ({
      create: async (engine: string, project: string) => workspace.newSession(engine, project),
      load: workspace.loadSessions,
      resume: workspace.resumeSession,
    }),
    [workspace.newSession, workspace.loadSessions, workspace.resumeSession],
  );
  const [picker, setPicker] = useState<"switch" | "new">();
  /** A chat's long-press sheet, or the Chats tab's ("mark all read"). */
  const [menu, setMenu] = useState<Thread | "all">();
  const [tapped, setTapped] = useState<NoticeRef>();
  const top = stack.top;
  // News about the chat on screen does not sound; the others still do.
  const viewing = top?.kind === "chat" ? top.thread.id : undefined;
  useEffect(() => {
    setViewingThread(viewing);
    return () => setViewingThread(undefined);
  }, [viewing]);
  useEffect(() => {
    const receive = (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data;
      if (data) setTapped(noticeRef(data));
      Notifications.clearLastNotificationResponse();
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(receive);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) receive(response);
    });
    return () => subscription.remove();
  }, []);
  const { push, back, replace, clear } = stack;
  const { readThreads } = workspace;
  const { opened: chatOpened } = lastChat;
  /** A chat opens over what is on screen; the one already on top stays as it is. */
  const showChat = useCallback(
    (thread: Thread, how: "push" | "replace" = "push", focus?: ChatSpot, write = false) => {
      if (viewing === thread.id && !focus) return;
      (how === "replace" ? replace : push)({
        kind: "chat",
        thread,
        ...(focus ? { focus } : {}),
        ...(write ? { write } : {}),
      });
      chatOpened(thread);
      if (!isNewChat(thread.id) && thread.unread > 0) void readThreads([thread.id]).catch(() => undefined);
    },
    [viewing, push, replace, readThreads, chatOpened],
  );
  /**
   * Back from the page on top. From a task's own chat it is always to the task, also when a notice opened the chat
   * (DECISIONS.md#d-355).
   */
  const { pages } = stack;
  const leave = useCallback(() => {
    const [under, chat] = [pages.at(-2), pages.at(-1)];
    const task = chat?.kind === "chat" ? taskTalked(chat.thread) : undefined;
    if (!task || (under?.kind === "task" && under.id === task)) return back();
    replace({ kind: "task", id: task });
    return true;
  }, [pages, back, replace]);
  const { close: closeMenu } = drawer;
  // Android's back button climbs out of the open page before it leaves the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (picker) setPicker(undefined);
      else if (leave()) return true;
      else if (place !== "chats") go("chats", -1);
      else return false;
      return true;
    });
    return () => sub.remove();
  }, [picker, leave, place, go]);
  /** A chat by id, from the list or asked of the core; `focus` scrolls it to one of its messages, or to a moment. */
  const openById = (id: string, focus?: ChatSpot, how: "push" | "replace" = "push") => {
    const found = workspace.data.threads.find((item) => item.id === id);
    if (found) {
      showChat(found, how, focus);
      return Promise.resolve(true);
    }
    return workspace.openThread(id).then(
      (result) => {
        showChat(result.thread as Thread, how, focus);
        return true;
      },
      () => {
        flash(t("chatNotOpened"), "TriangleAlert");
        return false;
      },
    );
  };
  /** A notice tapped outside the app: where it is answered. The menu and the list of sections would cover it. */
  const openNotice = (notice: NoticeRef) => {
    closeMenu();
    setMore(false);
    const to = noticeTarget({ ...notice, kind: notice.kind ?? "" });
    if (to.open === "task") push({ kind: "task", id: to.task });
    else if (to.open === "thread") void openById(to.thread);
    else if (to.open === "folder") push({ kind: "agentFolder", project: to.project });
    else goTo(to.open === "place" && (to.place === "tasks" || to.place === "routines") ? to.place : "inbox");
  };
  const { answered } = workspace;
  // Opened from closed, it waits for the core's first answer: before that no page has anything to show.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per tap, with the handlers of that render
  useEffect(() => {
    const notice = focus ?? tapped;
    if (!notice || !answered) return;
    setTapped(undefined);
    if (focus) onFocused?.();
    if (Object.keys(notice).length) openNotice(notice);
  }, [focus, tapped, answered]);
  /** Lets in, or not, someone who wrote on a channel. Decided elsewhere or expired: said, and its card goes. */
  const answerAccess = async (code: string, decision: "contact" | "deny") => {
    try {
      await workspace.client.call("pairing.respond", { code, decision });
    } catch (error) {
      if (!(error instanceof ApxError) || (error.code !== "conflict" && error.code !== "not_found")) throw error;
      flash(t("accessGone"));
    }
  };
  const newChat = () => setPicker("new");
  /** A chat with the super-agent about the hats: it goes over them all by itself, or waits for the owner's question. */
  const reviewHats = async (agent: string, mine: boolean) => {
    try {
      const chat = await workspace.makeChat(newChatThread({ agent }, t("hatsReviewTitle")));
      if (!mine) await workspace.call("threads.send", { thread: chat.id, text: t("hatsReviewAsk"), mode: "send" });
      showChat(chat);
    } catch (e) {
      Alert.alert(t("hatsReviewTitle"), e instanceof Error ? e.message : String(e));
    }
  };
  // Another page's "its chats": the filter narrows to that project ("all": every project).
  const toChats = (project: string) => {
    setChatFilter({ ...chatFilter, projects: project === "all" ? [] : [project] });
    clear();
    go("chats");
  };
  /** Another place, from the bar or the menu: what was open over the last one closes (a chat stays one tap away). */
  const goTo = (next: Place) => {
    clear();
    go(next);
  };
  const showAllChats = () => {
    setChatFilter({ ...ALL_CHATS, byChannel: chatFilter.byChannel });
    setFind(0);
    setChatListKey((key) => key + 1);
    goTo("chats");
  };
  const page = (item: StackPage<Page>) => {
    switch (item.kind) {
      case "channelInbox":
        return (
          <ChatsPage
            data={workspace.data}
            open={showChat}
            refresh={workspace.refresh}
            menu={setMenu}
            account={{ id: item.id, title: item.title, back, clear: showAllChats }}
          />
        );
      case "surface":
        return <SurfaceView surface={item.surface} client={workspace.client} onBack={back} />;
      case "chat":
        return (
          <ChatScreen
            refreshInputs={workspace.refreshInputs}
            key={item.thread.id}
            creds={creds}
            onUnpair={onUnpair}
            base={item.thread}
            {...(item.focus ? { focus: item.focus } : {})}
            write={item.write}
            data={workspace.data}
            onSwitch={() => setPicker("switch")}
            onNewChat={newChat}
            make={workspace.makeChat}
            onMade={(made) => showChat(made, "replace")}
            onOpenThread={openById}
            onOpenTask={(id) => push({ kind: "task", id })}
            routineRuns={workspace.routineRuns}
            onOpenRun={(id) => void openById(id, undefined, "replace")}
            onRoutine={(id) => {
              const routine = workspace.data.routines.find((item) => item.id === id);
              if (routine) push({ kind: "routine", routine });
            }}
            loadTask={taskActions.detail}
            onBack={leave}
          />
        );
      case "document":
        return <DocumentPage document={item.document} client={workspace.client} back={back} />;
      case "archived":
        return <ArchivedChatsPage data={workspace.data} back={back} open={showChat} menu={setMenu} />;
      case "deletedTasks":
        return (
          <DeletedTasksPage
            projects={workspace.data.projects}
            back={back}
            load={workspace.deletedTasks}
            restore={workspace.restoreTask}
          />
        );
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
            {...(item.as === "idea" ? { idea: true } : item.as ? { kind: item.as } : {})}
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
            talk={(chat) => showChat(chat, "push", undefined, true)}
          />
        );
      case "settings":
        return (
          <SettingsTopicPage
            topic={item.topic}
            back={back}
            creds={creds}
            data={workspace.data}
            call={workspace.call}
            host={host}
            disconnect={onUnpair}
            load={workspace.noticePrefs}
            save={workspace.setNoticePrefs}
            voice={workspace.voiceStatus}
            online={workspace.online}
            saveWakeWords={workspace.setWakeWords}
          />
        );
      case "car":
        return <CarModePage creds={creds} call={workspace.call} back={back} />;
      case "trip":
        return <TripPage view={trip.view} answer={trip.answer} back={back} />;
      case "agentFolder":
        return (
          <AgentFolderPage
            project={workspace.data.projects.find((p) => p.id === item.project)}
            call={workspace.call}
            back={back}
          />
        );
      case "hat":
        return (
          <HatPage
            id={item.id}
            hats={hats}
            call={workspace.call}
            back={back}
            edit={(from) => push({ kind: "hatEdit", id: item.id, from })}
          />
        );
      case "hatsImport":
        return <HatsImportPage hats={hats} call={workspace.call} back={back} />;
      case "hatEdit":
        return (
          <HatEditPage
            hat={hats.list?.hats.find((h) => h.id === item.id)}
            from={item.from}
            call={workspace.call}
            back={back}
            saved={(id) => {
              void hats.load();
              if (item.id) back();
              else replace({ kind: "hat", id });
            }}
          />
        );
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
  /** The sections without a kept page; the bar stays under them. */
  const sectionPage = (id: Exclude<Place, Kept>) => {
    switch (id) {
      case "apps":
        return <SurfacesScreen client={workspace.client} open={(surface) => push({ kind: "surface", surface })} />;
      case "routines":
        return (
          <RoutinesPage
            data={workspace.data}
            open={(routine) => push({ kind: "routine", routine })}
            actions={routineActions}
          />
        );
      case "about":
        return <AboutPage data={workspace.data} url={creds.url} load={workspace.serverInfo} />;
      case "files":
        return <FilesPage data={workspace.data} actions={fileActions} />;
      case "shared":
        return (
          <SharedFilesPage
            data={workspace.data}
            actions={sharedActions}
            openMessage={(thread, message) => openById(thread, message)}
          />
        );
      case "hats":
        return (
          <HatsPage
            hats={hats}
            open={(id) => push({ kind: "hat", id })}
            write={() => push({ kind: "hatEdit" })}
            bring={() => push({ kind: "hatsImport" })}
            review={lead && { name: lead.name, start: (mine) => reviewHats(lead.id, mine) }}
          />
        );
      case "memory":
        return <MemoryPage data={workspace.data} actions={memoryActions} />;
      case "settings":
        return (
          <SettingsPage
            data={workspace.data}
            host={host}
            open={(topic) => push({ kind: "settings", topic })}
            openCar={() => push({ kind: "car" })}
          />
        );
      default:
        return (
          <MoreDetailPage
            id={id}
            data={workspace.data}
            openProject={toChats}
            openChannel={(channel) =>
              push({ kind: "channelInbox", id: channel.id, title: channel.label || channelName(channel.type) })
            }
            chatWith={(agent) => showChat(newChatThread({ agent: agent.id }, t("newChat")))}
            newProject={() => push({ kind: "newProject" })}
          />
        );
    }
  };
  // The kept places under an opened page re-render only when what they show changes, not each time a page opens or closes.
  const latest = useRef({ showChat, openById, newChat, push, goTo });
  latest.current = { showChat, openById, newChat, push, goTo };
  const on = useMemo(
    () => ({
      showChat: (thread: Thread) => latest.current.showChat(thread),
      openById: (id: string) => latest.current.openById(id),
      talk: (thread: Thread) => latest.current.showChat(thread, "push", undefined, true),
      newChat: () => latest.current.newChat(),
      push: (page: Page) => latest.current.push(page),
      goTo: (next: Place) => latest.current.goTo(next),
    }),
    [],
  );
  const keptPage = (id: Kept) => {
    switch (id) {
      case "chats":
        return (
          <ChatsPage
            key={chatListKey}
            data={workspace.data}
            find={find}
            open={on.showChat}
            create={on.newChat}
            refresh={workspace.refresh}
            filter={chatFilter}
            setFilter={setChatFilter}
            menu={setMenu}
            openTask={(id) => on.push({ kind: "task", id })}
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
            openTask={(id) => on.push({ kind: "task", id })}
            openPlace={on.goTo}
            openFolder={(project) => on.push({ kind: "agentFolder", project })}
            answerAccess={answerAccess}
            read={workspace.readNotice}
            respond={workspace.respond}
            rerun={workspace.runRoutine}
            continueSession={workspace.continueDelegation}
            startTask={workspace.startTask}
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
            create={(as) => on.push({ kind: "newTask", as })}
            loadEnded={workspace.loadEndedTasks}
            openDeleted={() => on.push({ kind: "deletedTasks" })}
            openThread={on.openById}
            talk={on.talk}
            {...(tripNow.active ? { trip: { waiting: tripNow.waiting, open: () => on.push({ kind: "trip" }) } } : {})}
          />
        );
    }
  };
  const shown = KEPT.filter((id) => visited.has(id) || id === place);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keptPage reads only these and the stable `on` handlers
  const kept = useMemo(
    () => shown.map((id) => ({ id, page: keptPage(id) })),
    [
      place,
      visited,
      find,
      workspace.data,
      inbox,
      chatFilter,
      chatListKey,
      taskActions,
      tripNow.active,
      tripNow.waiting,
    ],
  );
  if (workspace.data.threads.length === 0) {
    if (connection.offline)
      return <ConnectionEmpty offline={connection.offline} host={host} checking={connection.checking} retry={retry} />;
    if (!workspace.answered) return <Connecting />;
  }
  const menuThread =
    menu && menu !== "all" ? (workspace.data.threads.find((x) => x.id === menu.id) ?? menu) : undefined;
  const unreadIds = threads
    .filter((thread) => thread.unread > 0 && !ofTask(thread, { threads, tasks }))
    .map((thread) => thread.id);
  const last = sectionOf(section);
  const bar: Array<NavItem<Place | "more">> = [
    { id: "chats", label: t("navChats"), icon: "MessageCircle", badge: unreadChats },
    { id: "inbox", label: t("navInbox"), icon: "Inbox", badge: inbox.length },
    ...(last ? [{ id: last.id, label: t(last.label), icon: last.icon }] : []),
    { id: "more", label: t("navMore"), icon: "MoreHorizontal" },
  ];
  // A screen reader does not reach what is behind a page or the menu; the bar is behind the menu only.
  const outOfReach = (behind: boolean) =>
    ({
      accessibilityElementsHidden: behind,
      importantForAccessibility: behind ? "no-hide-descendants" : "auto",
    }) as const;
  // The settings take the whole screen: the one place without the bar.
  const bare = top ? top.kind === "settings" || top.kind === "car" : place === "settings";
  const resume = top || place === "chats" ? undefined : lastChat.thread;
  return (
    <DocumentNavigation.Provider value={(document) => push({ kind: "document", document })}>
      <LinkClient.Provider value={workspace.client}>
        <MediaClient.Provider value={workspace.client}>
          <View style={s.root}>
            <View style={[s.content, bare && { paddingBottom: insets.bottom }]}>
              <View style={s.content} {...outOfReach(Boolean(top) || drawer.shown)} {...drawer.swipe}>
                <MenuContext.Provider value={drawer.open}>
                  {kept.map((item) => (
                    <PageView key={item.id} on={item.id === place && !top} hidden={item.id !== place} from={from}>
                      {item.page}
                    </PageView>
                  ))}
                  {isKept(place) ? null : (
                    <PageView key={place} on={!top} from={from}>
                      {sectionPage(place)}
                    </PageView>
                  )}
                </MenuContext.Provider>
              </View>
              {stack.pages.map((item) => (
                <PageView key={item.key} on={item.key === top?.key}>
                  <View
                    style={s.page}
                    {...outOfReach(item.key !== top?.key || drawer.shown)}
                    pointerEvents={item.key === top?.key ? "auto" : "none"}
                  >
                    {page(item)}
                  </View>
                </PageView>
              ))}
            </View>
            {/* After the pages: they change over it, and it stays. The keyboard covers it. */}
            <View {...outOfReach(drawer.shown)}>
              {connection.offline && !top ? (
                <ConnectionBanner offline={connection.offline} checking={connection.checking} retry={retry} />
              ) : null}
              {resume && !bare ? (
                <ResumeChat thread={resume} data={workspace.data} open={() => showChat(resume)} />
              ) : null}
              {bare ? null : (
                <BottomNav
                  items={bar}
                  value={place}
                  onChange={(id) => (id === "more" ? setMore(true) : goTo(id))}
                  onLongPress={(id) => id === "chats" && unreadIds.length > 0 && setMenu("all")}
                  center={
                    lead ? (
                      <RobyButton
                        agent={lead}
                        mode={centerMode({ nativeVoice: hasNativeVoice, callsReady })}
                        face={top?.kind === "chat"}
                        client={workspace.client}
                        target={() => voiceNoteTarget(workspace.data.threads, lead.id, lastChat.id)}
                        make={() => workspace.makeChat(newChatThread({ agent: lead.id }, t("newChat")))}
                        call={() => void callAgent(lead.id)}
                      />
                    ) : undefined
                  }
                />
              )}
            </View>
            <Drawer control={drawer}>
              <AppMenu
                data={workspace.data}
                host={host}
                online={workspace.online}
                current={place}
                go={goTo}
                openChat={showChat}
                search={() => {
                  goTo("chats");
                  setFind((n) => n + 1);
                }}
                newChat={newChat}
                close={drawer.close}
                freeSpace={workspace.freeSpace}
              />
            </Drawer>
            <OneAgentNotice
              client={workspace.client}
              online={workspace.online}
              listen={workspace.listen}
              agents={workspace.data.agents}
              projects={workspace.data.projects}
              openRoutines={() => goTo("routines")}
            />
            {more ? <MoreSheet data={workspace.data} current={place} go={goTo} onClose={() => setMore(false)} /> : null}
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
      </LinkClient.Provider>
    </DocumentNavigation.Provider>
  );
}
const useStyles = makeStyles((theme) => ({
  root: { flex: 1, backgroundColor: theme.bg },
  content: { flex: 1 },
  page: { flex: 1 },
}));
