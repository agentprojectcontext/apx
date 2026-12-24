import { Button, ContextMenu, IconButton, Icons, Kbd, ResizeHandle } from "@apx/ui";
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
import { FoldButton, type OnFold, SearchIcon } from "./NavArrows.tsx";
import { go } from "./nav.ts";
import { RecentChats, useRecentChats } from "./RecentChats.tsx";
import { SidebarMenu } from "./SidebarMenu.tsx";
import { useSidebarMenu, useSidebarShows } from "./sidebarParts.ts";

/**
 * Search and the fold button, in line with the top bar · new chat · the menu · the last chats and the owner's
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
      {/* The Mac's own buttons come first here; folded, they take the whole strip and search moves to the top bar. */}
      <div className="sidebar__top">
        {!rail ? (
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
        ) : (
          !macButtons(desktop) && <SearchIcon className="sidebar__railbtn" side="right" />
        )}
        {!rail && onFold && <FoldButton rail={false} onFold={onFold} />}
      </div>
      <div className="sidebar__new">
        <NewChatMenu
          projectId={undefined}
          trigger={
            rail ? (
              <IconButton
                className="sidebar__newchat"
                variant="primary"
                label={t("nav.newChat")}
                tooltipSide="right"
                icon={<Icons.SquarePen />}
              />
            ) : (
              // A picker's button takes no name from its words.
              <Button
                aria-label={t("nav.newChat")}
                className="sidebar__newchat"
                fullWidth
                leadingIcon={<Icons.SquarePen size={16} />}
              >
                {t("nav.newChat")}
              </Button>
            )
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
