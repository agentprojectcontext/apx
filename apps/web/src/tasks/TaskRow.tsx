import type { Task } from "@apx/protocol";
import { Button, ContextMenu } from "@apx/ui";
import { ErrandChips } from "../car/ErrandPlaceField.tsx";
import { momentLabel } from "../common/format.ts";
import { useData } from "../data/state.ts";
import { closeTask, settleTask } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { CommitmentMeta } from "./Commitments.tsx";
import { taskMenu } from "./TaskMenu.tsx";
import { TaskTile } from "./TaskTile.tsx";
import { agentKeeps } from "./taskLists.ts";
import { activeNow, standing, viewWord } from "./taskWords.ts";

/** One entry of the Tasks lists: a task with where it stands, or an errand, idea or commitment with its one action. */
export function TaskRow(props: {
  task: Task;
  /** Its project's name, where tasks of several are listed. */
  project: string | undefined;
  selected: boolean;
  /** The Inbox's narrow list: its icon beside the title and where it stands, and how it goes under both. */
  stacked?: boolean;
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
  const state = word && (
    <b className={task.view === "waiting" ? "is-waiting" : activeNow(task) ? "is-active" : undefined}>{word}</b>
  );
  return (
    <li className={`tasklist__item${props.selected ? " is-selected" : ""}${open ? "" : " is-closed"}`}>
      <ContextMenu items={taskMenu(task, { t, onOpen: props.onOpen, onDelete: props.onDelete })}>
        <button
          type="button"
          className={`tasklist__row${props.stacked ? " is-stacked" : ""}`}
          aria-current={props.selected || undefined}
          onClick={props.onOpen}
        >
          {kept && <TaskTile task={task} size={props.stacked ? 34 : undefined} />}
          <span className="tasklist__text">
            <span className="tasklist__name">{task.title}</span>
            {props.stacked ? (
              <span className="tasklist__state">
                {state}
                <RowMeta task={task} project={props.project} kept={kept} />
              </span>
            ) : (
              <>
                {(word || line) && (
                  <span className="tasklist__line">
                    {state}
                    {line}
                  </span>
                )}
                <RowMeta task={task} project={props.project} kept={kept} />
              </>
            )}
          </span>
          {props.stacked && line && <span className="tasklist__line">{line}</span>}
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
