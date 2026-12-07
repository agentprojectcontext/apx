import type { CSSProperties } from "react";
import { Suspense, useEffect } from "react";
import { applyDesktopPrefs } from "../config/desktopPrefs.ts";
import { callScene, useCalls } from "../data/calls.ts";
import { useSlice } from "../data/createStore.ts";
import { mcpPeek } from "../data/mcpPeek.ts";
import { usePrefs } from "../data/prefs.ts";
import { data } from "../data/state.ts";
import { useThreadDialog } from "../data/threadAdmin.ts";
import { useWake } from "../data/wake.ts";
import {
  AppScreen,
  CallCard,
  CallCompanion,
  ChannelDialogs,
  ChannelScreen,
  ChannelsScreen,
  CommandPalette,
  ComputersScreen,
  ConfigModal,
  CornerCards,
  EngineSessions,
  FilesScreen,
  FlowsScreen,
  InstallArtifactDialog,
  InstallExtensionDialog,
  LiveLayer,
  listenApxFiles,
  MarketplaceScreen,
  McpPeek,
  NoticeStrip,
  PhoneDialog,
  ProjectScreen,
  ResourcesScreen,
  RoutinesScreen,
  TaskPeek,
  TasksScreen,
  ThreadDialogs,
  UsageDialog,
  WelcomeV2,
  WidgetChatHost,
} from "../lazy.ts";
import { useExtensionInstall } from "../resources/extensionInstall.ts";
import { useAnyLive } from "../surfaces/liveAny.ts";
import { widgetChatOpen } from "../surfaces/widgetChatOpen.ts";
import { ChatWorkspace } from "./ChatWorkspace.tsx";
import { DiskBanner } from "./DiskBanner.tsx";
import { BREAKPOINTS, computeLayout, layoutVars } from "./layout.ts";
import { go, nav, showsChat, useNav } from "./nav.ts";
import { OfflineBanner } from "./OfflineBanner.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { Toasts } from "./Toasts.tsx";
import { Topbar } from "./Topbar.tsx";
import { UpdateDialogHost } from "./UpdatePill.tsx";
import { ShellLayout } from "./useShellLayout.ts";
import { useSidebarCompact } from "./useSidebarCompact.ts";
import { useViewportWidth } from "./useViewportWidth.ts";

