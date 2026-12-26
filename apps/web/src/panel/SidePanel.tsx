import { IconButton, Icons, ResizeHandle } from "@apx/ui";
import { type ReactNode, Suspense } from "react";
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
  if (!panel) return null;
  return (
    <aside className="sidepanel" aria-label={t("panel.side")}>
      {layout && !layout.compact && (
        <ResizeHandle
          edge="left"
          className="sidepanel__resize"
          width={own?.w ?? layout.panelW}
          min={Math.min(LAYOUT.panelMinW, own?.max ?? LAYOUT.panelMinW)}
          max={own?.max ?? layout.panelMaxW}
          // A dragged width replaces the wide toggle: one width at a time.
          onResize={(w) => {
            if (nav.get().panelWide) nav.set({ panelWide: false });
            setPrefs({ panelW: w });
          }}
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
      ) : (
        <>
          <PanelHeader kind={panel} />
          {panel === "widget" && (
            <Suspense fallback={null}>
              <WidgetPanel />
            </Suspense>
          )}
          {panel === "document" && (
            <Suspense fallback={null}>
              <DocumentPanel />
            </Suspense>
          )}
          {panel === "usage" && (
            <Suspense fallback={null}>
              <UsagePanel />
            </Suspense>
          )}
          {thread && panel === "terminal" && (
            <Suspense fallback={null}>
              <TerminalPanel key={thread.id} thread={thread} />
            </Suspense>
          )}
          {thread && panel === "files" && (
            <Suspense fallback={null}>
              {/* The folder the chat's agent works in (with no project, APX's work folder) and its temp folder. */}
              <ChatFiles
                key={thread.id}
                thread={thread.id}
                root={ws?.folder}
                label={ws ? undefined : t("files.workFolder")}
              />
            </Suspense>
          )}
        </>
      )}
    </aside>
  );
}

/** The tool's icon and name, as the header shows it. */
export function PanelTitle({ kind, children }: { kind: PanelKind; children?: ReactNode }) {
  const t = useT();
  return (
    <span className="sidepanel__title">
      {panelDef(kind).icon(14)}
      <span className="sidepanel__name">{children ?? t(panelDef(kind).label)}</span>
    </span>
  );
}

/**
 * 56px header of every tool: its icon and name (or custom content), its own actions, widen and close (close not in a
 * window of its own). The tool's tab strip goes under it.
 */
export function PanelHeader({
  kind,
  children,
  actions,
  closable = true,
  widen = true,
}: {
  kind?: PanelKind;
  children?: ReactNode;
  actions?: ReactNode;
  closable?: boolean;
  widen?: boolean;
}) {
  const t = useT();
  const wide = usePaneNav((s) => s.panelWide);
  return (
    <header className="sidepanel__head">
      <div className="sidepanel__headmain">{children ?? (kind && <PanelTitle kind={kind} />)}</div>
      {actions}
      {widen && (
        <IconButton
          label={wide ? t("panel.narrow") : t("panel.widen")}
          icon={wide ? <Icons.Minimize2 size={14} /> : <Icons.Maximize2 size={14} />}
          onClick={() => go.togglePanelWide()}
        />
      )}
      {closable && <IconButton label={t("panel.close")} icon={<Icons.X size={16} />} onClick={() => go.panel(null)} />}
    </header>
  );
}
