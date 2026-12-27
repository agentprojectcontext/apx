import "../styles/browser-panel.css";
import { EmptyState, IconButton, Icons } from "@apx/ui";
import { useEffect, useState } from "react";
import { hostPath } from "../common/format.ts";
import { browserClose, loadTabs } from "../data/actions.ts";
import { useSlice } from "../data/createStore.ts";
import { useT } from "../i18n/index.ts";
import { nav } from "../shell/nav.ts";
import { BrowserEdit, leaveEditing } from "./BrowserEdit.tsx";
import { liveTab } from "./BrowserLive.tsx";
import { BrowserToolbar, TabControlBar } from "./BrowserToolbar.tsx";
import { BrowserViewport } from "./BrowserViewport.tsx";
import { browserEdit } from "./browserEdit.ts";
import { IS_BROWSER_WINDOW, popOutBrowser } from "./browserWindow.ts";
import { PanelTabs } from "./PanelTabs.tsx";
import { PanelHeader } from "./SidePanel.tsx";
import { useActiveTab } from "./useActiveTab.ts";

/**
 * Browser panel: its tabs in the bar, the toolbar of the one in front, who drives it when that matters, then the page.
 * The desktop app's browser window shows the same panel on its own.
 */
export function BrowserPanel() {
  const t = useT();
  const { tabs, active, native } = useActiveTab();
  // A tab of the server's browser streaming here takes the owner's hand too.
  const streaming = useSlice(liveTab, (s) => s.tab) === active?.tab && !native;
  const interactive = native || streaming;
  const [adding, setAdding] = useState(false);
  const editing = useSlice(browserEdit, (s) => s.target);
  // Edit mode belongs to one tab the owner holds: another tab, or an agent taking it back, ends it.
  const editable = active && active.control.kind !== "agent" && active.control.kind !== "handoff";
  const inEdit = !adding && editable && editing === active.tab;

  useEffect(() => {
    void loadTabs();
  }, []);
  useEffect(() => {
    if (editing && !editing.startsWith("widget:") && !inEdit) void leaveEditing(editing);
  }, [editing, inEdit]);

  return (
    <>
      <PanelHeader
        kind="browser"
        closable={!IS_BROWSER_WINDOW}
        widen={!IS_BROWSER_WINDOW}
        actions={
          IS_BROWSER_WINDOW && (
            <IconButton
              size="sm"
              label={t("browser.backToPanel")}
              icon={<Icons.PanelRight size={15} />}
              onClick={() => popOutBrowser(false)}
            />
          )
        }
      >
        <PanelTabs
          label={t("panel.browser")}
          tabs={tabs.map((x) => ({ id: x.tab, label: x.title || hostPath(x.url), dot: x.control.kind }))}
          value={adding ? undefined : active?.tab}
          onSelect={(id) => {
            setAdding(false);
            nav.set({ browserTab: id });
          }}
          onClose={(id) => void browserClose(id)}
          onNew={() => setAdding(true)}
          newLabel={t("browser.newTab")}
        />
      </PanelHeader>
      {active || adding ? (
        <div className="browser">
          <BrowserToolbar
            tab={adding ? undefined : active}
            onOpened={() => setAdding(false)}
            native={native}
            interactive={interactive}
          />
          {!adding && active && (
            <TabControlBar key={active.tab} tab={active} native={native} interactive={interactive} />
          )}
          {adding || !active ? (
            <EmptyState icon={<Icons.Globe />} title={t("browser.newTab")}>
              {t("browser.newTabHint")}
            </EmptyState>
          ) : inEdit ? (
            <BrowserEdit tab={active} />
          ) : (
            <BrowserViewport info={active} native={native} />
          )}
        </div>
      ) : (
        <div className="sidepanel__body">
          <EmptyState icon={<Icons.Globe />} title={t("browser.noTabs")}>
            {t("browser.noTabsBody")}
          </EmptyState>
        </div>
      )}
    </>
  );
}
