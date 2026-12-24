import "../styles/screens.css";
import { Badge, Button, EmptyState, IconButton, Icons, ProjectTile, Tabs, Tooltip } from "@apx/ui";
import { type ReactNode, useEffect, useState } from "react";
import { ProjectAgent } from "../agent/ProjectAgent.tsx";
import { loadProjectThreads } from "../data/actions.ts";
import {
  findProject,
  inProject,
  isListed,
  type ProjectEntry,
  projectInitial,
  projectTone,
  realProjectId,
} from "../data/identity.ts";
import { parseNewChat } from "../data/newChat.ts";
import { useData } from "../data/state.ts";
import { FilesScreen } from "../files/FilesScreen.tsx";
import { useT } from "../i18n/index.ts";
import { ofTask } from "../inbox/groupThreads.ts";
import { NewChatMenu } from "../inbox/NewChatMenu.tsx";
import { ResourcesView } from "../resources/ResourcesView.tsx";
import { RoutinesPane } from "../routines/RoutinesPane.tsx";
import { ChatWorkspace } from "../shell/ChatWorkspace.tsx";
import type { Layout } from "../shell/layout.ts";
import { go, nav, useNav } from "../shell/nav.ts";
import { PROJECT_TABS, type ProjectTab } from "../shell/projectTabs.ts";
import { ProjectTasks } from "../tasks/TasksList.tsx";
import { ProjectFiles } from "./files/ProjectFiles.tsx";
import { ProjectMemory } from "./ProjectMemory.tsx";
import { ProjectOverview } from "./ProjectOverview.tsx";
import { ProjectSettings } from "./ProjectSettings.tsx";
import { ProjectAgents } from "./ProjectTeam.tsx";
import { kindIcon, kindLabel } from "./projectKind.ts";
import { useProjectCounts } from "./useProjectCounts.ts";

const TAB_ICONS: Record<ProjectTab, ReactNode> = {
  overview: <Icons.LayoutGrid />,
  chats: <Icons.MessageCircle />,
  team: <Icons.Users />,
  tasks: <Icons.ListChecks />,
  routines: <Icons.RefreshCw />,
  shared: <Icons.Paperclip />,
  folder: <Icons.Folder />,
  memory: <Icons.Brain />,
  resources: <Icons.Layers />,
};

/** A project: header (tile, name, path, New chat) + underline tabs. SPEC §2.9. */
export function ProjectScreen({ layout }: { layout: Layout }) {
  const t = useT();
  const pid = useNav((s) => s.projectId);
  const tab = useNav((s) => s.projectTab);
  const projects = useData((s) => s.projects);
  const ready = useData((s) => s.ready);
  const project = findProject(projects, pid);
  useKeepThreadInProject(project?.id, tab);
  const realId = project && !project.isDefault ? realProjectId(project.id) : undefined;
  useEffect(() => {
    if (realId) void loadProjectThreads(realId);
  }, [realId]);

  // The project's one agent has its card instead of a tab: a link to the tab opens it over the overview.
  const one = useData((s) => s.projects.find((p) => p.id === project?.id)?.hats);
  useEffect(() => {
    if (!one || tab !== "team") return;
    go.projectTab("overview");
    go.agent(one);
  }, [one, tab]);

  if (!project) {
    return (
      <section className="project project--missing">
        <EmptyState
          size="lg"
          icon={<Icons.Folder />}
          title={ready ? t("project.notFound") : t("project.loading")}
          action={
            ready && (
              <Button size="sm" variant="secondary" onClick={() => go.inbox()}>
                {t("common.backToInbox")}
              </Button>
            )
          }
        >
          {ready ? t("project.removed") : null}
        </EmptyState>
      </section>
    );
  }
  return (
    <section className="project" aria-label={project.name}>
      <ProjectHeader project={project} tab={tab} />
      <div className="project__body">
        {/* Each tab takes the whole width: the overview keeps the project's subprojects and agents in its own column. */}
        <TabBody project={project} tab={tab} layout={layout} />
      </div>
      {/* In Chats, the open one already has its agent in the header. */}
      {one && tab !== "chats" && <ProjectAgent id={one} />}
    </section>
  );
}

