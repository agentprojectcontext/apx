import { IconButton, Icons, ResizeHandle, Tooltip } from "@apx/ui";
import { type ReactNode, Suspense, useEffect, useRef } from "react";
import { setPrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import {
  AgentsPanel,
  BrowserPanel,
  ChangesPanel,
  ChatFiles,
  ComputerPanel,
  DocumentPanel,
  ProcessesPanel,
  TerminalPanel,
  UsagePanel,
  WidgetPanel,
} from "../lazy.ts";
import { LAYOUT } from "../shell/layout.ts";
import { go, nav, type PanelKind } from "../shell/nav.ts";
import { usePaneNav, usePaneSize } from "../shell/paneScope.ts";
import { useShellLayout } from "../shell/useShellLayout.ts";
import { coverNativeViews } from "./nativeCover.ts";
import { panelDef } from "./panels.tsx";
import { useWorkspace } from "./workspace.ts";

/** Right column next to the chat ("side panel"). The chat header's switcher picks its kind. */
export function SidePanel() {
  const t = useT();
  const panel = usePaneNav((s) => s.panel);
  const ws = useWorkspace();
  const threadId = usePaneNav((s) => s.threadId);
  const thread = useData((s) => (threadId ? s.threads[threadId] : undefined));
  const layout = useShellLayout();
  // Beside one of several windows: as wide as that window gives it.
  const own = usePaneSize();
  const full = usePaneNav((s) => s.panelWide) && !layout?.compact;
  // Another chat opened from the sidebar shows as a chat, not behind the tool that filled the window.
  const shownThread = useRef(threadId);
  useEffect(() => {
    if (shownThread.current === threadId) return;
    shownThread.current = threadId;
    if (nav.get().panelWide) nav.set({ panelWide: false });
  }, [threadId]);
  if (!panel) return null;
  return (
    <aside className={full ? "sidepanel is-full" : "sidepanel"} aria-label={t("panel.side")}>
      {layout && !layout.compact && !full && (
        <ResizeHandle
          edge="left"
          className="sidepanel__resize"
          width={own?.w ?? layout.panelW}
          min={Math.min(LAYOUT.panelMinW, own?.max ?? LAYOUT.panelMinW)}
          max={own?.max ?? layout.panelMaxW}
          onResize={(w) => setPrefs({ panelW: w })}
          onReset={() => setPrefs({ panelW: 0 })}
          onDragChange={coverNativeViews}
          label={t("panel.resize")}
        />
      )}
      {panel === "computer" ? (
        <Suspense fallback={null}>
          <ComputerPanel key={threadId} />
        </Suspense>
      ) : panel === "browser" ? (
        <Suspense fallback={null}>
          <BrowserPanel />
        </Suspense>
      ) : panel === "processes" ? (
        <Suspense fallback={null}>
          <ProcessesPanel key={threadId} />
        </Suspense>
      ) : panel === "agents" ? (
        <Suspense fallback={null}>
          <AgentsPanel key={threadId} />
        </Suspense>
      ) : panel === "changes" && thread ? (
        <Suspense fallback={null}>
          <ChangesPanel key={thread.id} thread={thread} ws={ws} />
        </Suspense>
      ) : panel === "widget" ? (
        <Suspense fallback={null}>
          <WidgetPanel />
        </Suspense>
      ) : panel === "document" ? (
        <Suspense fallback={null}>
          <DocumentPanel />
        </Suspense>
      ) : panel === "terminal" && thread ? (
        <Suspense fallback={null}>
          <TerminalPanel key={thread.id} thread={thread} />
        </Suspense>
      ) : panel === "files" && thread ? (
        <Suspense fallback={null}>
          {/* The folder the chat's agent works in (with no project, APX's work folder) and its temp folder. */}
          <ChatFiles
            key={thread.id}
            thread={thread.id}
            root={ws?.folder}
            label={ws ? undefined : t("files.workFolder")}
          />
        </Suspense>
      ) : (
        <>
          <PanelHeader kind={panel} />
          {panel === "usage" && (
            <Suspense fallback={null}>
              <UsagePanel />
            </Suspense>
          )}
        </>
      )}
    </aside>
  );
}

/**
 * The one bar of every tool: its icon, its tabs (a tool without them says its name), its own actions, fill the window
 * and close (neither in a window of its own).
 */
export function PanelHeader({
  kind,
  children,
  actions,
  closable = true,
  widen = true,
}: {
  kind: PanelKind;
  children?: ReactNode;
  actions?: ReactNode;
  closable?: boolean;
  widen?: boolean;
}) {
  const t = useT();
  const full = usePaneNav((s) => s.panelWide);
  // On a phone the tool already takes the whole screen.
  const compact = useShellLayout()?.compact;
  const { icon, label } = panelDef(kind);
  return (
    <header className="sidepanel__head">
      {children ? (
        <Tooltip content={t(label)} side="bottom">
          <span className="sidepanel__kind" role="img" aria-label={t(label)}>
            {icon(15)}
          </span>
        </Tooltip>
      ) : (
        <span className="sidepanel__title">
          {icon(15)}
          <span className="sidepanel__name">{t(label)}</span>
        </span>
      )}
      <div className="sidepanel__headmain">{children}</div>
      <div className="sidepanel__acts">
        {actions}
        {widen && !compact && (
          <IconButton
            size="sm"
            label={full ? t("panel.narrow") : t("panel.widen")}
            icon={full ? <Icons.Minimize2 size={14} /> : <Icons.Maximize2 size={14} />}
            onClick={() => go.togglePanelWide()}
          />
        )}
        {closable && (
          <IconButton size="sm" label={t("panel.close")} icon={<Icons.X size={15} />} onClick={() => go.panel(null)} />
        )}
      </div>
    </header>
  );
}
