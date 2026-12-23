import "./task-progress.css";
import type { Task } from "@apx/protocol";
import { Button, ContextMenu, EmptyState, Icons, SegmentedControl, Tabs } from "@apx/ui";
import { type ReactNode, Suspense, useEffect, useMemo, useState } from "react";
import { ErrandChips } from "../car/ErrandPlaceField.tsx";
import { momentLabel } from "../common/format.ts";
import { ProjectSelect } from "../common/ProjectSelect.tsx";
import { inProject, projectEntries, projectName } from "../data/identity.ts";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { closeTask, loadTasks, settleTask, useTasks } from "../data/tasks.ts";
import { type MessageKey, usePack, useT } from "../i18n/index.ts";
import { CarTripCard } from "../lazy.ts";
import { ProjectEmpty } from "../project/ProjectEmpty.tsx";
import { go, nav, useNav } from "../shell/nav.ts";
import { AcceptProposals } from "./AcceptProposals.tsx";
import { CommitmentMeta } from "./Commitments.tsx";
import { DeleteTask, NewTask } from "./TaskForms.tsx";
import { taskMenu } from "./TaskMenu.tsx";
import { TaskPanel } from "./TaskPanel.tsx";
import { TaskTile } from "./TaskTile.tsx";
import { agentKeeps, PENDING_LISTS, type PendingList, splitLists } from "./taskLists.ts";
import { standing, viewWord } from "./taskWords.ts";

/** The project filter's value for every project (a nav project id never is empty). */
const ALL_PROJECTS = "";

const LIST: Record<PendingList, { label: MessageKey; icon: ReactNode }> = {
  ideas: { label: "taskPanel.list.ideas", icon: <Icons.Sparkles size={14} /> },
  errands: { label: "tasks.kind.errands", icon: <Icons.MapPin size={14} /> },
  commitments: { label: "tasks.kind.commitments", icon: <Icons.Users size={14} /> },
};

type Half = "tasks" | "pending";

/**
 * Two halves: the tasks agents keep, what waits for the owner first; and what the owner has pending, as ideas, errands
 * and commitments. Globally every project's; inside a project only its own.
 */