function ProjectHeader({ project, tab }: { project: ProjectEntry; tab: ProjectTab }) {
  const t = useT();
  const projects = useData((s) => s.projects);
  const parent = project.parent ? findProject(projects, project.parent) : undefined;
  const counts = useProjectCounts(project.id);
  const one = useData((s) => s.projects.find((p) => p.id === project.id)?.hats);
  const [settings, setSettings] = useState(false);
  const KindIcon = kindIcon(project.kind);
  return (
    <header className="project__head">
      <div className="project__titlerow">
        <ProjectTile tone={projectTone(project.id)} initial={projectInitial(project.name)} size={36} />
        <div className="project__titles">
          <div className="project__name">
            {parent && (
              <>
                {/* ui: part of the heading's text, set as the title is; a Button would draw a control there. */}
                <button type="button" className="project__parent" onClick={() => go.project(parent.id)}>
                  {parent.name}
                </button>
                <span className="project__parentsep" aria-hidden="true">
                  /
                </span>
              </>
            )}
            <h1>{project.name}</h1>
            <Tooltip content={t("project.kind.change")}>
              <button type="button" className="project__kind" onClick={() => setSettings(true)}>
                <Badge>
                  <KindIcon size={12} />
                  {kindLabel(t, project.kind)}
                </Badge>
              </button>
            </Tooltip>
            {project.isDefault && (
              <Badge>
                <Icons.Lock size={12} />
                {t("project.baseBadge")}
              </Badge>
            )}
          </div>
          <div className="project__path">{project.path ?? t("project.basePath")}</div>
        </div>
        <NewChatMenu
          projectId={project.id}
          trigger={
            <Button className="project__newchat" leadingIcon={<Icons.SquarePen size={14} />} aria-label={t("chat.new")}>
              <span className="project__newchatlabel">{t("chat.new")}</span>
            </Button>
          }
        />
        <IconButton
          variant="secondary"
          size="lg"
          shape="circle"
          label={t("project.settings")}
          icon={<Icons.Settings size={16} />}
          onClick={() => setSettings(true)}
        />
      </div>
      {parent && (
        <p className="project__subnote">
          <Icons.Info size={14} />
          {t("project.subHint", { name: parent.name })}
        </p>
      )}
      <Tabs
        variant="chips"
        className="project__tabs"
        value={tab}
        onValueChange={(v) => go.projectTab(v as ProjectTab)}
        items={PROJECT_TABS.filter((x) => !(one && x.id === "team")).map((x) => ({
          value: x.id,
          label: t(x.label),
          icon: TAB_ICONS[x.id],
          count: counts[x.id],
        }))}
      />
      <ProjectSettings project={project} open={settings} onOpenChange={setSettings} />
    </header>
  );
}

function TabBody({ project, tab, layout }: { project: ProjectEntry; tab: ProjectTab; layout: Layout }) {
  switch (tab) {
    case "overview":
      return <ProjectOverview project={project} />;
    case "chats":
      return <ChatWorkspace layout={layout} />;
    case "team":
      return <ProjectAgents project={project} />;
    case "tasks":
      return <ProjectTasks projectId={project.id} />;
    case "routines":
      return <RoutinesPane projectId={project.id} />;
    case "shared":
      return <FilesScreen key={project.id} within={project} />;
    case "folder":
      return <ProjectFiles key={project.id} project={project} />;
    case "memory":
      return <ProjectMemory project={project} />;
    case "resources":
      // Keyed: what was being added in one project never opens in the next.
      return <ResourcesView key={project.id} project={project} />;
  }
}

/** Entering Chats: if the open chat belongs elsewhere, show this project's latest one (or none). */
function useKeepThreadInProject(pid: string | undefined, tab: ProjectTab) {
  const threads = useData((s) => s.threads);
  const threadId = useNav((s) => s.threadId);
  useEffect(() => {
    if (!pid || tab !== "chats") return;
    const current = threadId ? threads[threadId] : undefined;
    if (current && (inProject(current, pid) || current.parent_id)) return;
    // A new chat is not a thread yet: it stays while it is this project's.
    const draft = parseNewChat(threadId);
    if (draft && inProject({ project_id: draft.project }, pid)) return;
    const latest = Object.values(threads)
      .filter((t) => isListed(t) && inProject(t, pid) && !ofTask(t, threads))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
    if (latest?.id !== threadId) nav.set({ threadId: latest?.id });
  }, [pid, tab, threadId, threads]);
}
