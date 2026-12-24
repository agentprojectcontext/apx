import { ContextMenu, IconButton, Icons, Kbd, ResizeHandle } from "@apx/ui";
import { Suspense, useEffect } from "react";
import { loadChannels } from "../data/channels.ts";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { useT } from "../i18n/index.ts";
import { NewChatMenu } from "../inbox/NewChatMenu.tsx";
import { CornerCards, DesktopInstallNotice, QuickAccess } from "../lazy.ts";
import { AccountRow } from "./AccountRow.tsx";
import { DiskMark } from "./DiskMark.tsx";
import { macButtons, useDesktopClass } from "./desktop.ts";
import { HelpMenu } from "./HelpMenu.tsx";
import { LAYOUT } from "./layout.ts";
import { NavArrows, type OnFold } from "./NavArrows.tsx";
import { go } from "./nav.ts";
import { RecentChats, useRecentChats } from "./RecentChats.tsx";
import { SidebarMenu } from "./SidebarMenu.tsx";
import { useSidebarMenu, useSidebarShows } from "./sidebarParts.ts";

/**
 * Search and new chat, side by side · the menu · the last chats and the owner's
 * shortcuts · the account with the APX in use, and help. `rail` = a column of icons (LAYOUT.sidebarRailW). Its edge
 * folds and unfolds it (click or drag) and sets its width, as `onFold` does; without `onFold` (a phone) it stays a rail.
 */
export function Sidebar({ rail, width, onFold }: { rail: boolean; width: number; onFold: OnFold }) {
  const t = useT();
  useEffect(() => {
    void loadChannels();
  }, []);

  const desktop = useDesktopClass();
  // The width it opens to: the one the owner dragged it to.
  const open = usePrefs((s) => s.sidebarW) || undefined;
  const shows = useSidebarShows();
  const recent = useRecentChats();
  const sidebarMenu = useSidebarMenu();
  return (
    <aside className={`sidebar${rail ? " is-rail" : ""}${desktop}`} aria-label={t("nav.label")}>
      {/* On a Mac the window's own buttons sit here. */}
      <div className="sidebar__window">{!rail && macButtons(desktop) && <NavArrows rail={rail} onFold={onFold} />}</div>
      {onFold && (
        <ResizeHandle
          className="sidebar__resize"
          width={rail ? (open ?? LAYOUT.sidebarW) : width}
          min={LAYOUT.sidebarMinW}
          max={LAYOUT.sidebarMaxW}
          onResize={(w) => setPrefs({ sidebarW: w })}
          collapsed={rail}
          collapsedWidth={LAYOUT.sidebarRailW}
          onCollapsedChange={onFold}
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
          <button
            type="button"
            className="sidebar__search"
            aria-label={t("nav.search")}
            onClick={() => go.palette(true)}
          >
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
        <SidebarMenu rail={rail} />
        {!rail && shows("chats") && <RecentChats chats={recent} />}
        <Suspense fallback={null}>
          <QuickAccess rail={rail} />
        </Suspense>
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
