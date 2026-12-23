import { IconButton, Icons, type MenuEntry, ProjectTile, Tooltip } from "@apx/ui";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { markAllRead } from "../data/actions.ts";
import {
  inInbox,
  inProject,
  isListed,
  isWorking,
  nestProjects,
  type ProjectEntry,
  projectEntries,
  projectInitial,
  projectTone,
} from "../data/identity.ts";
import { rememberSidebar, setPrefs, usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { useTaskHomes } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { ofTask } from "../inbox/groupThreads.ts";
import { NewProjectDialog, ProjectSettings, UnregisterProjectDialog } from "../lazy.ts";
import { go, useNav } from "./nav.ts";
import { projectNavMenu } from "./ProjectNavActions.tsx";
import { SidebarList } from "./SidebarList.tsx";
import { SidebarNavRow } from "./SidebarNavRow.tsx";
import { SidebarSection } from "./SidebarSection.tsx";

/** Projects listed before "Show more". */
const ROWS = 5;

/**
 * The projects under the menu, a few of them until the owner asks for the rest; in the rail, one row with all of them
 * beside it.
 * The base space remains first, followed by the owner’s last opened or manually ordered projects.
 */
export function ProjectsNav({ rail }: { rail: boolean }) {
  const t = useT();
  const folded = usePrefs((s) => s.projectsFolded);
  const saved = usePrefs((s) => s.projectOrder);
  const view = useNav((s) => s.view);
  const projectId = useNav((s) => s.projectId);
  const projects = useData((s) => s.projects);
  const threads = useData((s) => s.threads);
  const agents = useData((s) => s.agents);
  const [all, setAll] = useState(false);
  // true: a new project; a project's id: a new subproject of it.
  const [adding, setAdding] = useState<boolean | string>(false);
  const [settings, setSettings] = useState<ProjectEntry>();
  const [removing, setRemoving] = useState<ProjectEntry>();
  const routines = usePrefs((s) => s.inboxRoutines);
  const taskHomes = useTaskHomes();
  const entries = useMemo(() => projectEntries(projects), [projects]);
  const { shown, rest, running, unread, ordered } = useMemo(() => {
    const entries = projectEntries(projects);
    const live = Object.values(threads).filter(isListed);
    const lastActive = new Map<string, string>();
    const running = new Set<string>();
    for (const p of entries)
      for (const th of live) {
        if (!inProject(th, p.id)) continue;
        if (isWorking(th.state)) running.add(p.id);
        if ((lastActive.get(p.id) ?? "") < th.updated_at) lastActive.set(p.id, th.updated_at);
      }
    // What the Inbox would count as unread, a routine's news included when it lists them.
    const unread = new Map<string, string[]>();
    for (const th of Object.values(threads)) {
      if (th.unread === 0 || !inInbox(th, routines) || ofTask(th, threads, taskHomes)) continue;
      const pid = entries.find((p) => inProject(th, p.id))?.id ?? "";
      unread.set(pid, [...(unread.get(pid) ?? []), th.id]);
    }
    const rank = new Map(saved.map((id, index) => [id, index]));
    // Each subproject right under its project.
    const ordered = nestProjects(
      [...entries].sort(
        (a, b) =>
          Number(b.isDefault) - Number(a.isDefault) ||
          (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) ||
          (lastActive.get(b.id) ?? "").localeCompare(lastActive.get(a.id) ?? ""),
      ),
    );
    // Folding a single leftover would save nothing.
    const cut = ordered.length > ROWS + 1 ? ROWS : ordered.length;
    return {
      shown: ordered.slice(0, cut),
      rest: ordered.slice(cut),
      ordered: ordered.map((p) => p.id),
      running,
      unread,
    };
  }, [projects, threads, saved, routines, taskHomes]);
  // In the flyout, beside each name: how many subprojects a project has, and a subproject with agents of its own.
  const asides = useMemo(() => {
    const subs = new Map<string, number>();
    for (const p of projectEntries(projects)) if (p.parent) subs.set(p.parent, (subs.get(p.parent) ?? 0) + 1);
    const own = new Set(Object.values(agents).flatMap((a) => (a.project_id ? [a.project_id] : [])));
    return { subs, own };
  }, [projects, agents]);
  const aside = (p: ProjectEntry) =>
    p.parent
      ? asides.own.has(p.id)
        ? t("nav.ownAgents")
        : undefined
      : asides.subs.get(p.id)
        ? t("nav.subCount", { n: asides.subs.get(p.id) ?? 0 })
        : undefined;
  // Read when a project opens, not when the list reorders after it. The page coming back on a project (a reload)
  // is not opening it.
  const inView = useRef<string[]>([]);
  inView.current = shown.map((p) => p.id);
  const open = view === "project" ? projectId : undefined;
  const lastOpen = useRef(open);
  useEffect(() => {
    if (open === lastOpen.current) return;
    lastOpen.current = open;
    if (open) rememberSidebar("projectOrder", open, inView.current);
  }, [open]);

  const item = (p: ProjectEntry) => (
    <SidebarNavRow
      id={p.id}
      kind="project"
      order={ordered}
      locked={p.isDefault || Boolean(p.parent)}
      depth={p.parent ? 1 : 0}
      onMove={(id, index) => {
        if (id === ordered[0]) return;
        const ids = ordered.filter((current) => current !== id);
        ids.splice(Math.max(1, index), 0, id);
        setPrefs({ projectOrder: ids });
      }}
      items={projectNavMenu(
        p,
        t,
        () => setSettings(p),
        () => setRemoving(p),
        unread.get(p.id),
        () => setAdding(p.id),
        moveTargets(entries, p),
      )}
      key={p.id}
      rail={false}
      icon={
        p.parent ? (
          <Icons.Folder size={14} className="sidebar__subicon" />
        ) : (
          <ProjectTile tone={projectTone(p.id)} initial={projectInitial(p.name)} />
        )
      }
      label={p.name}
      trailing={
        <>
          {rail && aside(p) && <span className="sidebar__aside">{aside(p)}</span>}
          {p.isDefault && <Icons.Lock size={12} aria-label={t("nav.baseProject")} />}
          {running.has(p.id) ? (
            <Tooltip content={t("common.running")}>
              <span className="sidebar__running" />
            </Tooltip>
          ) : (
            unread.has(p.id) && (
              <Tooltip content={t("inbox.unread")}>
                <span className="sidebar__unread" />
              </Tooltip>
            )
          )}
        </>
      }
      active={view === "project" && projectId === p.id}
      onPick={() => go.project(p.id)}
    />
  );

  const add = (
    <IconButton
      size="sm"
      className="sidebar__add"
      label={t("nav.newProject")}
      icon={<Icons.Plus size={14} />}
      onClick={() => setAdding(true)}
    />
  );

  const unreadIds = [...unread.entries()].flatMap(([pid, ids]) => (pid ? ids : []));
  const unreadTotal = [...unread.values()].reduce((n, ids) => n + ids.length, 0);
  const menu: MenuEntry[] = [
    {
      label: t("inbox.markAllRead"),
      icon: <Icons.CheckCheck />,
      disabled: unreadIds.length === 0,
      onSelect: () => markAllRead(unreadIds),
    },
  ];
  // The open project stays in sight even past the first rows.
  const hiddenOpen = open ? rest.find((p) => p.id === open) : undefined;
  return (
    <>
      {rail ? (
        <SidebarSection
          rail
          title={t("nav.projects")}
          action={add}
          icon={<Icons.Folder size={16} />}
          count={shown.length + rest.length}
          unread={unreadTotal}
          running={running.size > 0}
          active={view === "project"}
          menu={menu}
        >
          {[...shown, ...rest].map(item)}
        </SidebarSection>
      ) : (
        <SidebarList
          title={t("nav.projects")}
          action={add}
          menu={menu}
          folded={folded}
          onToggle={() => setPrefs({ projectsFolded: !folded })}
          more={rest.length > 0 ? { open: all, onToggle: () => setAll(!all) } : undefined}
        >
          {shown.map(item)}
          {all ? rest.map(item) : hiddenOpen && item(hiddenOpen)}
        </SidebarList>
      )}
      <Suspense fallback={null}>
        {adding && (
          <NewProjectDialog parent={typeof adding === "string" ? adding : undefined} onClose={() => setAdding(false)} />
        )}
        {settings && (
          <ProjectSettings project={settings} open onOpenChange={(open) => !open && setSettings(undefined)} />
        )}
        {removing && <UnregisterProjectDialog project={removing} onClose={() => setRemoving(undefined)} />}
      </Suspense>
    </>
  );
}

/**
 * Where a project can go as a subproject: a project that is not a subproject itself, other than it and its parent.
 * None for the base project or a project with subprojects of its own (the core refuses both).
 */
function moveTargets(entries: readonly ProjectEntry[], project: ProjectEntry): ProjectEntry[] {
  if (project.isDefault || entries.some((e) => e.parent === project.id)) return [];
  return entries.filter((e) => e.id !== project.id && !e.parent && e.id !== project.parent);
}
