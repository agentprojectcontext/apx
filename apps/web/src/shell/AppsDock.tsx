import type { SurfaceSummary } from "@apx/protocol";
import { Button, ContextMenu, IconButton, Icons, NavItem, Popover, SearchField, Tooltip } from "@apx/ui";
import { type ReactNode, useMemo, useState } from "react";
import { setSurfaceFlags } from "../data/actions.ts";
import { projectName } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { ArtifactMemoryDialog } from "../surfaces/ArtifactMemory.tsx";
import { ArtifactPropertiesDialog } from "../surfaces/ArtifactProperties.tsx";
import { useAppIcons } from "../surfaces/appIcons.ts";
import { artifactMenu } from "../surfaces/artifactMenu.tsx";
import { openInstall } from "../surfaces/installRequest.ts";
import { dropLive, useRunningApps } from "../surfaces/livePool.ts";
import { createArtifact } from "../surfaces/widgetChatActions.ts";
import { go, useNav } from "./nav.ts";
import { QuickMark } from "./quickItem.tsx";
import { SidebarSection } from "./SidebarSection.tsx";
import "../styles/artifacts.css";
import { KindTile, kindLabel, kindOf } from "../surfaces/artifactKind.tsx";

/** Folds accents and case, so "estadisticas" finds "Estadísticas". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Apps in the sidebar, like a dock: every app (an artifact listed in Apps), a dot on each one still running, then under
 * a line the artifacts opened but not pinned, each with its pin, until closed. Below them, opening any artifact in the system and
 * installing one from a file.
 */
export function AppsDock({ rail }: { rail: boolean }) {
  const t = useT();
  useAppIcons();
  const surfaces = useData((s) => s.surfaces);
  const view = useNav((s) => s.view);
  const appId = useNav((s) => s.appId);
  const runningIds = useRunningApps();
  const running = useMemo(() => new Set(runningIds), [runningIds]);
  const [memoryOf, setMemoryOf] = useState<string>();
  const [propsOf, setPropsOf] = useState<string>();
  // Newest first: one just installed or changed shows on top.
  const pinned = useMemo(
    () =>
      Object.values(surfaces)
        .filter((s) => s.in_apps)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    [surfaces],
  );
  // Opened and not in Apps: shown while they run, and the one on screen even when the pool could not keep it.
  const loose = useMemo(() => {
    const ids = [...runningIds];
    if (view === "app" && appId && !ids.includes(appId)) ids.push(appId);
    return ids.flatMap((id) => {
      const s = surfaces[id];
      return s && !s.in_apps && !s.page ? [s] : [];
    });
  }, [runningIds, surfaces, view, appId]);

  const item = (a: SurfaceSummary) => (
    <AppRow key={a.id} id={a.id}>
      <ContextMenu
        items={artifactMenu(a, t, {
          onMemory: () => setMemoryOf(a.id),
          onProperties: () => setPropsOf(a.id),
          running: running.has(a.id),
        })}
      >
        <NavItem
          icon={
            <span className="appsdock__icon">
              <KindTile kind={kindOf(a)} />
            </span>
          }
          label={a.title}
          trailing={
            <>
              <QuickMark kind="app" id={a.id} />
              {running.has(a.id) && (
                <Tooltip content={t("artifact.running")}>
                  <span className="navitem__running" />
                </Tooltip>
              )}
            </>
          }
          active={view === "app" && appId === a.id}
          onClick={() => go.app(a.id)}
        />
      </ContextMenu>
    </AppRow>
  );

  const memory = memoryOf ? surfaces[memoryOf] : undefined;
  const props = propsOf ? surfaces[propsOf] : undefined;
  return (
    <>
      <SidebarSection
        rail={rail}
        title={t("nav.apps")}
        icon={<Icons.LayoutGrid size={16} />}
        count={pinned.length + loose.length}
        running={running.size > 0}
        note={running.size > 0 ? t("nav.appsRunning", { n: running.size }) : undefined}
        active={view === "app"}
        empty={t("nav.empty.apps")}
        foot={
          <>
            <AppLauncher running={running} />
            <Button
              variant="ghost"
              size="sm"
              fullWidth
              leadingIcon={<Icons.Upload size={14} />}
              onClick={() => openInstall()}
            >
              {t("artifact.install")}
            </Button>
          </>
        }
      >
        {pinned.map(item)}
        {loose.length > 0 && pinned.length > 0 && <hr className="appsdock__sep" />}
        {loose.map((a) => (
          <div key={a.id} className="appsdock__loose">
            {item(a)}
            <span className="appsdock__looseactions">
              <IconButton
                size="sm"
                label={t("widget.installApp")}
                icon={<Icons.Pin size={14} />}
                onClick={() => void setSurfaceFlags(a.id, { in_apps: true })}
              />
              <IconButton
                size="sm"
                className="appsdock__close"
                label={t("artifact.closeApp")}
                icon={<Icons.X size={14} />}
                onClick={() => {
                  dropLive(a.id);
                  if (view === "app" && appId === a.id) go.inbox();
                }}
              />
            </span>
          </div>
        ))}
      </SidebarSection>
      {memory && <ArtifactMemoryDialog surface={memory} onClose={() => setMemoryOf(undefined)} />}
      {props && <ArtifactPropertiesDialog surface={props} onClose={() => setPropsOf(undefined)} />}
    </>
  );
}