/** Topbar · Sidebar · main (chat workspace, a project, an app or a placeholder view). See SPEC §1. */
export function Shell() {
  const width = useViewportWidth();
  const view = useNav((s) => s.view);
  const flowProject = useNav((s) => s.flowProject);
  const chat = useNav(showsChat);
  const panel = useNav((s) => s.panel);
  const threadId = useNav((s) => s.threadId);
  const transcript = usePrefs((s) => s.transcriptWidth);
  const panelOpen = chat && panel != null;
  const own = usePrefs((s) => s);
  const config = useNav((s) => s.config != null);
  const channelDialog = useNav((s) => s.channelPick || s.channelEdit != null);
  const palette = useNav((s) => s.palette);
  const threadDialog = useThreadDialog() != null;
  const phone = useNav((s) => s.phone);
  const usageDialog = useNav((s) => s.usageDialog);
  const callCard = useCalls((s) => s.card != null);
  const scene = useCalls(callScene);
  // This computer listens for the voice's name while the owner allows it here and no call goes on.
  const wakeOn = useWake((s) => s.on && !s.problem);
  const mcpDialog = useSlice(mcpPeek, (s) => s.target != null);
  const extensionInstall = useExtensionInstall() != null;
  // A task opened from a chat floats over it; the Tasks screen shows its own beside the list.
  const peek = useNav((s) => s.peekTaskId != null && s.view !== "tasks");
  const widgetChat = useSlice(widgetChatOpen, (s) => s.threadId != null);
  const live = useAnyLive();
  const panelWide = useNav((s) => s.panelWide);
  const layout = computeLayout(width, panelOpen, chat && threadId != null, transcript, { ...own, panelWide });
  // Compact sidebar: the notices are a deck of cards at its foot. Full: a strip over the page. APX's own updates are
  // always in the strip.
  const sidebarCompact = useSidebarCompact();
  const separateModelCards = layout.rail && (layout.compact || layout.listW === 0);
  useShortcuts();
  useDesktopBridge();

  return (
    <div className="shell" style={layoutVars(layout) as CSSProperties}>
      <Topbar />
      <OfflineBanner />
      {/* The corner cards' place is missing here (see below and Sidebar): the disk warning comes as a strip. */}
      {sidebarCompact && layout.rail && (layout.compact || layout.listW === 0) && <DiskBanner />}
      <div className="shell__body">
        <Sidebar
          rail={layout.rail}
          width={layout.sidebarW}
          narrow={width < BREAKPOINTS.sidebarFull}
          fixed={layout.compact}
        />
        <main className="shell__main">
          {separateModelCards && (
            <Suspense fallback={null}>
              <CornerCards modelsOnly />
            </Suspense>
          )}
          <Suspense fallback={null}>
            <NoticeStrip updatesOnly={sidebarCompact} />
          </Suspense>
          <div className="shell__view">
            <ShellLayout.Provider value={layout}>
              <Suspense fallback={null}>
                {view === "app" ? (
                  <AppScreen />
                ) : view === "project" ? (
                  <ProjectScreen layout={layout} />
                ) : view === "tasks" ? (
                  <TasksScreen />
                ) : view === "flows" ? (
                  <FlowsScreen key={flowProject ?? "all"} projectId={flowProject} />
                ) : view === "routines" ? (
                  <RoutinesScreen />
                ) : view === "resources" ? (
                  <ResourcesScreen />
                ) : view === "marketplace" ? (
                  <MarketplaceScreen />
                ) : view === "files" ? (
                  <FilesScreen />
                ) : view === "computers" ? (
                  <ComputersScreen />
                ) : view === "channels" ? (
                  <ChannelsScreen />
                ) : view === "channel" ? (
                  <ChannelScreen />
                ) : view === "engine" ? (
                  <ChatWorkspace layout={layout} list={<EngineSessions />} />
                ) : (
                  <ChatWorkspace layout={layout} />
                )}
              </Suspense>
            </ShellLayout.Provider>
          </div>
        </main>
      </div>
      <Suspense fallback={null}>
        <InstallArtifactDialog />
      </Suspense>
      {extensionInstall && (
        <Suspense fallback={null}>
          <InstallExtensionDialog />
        </Suspense>
      )}
      {config && (
        <Suspense fallback={null}>
          <ConfigModal />
        </Suspense>
      )}
      {channelDialog && (
        <Suspense fallback={null}>
          <ChannelDialogs />
        </Suspense>
      )}
      {palette && (
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
      )}
      {threadDialog && (
        <Suspense fallback={null}>
          <ThreadDialogs />
        </Suspense>
      )}
      {phone && (
        <Suspense fallback={null}>
          <PhoneDialog />
        </Suspense>
      )}
      {mcpDialog && (
        <Suspense fallback={null}>
          <McpPeek />
        </Suspense>
      )}
      {usageDialog && (
        <Suspense fallback={null}>
          <UsageDialog />
        </Suspense>
      )}
      {widgetChat && (
        <Suspense fallback={null}>
          <WidgetChatHost />
        </Suspense>
      )}
      {peek && (
        <Suspense fallback={null}>
          <TaskPeek />
        </Suspense>
      )}
      <UpdateDialogHost />
      {/* It knows on its own whether it was seen: the first screen carries none of it. */}
      <Suspense fallback={null}>
        <WelcomeV2 />
      </Suspense>
      {/* Over the foot of the list column: on a phone, or with the list hidden, it would cover the composer. */}
      {layout.rail && !layout.compact && layout.listW > 0 && (
        <Suspense fallback={null}>
          <CornerCards floating modelsOnly={!sidebarCompact} />
        </Suspense>
      )}
      {live && (
        <Suspense fallback={null}>
          <LiveLayer />
        </Suspense>
      )}
      {callCard && (
        <Suspense fallback={null}>
          <CallCard />
        </Suspense>
      )}
      {(scene === "elsewhere" || (scene === "quiet" && wakeOn)) && (
        <Suspense fallback={null}>
          <CallCompanion />
        </Suspense>
      )}
      <Toasts />
    </div>
  );
}

/** ⌘K searches, ⌘, opens Config, ⌘J jumps to the super-agent's chat, ⌘[ / ⌘] go back/forward. */
function useShortcuts() {
  useEffect(() => {
    const resetHints = () => document.documentElement.removeAttribute("data-shortcuts-active");
    const updateHints = (e: KeyboardEvent) => {
      document.documentElement.toggleAttribute(
        "data-shortcuts-active",
        (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey,
      );
    };
    const onVisibility = () => {
      if (document.hidden) resetHints();
    };
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // Alt+← / Alt+→ also step places (same idea as a browser).
      if (e.altKey && !mod && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        if (e.key === "ArrowLeft") go.back();
        else go.forward();
        return;
      }
      if (!mod || e.altKey || e.shiftKey) return;
      if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        go.palette(true);
      } else if (e.key === ",") {
        e.preventDefault();
        go.config();
      } else if (e.key === "j" || e.key === "J") {
        const home = Object.values(data.get().threads).find((t) => t.kind === "home");
        if (!home) return;
        e.preventDefault();
        go.inboxThread(home.id);
      } else if (e.key === "[" || e.code === "BracketLeft") {
        e.preventDefault();
        go.back();
      } else if (e.key === "]" || e.code === "BracketRight") {
        e.preventDefault();
        go.forward();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", updateHints, true);
    window.addEventListener("keyup", updateHints, true);
    window.addEventListener("blur", resetHints);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", updateHints, true);
      window.removeEventListener("keyup", updateHints, true);
      window.removeEventListener("blur", resetHints);
      document.removeEventListener("visibilitychange", onVisibility);
      resetHints();
    };
  }, []);
}

/** In the desktop app: apply its settings once, and open the chat the quick window hands over. */
function useDesktopBridge() {
  useEffect(() => {
    void applyDesktopPrefs();
    window.apxDesktop?.setTitleBar?.(nav.get().mode);
    return window.apxDesktop?.onOpenThread?.((id) => go.thread(id));
  }, []);
  useEffect(listenApxFiles, []);
}
