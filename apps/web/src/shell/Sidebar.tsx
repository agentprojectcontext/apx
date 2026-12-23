import { ContextMenu, IconButton, Icons, Kbd, NavItem, ResizeHandle } from "@apx/ui";
import { type ReactNode, Suspense, useEffect, useMemo } from "react";
import { markAllRead } from "../data/actions.ts";
import { loadChannels } from "../data/channels.ts";
import { inInbox } from "../data/identity.ts";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { useTaskHomes } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { ofTask, unreadListed } from "../inbox/groupThreads.ts";
import { clearFilter, soleFilter, useInboxFilter } from "../inbox/inboxFilter.ts";
import { NewChatMenu } from "../inbox/NewChatMenu.tsx";
import { AppsDock, CornerCards, DesktopInstallNotice } from "../lazy.ts";
import { AccountRow } from "./AccountRow.tsx";
import { ChannelsNav } from "./ChannelsNav.tsx";
import { DiskMark } from "./DiskMark.tsx";
import { macButtons, useDesktopClass } from "./desktop.ts";
import { ExternalSessionsNav } from "./ExternalSessionsNav.tsx";
import { HelpMenu } from "./HelpMenu.tsx";
import { LAYOUT } from "./layout.ts";
import { NavArrows } from "./NavArrows.tsx";
import { go, useNav } from "./nav.ts";
import { ProjectsNav } from "./ProjectsNav.tsx";
import { RecentChats, useRecentChats } from "./RecentChats.tsx";
import { SidebarReorder } from "./SidebarReorder.tsx";
import {
  inOrder,
  moveSidebarPart,
  type SectionId,
  SIDEBAR_SECTIONS,
  SIDEBAR_VIEWS,
  useSidebarMenu,
  useSidebarShows,
  type ViewId,
} from "./sidebarParts.ts";

/**
 * Search and new chat · the sections, each one a screen or a row whose items open beside it · the last chats · the
 * projects · the account with the APX in use, and help. `rail` = a column of icons (LAYOUT.sidebarRailW). Its edge folds
 * and unfolds it (click or drag) and sets its width; `narrow`: the window is narrow enough to fold it on its own;
 * `fixed`: a phone, where it stays a rail.
 */