export function TasksList({ projectId }: { projectId?: string }) {
  const packed = usePack("taskPanel");
  const t = useT();
  const all = useTasks((s) => s.tasks);
  const ready = useTasks((s) => s.ready);
  const open = useNav((s) => s.taskId);
  const setOpen = (taskId: string | undefined) => nav.set({ taskId });
  const [picked, setPicked] = useState<Half>();
  const [only, setOnly] = useState<PendingList | "all">("all");
  const [closedOpen, setClosedOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Task>();
  const [accepting, setAccepting] = useState<Task[]>();
  useEffect(() => {
    void loadTasks();
  }, []);
  const global = !projectId;
  const projects = useData((s) => s.projects);
  const saved = usePrefs((s) => s.tasksProject);
  // A remembered project that was removed since falls back to every project.
  const filter =
    global && saved !== ALL_PROJECTS && projectEntries(projects).some((p) => p.id === saved) ? saved : undefined;
  const scope = projectId ?? filter;
  const scoped = useMemo(() => Object.values(all).filter((x) => !scope || inProject(x, scope)), [all, scope]);
  const lists = useMemo(() => splitLists(scoped), [scoped]);
  // Only a task of this list opens beside it (a project's tab never shows another project's task).
  const current = open ? scoped.find((x) => x.id === open) : undefined;
  // One opened from elsewhere shows its own half until the owner picks another.
  const half: Half = picked ?? (current && !agentKeeps(current) ? "pending" : "tasks");
  if (!packed) return null;

  const row = (task: Task) => (
    <TaskRow
      key={task.id}
      task={task}
      project={global && !filter && task.project_id ? projectName(projects, task.project_id) : undefined}
      selected={task.id === open}
      onOpen={() => setOpen(task.id === open ? undefined : task.id)}
      onDelete={() => setDeleting(task)}
      onConvert={() => setAccepting([task])}
    />
  );
  const closed = lists.closed[half];
  const sections = PENDING_LISTS.filter((l) => (only === "all" || only === l) && lists.pending[l].length);
  const proposals = lists.pending.ideas.filter((x) => x.proposed);
  const empty = half === "tasks" ? !lists.tasks.length : !sections.length;
  return (
    <div className={current ? "tasks has-panel" : "tasks"}>
      <div className="tasks__main">
        <div className="tasks__bar">
          <SegmentedControl
            size="sm"
            label={t("tasks.show")}
            value={half}
            onValueChange={(v) => setPicked(v as Half)}
            options={(["tasks", "pending"] as const).map((h) => ({
              value: h,
              label: (
                <span className="resv__tab">
                  {t(h === "tasks" ? "tasks.kind.tasks" : "taskPanel.list.pending")}
                  <span className="resv__count">{h === "tasks" ? lists.tasks.length : lists.pendingCount}</span>
                </span>
              ),
            }))}
          />
          {global && (
            <ProjectSelect
              label={t("pickers.project")}
              className="tasks__project"
              value={filter || "all"}
              onChange={(v) => setPrefs({ tasksProject: v === "all" ? ALL_PROJECTS : v })}
              options={[
                { id: "all", label: t("tasks.allProjects") },
                ...projectEntries(projects).map((p) => ({ id: p.id, label: p.name })),
              ]}
            />
          )}
          <span className="board__spacer" />
          {half === "pending" && (
            <Button size="sm" leadingIcon={<Icons.Plus size={14} />} onClick={() => setCreating(true)}>
              {t("tasks.pending.add")}
            </Button>
          )}
        </div>
        {half === "pending" && (
          <>
            <Tabs
              variant="pill"
              value={only}
              onValueChange={(v) => setOnly(v as PendingList | "all")}
              items={[
                { value: "all", label: t("taskPanel.list.all") },
                ...PENDING_LISTS.map((l) => ({ value: l, label: t(LIST[l].label), count: lists.pending[l].length })),
              ]}
            />
            <Suspense fallback={null}>
              <CarTripCard />
            </Suspense>
          </>
        )}
        {ready && !scoped.length && projectId ? (
          <ProjectEmpty name={projectName(projects, projectId)} />
        ) : ready && empty ? (
          half === "tasks" ? (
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
          ) : (
            <EmptyState variant="dashed" size="lg" icon={<Icons.Check />} title={t("taskPanel.empty.pendingTitle")}>
              {t("taskPanel.empty.pending")}
            </EmptyState>
          )
        ) : half === "tasks" ? (
          <ul className="tasklist" aria-label={t("tasks.kind.tasks")}>
            {lists.tasks.map(row)}
          </ul>
        ) : (
          sections.map((l) => (
            <section key={l} aria-label={t(LIST[l].label)}>
              <h2 className="tasklist__head">
                {LIST[l].icon}
                {t(LIST[l].label)}
                {l === "ideas" && proposals.length > 1 && (
                  <Button size="sm" variant="ghost" onClick={() => setAccepting(proposals)}>
                    {t("tasks.acceptAll")}
                  </Button>
                )}
              </h2>
              <ul className="tasklist">{lists.pending[l].map(row)}</ul>
            </section>
          ))
        )}
        {closed.length > 0 && (
          <section aria-label={t("taskPanel.finished")}>
            <button
              type="button"
              className="tasks__fold tasklist__head"
              aria-expanded={closedOpen}
              onClick={() => setClosedOpen((o) => !o)}
            >
              <Icons.ChevronRight size={14} className={closedOpen ? "is-open" : undefined} />
              {t("taskPanel.finished")}
              <span className="tasks__groupcount">{closed.length}</span>
            </button>
            {closedOpen && <ul className="tasklist">{closed.map(row)}</ul>}
          </section>
        )}
      </div>
      {current && <TaskPanel key={current.id} task={current} onClose={() => setOpen(undefined)} />}
      {creating && <NewTask projectId={projectId} onClose={() => setCreating(false)} />}
      {accepting && <AcceptProposals tasks={accepting} onClose={() => setAccepting(undefined)} />}
      {deleting && <DeleteTask task={deleting} onClose={() => setDeleting(undefined)} />}
    </div>
  );
}

function TaskRow(props: {
  task: Task;
  /** Its project's name, where tasks of several are listed. */
  project: string | undefined;
  selected: boolean;
  onOpen(): void;
  onDelete(): void;
  onConvert(): void;
}) {
  const t = useT();
  const { task } = props;
  const kept = agentKeeps(task);
  const open = task.state === "open";
  const word = kept || !open ? viewWord(task, t) : undefined;
  const line = kept ? standing(task) : "";
  return (
    <li className={`tasklist__item${props.selected ? " is-selected" : ""}${open ? "" : " is-closed"}`}>
      <ContextMenu items={taskMenu(task, { t, onOpen: props.onOpen, onDelete: props.onDelete })}>
        <button
          type="button"
          className="tasklist__row"
          aria-current={props.selected || undefined}
          onClick={props.onOpen}
        >
          {kept && <TaskTile task={task} />}
          <span className="tasklist__text">
            <span className="tasklist__name">{task.title}</span>
            {(word || line) && (
              <span className="tasklist__line">
                {word && <b className={task.view === "waiting" ? "is-waiting" : undefined}>{word}</b>}
                {line}
              </span>
            )}
            <RowMeta task={task} project={props.project} kept={kept} />
          </span>
        </button>
      </ContextMenu>
      {open && !kept && <RowAction task={task} onConvert={props.onConvert} />}
    </li>
  );
}

/** Whose idea it is, where an errand is done, who a commitment is with and when; the project where several mix. */
function RowMeta({ task, project, kept }: { task: Task; project: string | undefined; kept: boolean }) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const from = task.proposed_by ? agents[task.proposed_by]?.name : undefined;
  const parts = [
    task.proposed && (from ? t("tasks.row.proposedBy", { name: from }) : t("tasks.row.proposed")),
    task.proposed && task.proposal_from && t(`taskPanel.from.${task.proposal_from}`),
    !task.due_at && task.remind_at && momentLabel(task.remind_at),
    project,
  ].filter((x): x is string => Boolean(x));
  const chips = !kept && (task.kind === "errand" || task.person_id || task.due_at);
  if (!parts.length && !chips) return null;
  return (
    <span className="tasklist__meta">
      {task.kind === "errand" && <ErrandChips place={task.place} />}
      {!kept && <CommitmentMeta task={task} />}
      {parts.length > 0 && <span>{parts.join(" · ")}</span>}
    </span>
  );
}

/** The one thing done to a pending entry from its row: an idea becomes a task, the rest is done. */
function RowAction({ task, onConvert }: { task: Task; onConvert(): void }) {
  const t = useT();
  if (task.proposed || task.list === "ideas")
    return (
      <Button size="sm" variant="outline" onClick={onConvert}>
        {t(task.proposed && task.proposal_intent === "capture" ? "tasks.proposal.save" : "tasks.convert")}
      </Button>
    );
  return (
    <Button
      size="sm"
      variant="outline"
      aria-label={t("taskPanel.doneNamed", { title: task.title })}
      onClick={() => void (task.kind === "commitment" ? settleTask(task.id, "kept") : closeTask(task.id, "done"))}
    >
      {t("taskPanel.done")}
    </Button>
  );
}

/** A project's Tasks tab: only its own. */
export function ProjectTasks({ projectId }: { projectId: string }) {
  return <TasksList projectId={projectId} />;
}
