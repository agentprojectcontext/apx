import "../styles/panel-parts.css";
import { useMemo } from "react";
import { inProject, isListed, type ProjectEntry } from "../data/identity.ts";
import { usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { useTaskHomes } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { ofTask, standsAlone } from "../inbox/groupThreads.ts";
import { AgentFolderCard } from "./AgentFolderCard.tsx";
import { AgentsCard, RecentChatsCard, WaitingCard } from "./OverviewCards.tsx";
import { OverviewStats, useWaiting } from "./OverviewStats.tsx";
import { ProjectBoard } from "./ProjectBoard.tsx";
import { ProjectHelper } from "./ProjectHelper.tsx";
import { SubprojectsBlock } from "./SubprojectsBlock.tsx";

/**
 * Overview: the project's numbers and its widgets in the wide column; beside them, always in the same order, what to
 * review with an agent, what waits for the owner, the latest chats, the agents and the subprojects. All real data.
 */
export function ProjectOverview({ project }: { project: ProjectEntry }) {
  const t = useT();
  const threads = useData((s) => s.threads);
  const surfaces = useData((s) => s.surfaces);
  const pid = project.id;
  const all = useMemo(
    () =>
      Object.values(threads)
        .filter((t) => (isListed(t) && inProject(t, pid)) || standsAlone(t, threads, pid))
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    [threads, pid],
  );
  // What the project's Chats tab lists: a task's chats are reached from the task, but one that asks still waits.
  const taskHomes = useTaskHomes();
  const chats = useMemo(() => all.filter((t) => !ofTask(t, threads, taskHomes)), [all, threads, taskHomes]);
  const waiting = useWaiting(pid, all);
  // A board given the whole width puts the side cards under it; with no widgets there is nothing to widen.
  const wideBoard = usePrefs((p) => p.boards[pid]?.wide) ?? false;
  const hasTiles = useMemo(
    () => Object.values(surfaces).some((s) => s.pinned && !s.page && inProject(s, pid)),
    [surfaces, pid],
  );

  const one = useData((s) => s.projects.find((p) => p.id === pid)?.hats);

  return (
    <div className="overview__room">
      <div className={`overview${wideBoard && hasTiles ? " is-wide" : ""}`}>
        <div className="overview__main">
          <OverviewStats project={project} chats={chats} waiting={waiting} />
          <ProjectBoard projectId={pid} />
        </div>
        <aside className="overview__side" aria-label={t("overview.summary")}>
          <AgentFolderCard project={project} />
          {!project.isDefault && <ProjectHelper key={pid} project={pid} />}
          <WaitingCard waiting={waiting} pid={pid} />
          <RecentChatsCard chats={chats} pid={pid} />
          {/* With one agent, it floats over this same page. */}
          {!one && <AgentsCard project={project} />}
          <SubprojectsBlock project={project} />
        </aside>
      </div>
    </div>
  );
}
