import "./task-progress.css";
import type { Task, TaskKind } from "@apx/protocol";
import { Button, EmptyState, Icons } from "@apx/ui";
import { Suspense, useDeferredValue, useEffect, useMemo, useState } from "react";
import { inProject, projectEntries, projectName } from "../data/identity.ts";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { loadEndedTasks, loadTasks, useTasks } from "../data/tasks.ts";
import { usePack, useT } from "../i18n/index.ts";
import { CarTripCard } from "../lazy.ts";
import { ProjectEmpty } from "../project/ProjectEmpty.tsx";
import { go, nav, useNav } from "../shell/nav.ts";
import { AcceptProposals } from "./AcceptProposals.tsx";
import { DeleteTask, NewTask } from "./TaskForms.tsx";
import { TaskPanel } from "./TaskPanel.tsx";
import { TaskRow } from "./TaskRow.tsx";
import { LIST_NAME, STAND_NAME, TasksBar, TasksFilterChips } from "./TasksBar.tsx";
import { byStand, listOf, NO_FILTER, sortLists, TASK_LISTS, type TaskFilter, type TaskListId } from "./taskLists.ts";

/** What a new entry starts as in each list. An idea is a task nobody works on yet. */
const NEW_KIND: Record<TaskListId, TaskKind> = {
  tasks: "task",
  errands: "errand",
  ideas: "task",
  commitments: "commitment",
};

/**
 * Four lists: the tasks agents keep, and the owner's errands, ideas and commitments, with one filter and one search for
 * all of them. Globally every project's; inside a project only its own.
 */