/** An app's row, which can be dragged to quick access (QuickAccess.tsx); Apps keep their own order. */
function AppRow({ id, children }: { id: string; children: ReactNode }) {
  const [dragging, setDragging] = useState(false);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only the drag; the row's button and menu do the same.
    <div
      className={`appsdock__drag${dragging ? " is-dragging" : ""}`}
      data-app-id={id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-apx-app", id);
        e.dataTransfer.effectAllowed = "move";
        setDragging(true);
      }}
      onDragEnd={() => setDragging(false)}
    >
      {children}
    </div>
  );
}

/** Every artifact in the system, searchable: one click opens it (running, not pinned). */
function AppLauncher({ running }: { running: ReadonlySet<string> }) {
  const t = useT();
  const surfaces = useData((s) => s.surfaces);
  const projects = useData((s) => s.projects);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const all = useMemo(
    () =>
      Object.values(surfaces)
        .filter((s) => !q || fold(`${s.title} ${s.name}`).includes(fold(q)))
        .sort((a, b) => a.title.localeCompare(b.title)),
    [surfaces, q],
  );
  const launch = (s: SurfaceSummary) => {
    setOpen(false);
    setQ("");
    go.app(s.id);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="start"
      width={320}
      label={t("artifact.launcher")}
      trigger={
        <Button variant="ghost" size="sm" fullWidth leadingIcon={<Icons.Search size={14} />}>
          {t("artifact.launcher")}
        </Button>
      }
    >
      <div className="appsdock__launcher">
        <button
          type="button"
          className="appsdock__row appsdock__create"
          onClick={() => {
            setOpen(false);
            createArtifact();
          }}
        >
          <Icons.Sparkles size={14} />
          <span className="appsdock__name">
            {t("artifact.create")}
            <small>{t("artifact.createHint")}</small>
          </span>
        </button>
        <SearchField
          size="sm"
          autoFocus
          value={q}
          placeholder={t("artifact.launcherSearch")}
          onChange={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && all[0]) launch(all[0]);
          }}
        />
        <div className="appsdock__list" role="listbox" aria-label={t("artifact.launcher")}>
          {all.length === 0 && <div className="appsdock__empty">{t("artifact.launcherEmpty")}</div>}
          {all.map((s) => (
            <button
              key={s.id}
              type="button"
              role="option"
              aria-selected={false}
              className="appsdock__row"
              data-pinned={s.in_apps || undefined}
              onClick={() => launch(s)}
            >
              <KindTile kind={kindOf(s)} size={18} />
              <span className="appsdock__name">
                {s.title}
                <small>
                  {projectName(projects, s.project_id)} · {kindLabel(kindOf(s), t)}
                  {/* An app is one wherever it is; a widget or page says when it is kept in Apps. */}
                  {s.in_apps && !s.app ? ` · ${t("artifact.pinned")}` : ""}
                </small>
              </span>
              {running.has(s.id) && (
                <Tooltip content={t("artifact.running")}>
                  <span className="navitem__running" />
                </Tooltip>
              )}
            </button>
          ))}
        </div>
      </div>
    </Popover>
  );
}
