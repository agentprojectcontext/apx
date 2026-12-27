import { ContextMenu, HatIcon, Icons, NavItem } from "@apx/ui";
import { type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { markAllRead } from "../data/actions.ts";
import { inInbox, isListed, isWorking } from "../data/identity.ts";
import { usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { useTaskHomes } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { ofTask, unreadListed } from "../inbox/groupThreads.ts";
import { clearFilter, soleFilter, useInboxFilter } from "../inbox/inboxFilter.ts";
import { AppsDock, ChannelsNav, ExternalSessionsNav, ProjectsNav } from "../lazy.ts";
import { foldWhenIdle, inUse } from "./foldWhenIdle.ts";
import { go, useNav } from "./nav.ts";
import { SidebarReorder } from "./SidebarReorder.tsx";
import {
  type MenuId,
  MORE,
  menuRows,
  moveSidebarPart,
  type SectionId,
  useSidebarMenu,
  useSidebarShows,
  type ViewId,
} from "./sidebarParts.ts";

/** The row a screen belongs to, where it is not called the same. */
const ROW_OF: Partial<Record<string, MenuId>> = {
  project: "projects",
  engine: "sessions",
  channel: "channels",
  app: "apps",
};

/**
 * The sidebar's menu: each row a screen, or a section whose items open beside it, in the owner's order; the less used
 * ones unfold under "More", which folds by itself once nobody uses the sidebar.
 */
export function SidebarMenu({ rail }: { rail: boolean }) {
  const t = useT();
  const sidebarMenu = useSidebarMenu();
  const view = useNav((s) => s.view);
  const threads = useData((s) => s.threads);
  const computers = useData((s) => s.computers.shown);
  const screensInUse = useData((s) => s.computers.inUse);
  const shows = useSidebarShows();
  const routines = usePrefs((s) => s.inboxRoutines);
  const taskHomes = useTaskHomes();
  // The same chats the Inbox's own button reads.
  const unreadIds = useMemo(() => unreadListed(threads, { routines, taskHomes }), [threads, routines, taskHomes]);
  const { unread, fresh } = useMemo(() => {
    let unread = 0;
    // Rows with something new or going on, as each says with its own count or dot.
    const fresh = new Set<MenuId>();
    for (const t of Object.values(threads)) {
      if (inInbox(t, routines) && !ofTask(t, threads, taskHomes)) unread += t.unread;
      if (isWorking(t.state) && isListed(t)) fresh.add("projects");
      if (t.channel && t.unread > 0) fresh.add("channels");
    }
    if (unread > 0) fresh.add("inbox").add("projects");
    return { unread, fresh };
  }, [threads, routines, taskHomes]);

  // An account picked under Channels narrows the Inbox to its chats: Channels is where the owner is, and Inbox leads
  // back to every chat.
  const accountView = useInboxFilter((f) => soleFilter(f)?.kind === "accounts");
  const navOrder = usePrefs((s) => s.navOrder);
  const sectionOrder = usePrefs((s) => s.sectionOrder);
  const [more, setMore] = useState(false);
  const self = useRef<HTMLElement>(null);
  useEffect(() => {
    if (more)
      return foldWhenIdle(
        () => inUse(self.current?.closest(".sidebar")),
        () => setMore(false),
      );
  }, [more]);
  const parts: Record<ViewId | SectionId, ReactNode> = {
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
          active={view === "inbox" && !accountView}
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
        icon={<Icons.RefreshCw />}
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
    projects: <ProjectsNav rail={rail} />,
    agents: (
      <NavItem
        collapsed={rail}
        icon={<Icons.Bot />}
        label={t("nav.agents")}
        active={view === "agents"}
        onClick={() => go.view("agents")}
      />
    ),
    hats: (
      <NavItem
        collapsed={rail}
        icon={<HatIcon />}
        label={t("nav.hats")}
        active={view === "hats"}
        onClick={() => go.hats()}
      />
    ),
    sessions: <ExternalSessionsNav rail={rail} />,
    channels: <ChannelsNav rail={rail} />,
    apps: <AppsDock rail={rail} />,
  };
  const inMenu = (id: MenuId) => shows(id) && parts[id] != null;
  const rows = menuRows(navOrder, sectionOrder, inMenu);
  const under = rows.slice(rows.indexOf(MORE) + 1).filter((id) => id !== MORE && inMenu(id)) as MenuId[];
  const here = accountView ? "channels" : (ROW_OF[view] ?? view);
  // The row of the screen in sight stays, wherever it is.
  const folded = (id: MenuId) => !more && id !== here && under.includes(id);
  const news = !more && under.some((id) => folded(id) && (fresh.has(id) || (id === "computers" && screensInUse > 0)));

  return (
    <nav ref={self} className="sidebar__nav" aria-label={t("nav.showViews")}>
      {rows.map((id) => {
        const order = { id, order: rows, onMove: (row: string, at: number) => moveSidebarPart(rows, row, at) };
        if (id === MORE)
          return (
            <SidebarReorder key={id} {...order} disabled into={!more} className={under.length ? "" : "is-empty"}>
              <NavItem
                collapsed={rail}
                icon={more ? <Icons.ChevronUp /> : <Icons.Ellipsis />}
                label={t(more ? "nav.less" : "nav.more")}
                count={rail && news ? 1 : 0}
                trailing={news && <span className="sidebar__unread" role="img" aria-label={t("inbox.unread")} />}
                expanded={more}
                onClick={() => setMore(!more)}
              />
            </SidebarReorder>
          );
        return (
          inMenu(id) && (
            <SidebarReorder key={id} {...order} folded={folded(id)}>
              <Suspense fallback={null}>{parts[id]}</Suspense>
            </SidebarReorder>
          )
        );
      })}
    </nav>
  );
}