export function TasksList({ projectId }: { projectId?: string }) {
  const packed = usePack("taskPanel");
  const t = useT();
  const all = useTasks((s) => s.tasks);
  const ready = useTasks((s) => s.ready);
  const open = useNav((s) => s.taskId);
  // The first one opened slides in as the list makes room; going from one to another does not move again.
  const [arrives, setArrives] = useState(false);
  const setOpen = (taskId: string | undefined) => {
    setArrives(!open);
    nav.set({ taskId });
  };
  const [picked, setPicked] = useState<TaskListId>();
  const [narrow, setNarrow] = useState<TaskFilter>(NO_FILTER);
  const [words, setWords] = useState<string>();
  const [endedOpen, setEndedOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Task>();
  const [accepting, setAccepting] = useState<Task[]>();
  useEffect(() => {
    void loadTasks();
  }, []);
  // Looking for something, or at what ended, reaches further back than the latest few.
  const looking = words !== undefined || narrow.stand === "closed" || endedOpen;
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    if (looking) void loadEndedTasks().then(() => setLooked(true));
  }, [looking]);
  const global = !projectId;
  const projects = useData((s) => s.projects);
  const saved = usePrefs((s) => s.tasksProject);
  // A remembered project that was removed since falls back to every project.
  const project = global && saved && projectEntries(projects).some((p) => p.id === saved) ? saved : undefined;
  const filter = useMemo(() => ({ ...narrow, project }), [narrow, project]);
  const onFilter = (next: TaskFilter) => {
    setNarrow({ stand: next.stand, agent: next.agent });
    if (global && next.project !== project) setPrefs({ tasksProject: next.project ?? "" });
  };
  const scoped = useMemo(
    () => Object.values(all).filter((x) => !projectId || inProject(x, projectId)),
    [all, projectId],
  );
  const typed = useDeferredValue(words)?.trim() ?? "";
  const { shown, folded, counts } = useMemo(() => sortLists(scoped, filter, typed, inProject), [scoped, filter, typed]);
  // Only a task of this page opens beside it (a project's tab never shows another project's task).
  const current = open ? scoped.find((x) => x.id === open) : undefined;
  // One opened from elsewhere shows its own list until the owner picks another.
  const list = picked ?? (current ? listOf(current) : "tasks");
  if (!packed) return null;

  const row = (task: Task) => (
    <TaskRow
      key={task.id}
      task={task}
      project={global && !project && task.project_id ? projectName(projects, task.project_id) : undefined}
      selected={task.id === open}
      onOpen={() => setOpen(task.id === open ? undefined : task.id)}
      onDelete={() => setDeleting(task)}
      onStart={() => setAccepting([task])}
    />
  );
  // A search looks in the four lists at once, each under its name.
  const found = typed ? TASK_LISTS.filter((l) => shown[l].length) : [list];
  const ended = typed ? TASK_LISTS.flatMap((l) => folded[l]) : folded[list];
  const proposals = shown.ideas.filter((x) => x.proposed && x.state === "open");
  // Until older ones are read, this list may have ended ones that are not among the latest of all.
  const folds =
    ended.length > 0 || (filter.stand === "open" && !typed && (endedOpen || (!looked && counts.closed > 0)));
  const onlyEnded = Boolean(typed) && ended.length > 0 && !found.length;
  const showEnded = endedOpen || onlyEnded;
  const narrowed = Boolean(typed || filter.stand !== "open" || filter.project || filter.agent);
  return (
    <div className={`tasks${current ? " has-panel" : ""}${arrives ? " is-arriving" : ""}`}>
      <div className="tasks__main">
        <TasksBar
          list={list}
          onList={setPicked}
          totals={{
            tasks: shown.tasks.length,
            errands: shown.errands.length,
            ideas: shown.ideas.length,
            commitments: shown.commitments.length,
          }}
          words={words}
          onWords={setWords}
          filter={filter}
          onFilter={onFilter}
          counts={counts}
          global={global}
          onAdd={() => setCreating(true)}
        />
        <TasksFilterChips filter={filter} onFilter={onFilter} />
        {list === "errands" && !typed && (
          <Suspense fallback={null}>
            <CarTripCard />
          </Suspense>
        )}
        {ready && !scoped.length && projectId ? (
          <ProjectEmpty name={projectName(projects, projectId)} />
        ) : onlyEnded ? null : ready && !found.some((l) => shown[l].length) ? (
          <Empty list={list} narrowed={narrowed} />
        ) : (
          found.map((l) => (
            <section key={l}>
              {(typed || (l === "ideas" && proposals.length > 1)) && (
                <h2 className="tasklist__head">
                  {typed && t(LIST_NAME[l])}
                  {l === "ideas" && proposals.length > 1 && (
                    <Button size="sm" variant="ghost" onClick={() => setAccepting(proposals)}>
                      {t("tasks.acceptAll")}
                    </Button>
                  )}
                </h2>
              )}
              {l === "tasks" && !typed && filter.stand === "open" ? (
                byStand(shown.tasks).map((g) => (
                  <section key={g.stand} aria-label={t(STAND_NAME[g.stand])}>
                    <h2 className="tasklist__head">{t(STAND_NAME[g.stand])}</h2>
                    <ul className="tasklist">{g.tasks.map(row)}</ul>
                  </section>
                ))
              ) : (
                <ul className="tasklist" aria-label={t(LIST_NAME[l])}>
                  {shown[l].map(row)}
                </ul>
              )}
            </section>
          ))
        )}
        {folds && (
          <section aria-label={t("taskPanel.finished")}>
            <button
              type="button"
              className="tasks__fold tasklist__head"
              aria-expanded={showEnded}
              onClick={() => setEndedOpen(!showEnded)}
            >
              <Icons.ChevronRight size={14} className={showEnded ? "is-open" : undefined} />
              {t("taskPanel.finished")}
              {looked && <span className="tasks__groupcount">{ended.length}</span>}
            </button>
            {showEnded && ended.length > 0 && <ul className="tasklist">{ended.map(row)}</ul>}
            {showEnded && looked && !ended.length && <p className="tasks__noended">{t("taskPanel.finished.none")}</p>}
          </section>
        )}
      </div>
      {current && <TaskPanel key={current.id} task={current} onClose={() => setOpen(undefined)} />}
      {creating && (
        <NewTask
          projectId={projectId}
          kind={NEW_KIND[list]}
          idea={list === "ideas"}
          // A task nobody was picked for is an idea: the owner is taken to the list that has it.
          onCreated={(task) => setPicked(listOf(task))}
          onClose={() => setCreating(false)}
        />
      )}
      {accepting && <AcceptProposals tasks={accepting} onClose={() => setAccepting(undefined)} />}
      {deleting && <DeleteTask task={deleting} onClose={() => setDeleting(undefined)} />}
    </div>
  );
}

/** Nothing to show: nothing fits what was asked for, or the list has nothing yet and says what goes in it. */
function Empty({ list, narrowed }: { list: TaskListId; narrowed: boolean }) {
  const t = useT();
  if (narrowed) return <EmptyState variant="dashed" size="lg" icon={<Icons.Search />} title={t("taskPanel.none")} />;
  if (list !== "tasks")
    return (
      <EmptyState variant="dashed" size="lg" icon={<Icons.Check />} title={t(`taskPanel.empty.${list}Title`)}>
        {t(`taskPanel.empty.${list}`)}
      </EmptyState>
    );
  return (
    <EmptyState
      variant="dashed"
      size="lg"
      icon={<Icons.ListChecks />}
      title={t("tasks.emptyTitle")}
      action={
        <Button size="sm" onClick={() => go.thread("home")}>
          {t("taskPanel.ask")}
        </Button>
      }
    >
      {t("taskPanel.empty.tasks")}
    </EmptyState>
  );
}

/** A project's Tasks tab: only its own. */
export function ProjectTasks({ projectId }: { projectId: string }) {
  return <TasksList projectId={projectId} />;
}