export function Sidebar({
  rail,
  width,
  narrow,
  fixed,
}: {
  rail: boolean;
  width: number;
  narrow: boolean;
  fixed: boolean;
}) {
  const t = useT();
  const view = useNav((s) => s.view);
  const threads = useData((s) => s.threads);
  const computers = useData((s) => s.computers.shown);
  const screensInUse = useData((s) => s.computers.inUse);
  useEffect(() => {
    void loadChannels();
  }, []);

  const desktop = useDesktopClass();
  const shows = useSidebarShows();
  const routines = usePrefs((s) => s.inboxRoutines);
  // The width it opens to: the one the owner dragged it to.
  const open = usePrefs((s) => s.sidebarW) || undefined;
  const taskHomes = useTaskHomes();
  // The same chats the Inbox's own button reads.
  const unreadIds = useMemo(() => unreadListed(threads, { routines, taskHomes }), [threads, routines, taskHomes]);
  const unread = useMemo(() => {
    let n = 0;
    for (const t of Object.values(threads)) if (inInbox(t, routines) && !ofTask(t, threads, taskHomes)) n += t.unread;
    return n;
  }, [threads, routines, taskHomes]);

  // An account picked under Channels narrows the Inbox to its chats: Channels is where the owner is, and Inbox leads
  // back to every chat.
  const accountView = useInboxFilter((f) => soleFilter(f)?.kind === "accounts");
  const recent = useRecentChats();
  // Unfolded, the open chat is marked on its own row.
  const chatsFolded = usePrefs((s) => s.chatsFolded);
  const threadId = useNav((s) => s.threadId);
  const recentOpen = !rail && !chatsFolded && shows("chats") && recent.some((c) => c.id === threadId);
  const sidebarMenu = useSidebarMenu();
  const navOrder = usePrefs((s) => s.navOrder);
  const sectionOrder = usePrefs((s) => s.sectionOrder);
  const views: Record<ViewId, ReactNode> = {
    inbox: (
      <ContextMenu
        items={[
          {
            label: t("inbox.markAllRead"),
            icon: <Icons.CheckCheck />,
            disabled: unreadIds.length === 0,
            onSelect: () => void markAllRead(unreadIds),
          },
          { type: "separator" },
          ...sidebarMenu,
        ]}
      >
        <NavItem
          collapsed={rail}
          icon={<Icons.Inbox />}
          label={t("nav.inbox")}
          count={unread}
          active={view === "inbox" && !accountView && !recentOpen}
          onClick={() => {
            if (accountView) clearFilter();
            go.inbox();
          }}
        />
      </ContextMenu>
    ),
    tasks: (
      <NavItem
        collapsed={rail}
        icon={<Icons.ListChecks />}
        label={t("nav.tasks")}
        active={view === "tasks"}
        onClick={() => go.view("tasks")}
      />
    ),
    flows: (
      <NavItem
        collapsed={rail}
        icon={<Icons.GitBranch />}
        label={t("nav.flows")}
        active={view === "flows"}
        onClick={() => go.flows()}
      />
    ),
    routines: (
      <NavItem
        collapsed={rail}
        icon={<Icons.Clock />}
        label={t("nav.routines")}
        active={view === "routines"}
        onClick={() => go.view("routines")}
      />
    ),
    resources: (
      <NavItem
        collapsed={rail}
        icon={<Icons.Layers />}
        label={t("nav.resources")}
        active={view === "resources"}
        onClick={() => go.view("resources")}
      />
    ),
    marketplace: (
      <NavItem
        collapsed={rail}
        icon={<Icons.Store />}
        label={t("nav.marketplace")}
        active={view === "marketplace"}
        onClick={() => go.marketplace()}
      />
    ),
    files: (
      <NavItem
        collapsed={rail}
        icon={<Icons.Paperclip />}
        label={t("nav.files")}
        active={view === "files"}
        onClick={() => go.view("files")}
      />
    ),
    memory: (
      <NavItem
        collapsed={rail}
        icon={<Icons.Brain />}
        label={t("nav.memory")}
        active={view === "memory"}
        onClick={() => go.view("memory")}
      />
    ),
    computers: computers ? (
      <NavItem
        collapsed={rail}
        icon={<Icons.Monitor />}
        label={t("nav.computers")}
        count={screensInUse || undefined}
        active={view === "computers"}
        onClick={() => go.view("computers")}
      />
    ) : null,
  };
  const sections: Record<SectionId, ReactNode> = {
    sessions: <ExternalSessionsNav rail={rail} />,
    channels: <ChannelsNav rail={rail} />,
    apps: (
      <Suspense fallback={null}>
        <AppsDock rail={rail} />
      </Suspense>
    ),
  };
  const viewIds = inOrder(
    SIDEBAR_VIEWS.map((v) => v.id),
    navOrder,
  ).filter((id) => shows(id) && views[id] != null);
  const sectionIds = inOrder(
    SIDEBAR_SECTIONS.map((v) => v.id),
    sectionOrder,
  ).filter((id) => shows(id));

  return (
    <aside className={`sidebar${rail ? " is-rail" : ""}${desktop}`} aria-label={t("nav.label")}>
      {/* On a Mac the window's own buttons sit here. */}
      <div className="sidebar__window">{!rail && macButtons(desktop) && <NavArrows />}</div>
      {!fixed && (
        <ResizeHandle
          className="sidebar__resize"
          width={rail ? (open ?? LAYOUT.sidebarW) : width}
          min={LAYOUT.sidebarMinW}
          max={LAYOUT.sidebarMaxW}
          onResize={(w) => setPrefs({ sidebarW: w })}
          collapsed={rail}
          collapsedWidth={LAYOUT.sidebarRailW}
          onCollapsedChange={(fold) =>
            setPrefs(
              fold ? { sidebarCollapsed: true, sidebarOpen: false } : { sidebarCollapsed: false, sidebarOpen: narrow },
            )
          }
          label={t("nav.resize")}
          hint={t(rail ? "nav.unfoldHint" : "nav.resizeHint")}
        />
      )}
      <div className="sidebar__top">
        {rail ? (
          <IconButton
            className="sidebar__railbtn"
            label={t("nav.search")}
            tooltipSide="right"
            icon={<Icons.Search />}
            onClick={() => go.palette(true)}
          />
        ) : (
          <button type="button" className="sidebar__search" onClick={() => go.palette(true)}>
            <Icons.Search size={16} />
            <span className="sidebar__searchlabel">{t("nav.search")}</span>
            <Kbd keys={["⌘", "K"]} data-shortcut-modifier />
          </button>
        )}
        <NewChatMenu
          projectId={undefined}
          trigger={
            <IconButton
              className="sidebar__newchat"
              variant="primary"
              shape="circle"
              label={t("nav.newChat")}
              tooltipSide={rail ? "right" : "bottom"}
              icon={<Icons.SquarePen />}
            />
          }
        />
      </div>
      <ContextMenu items={sidebarMenu} render={<div className="sidebar__scroll" />}>
        <nav className="sidebar__nav" aria-label={t("nav.showViews")}>
          {viewIds.map((id) => (
            <SidebarReorder
              key={id}
              id={id}
              kind="view"
              order={viewIds}
              onMove={(moved, index) => moveSidebarPart("navOrder", viewIds, moved, index)}
            >
              {views[id]}
            </SidebarReorder>
          ))}
          {sectionIds.map((id) => (
            <SidebarReorder
              key={id}
              id={id}
              kind="section"
              order={sectionIds}
              onMove={(moved, index) => moveSidebarPart("sectionOrder", sectionIds, moved, index)}
            >
              {sections[id]}
            </SidebarReorder>
          ))}
          {rail && shows("projects") && <ProjectsNav rail />}
        </nav>
        {!rail && shows("chats") && <RecentChats chats={recent} />}
        {!rail && shows("projects") && <ProjectsNav rail={false} />}
      </ContextMenu>
      {!rail && (
        <Suspense fallback={null}>
          <CornerCards />
        </Suspense>
      )}
      {!window.apxDesktop && (
        <Suspense fallback={null}>
          <DesktopInstallNotice rail={rail} />
        </Suspense>
      )}
      <div className="sidebar__foot">
        <DiskMark rail={rail} />
        <HelpMenu rail={rail} />
        <AccountRow rail={rail} />
      </div>
    </aside>
  );
}
