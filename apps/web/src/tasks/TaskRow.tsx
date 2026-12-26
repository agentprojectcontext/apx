import type { Task } from "@apx/protocol";
import { Button, ContextMenu, IconButton, Icons, Menu } from "@apx/ui";
import { ErrandChips } from "../car/ErrandPlaceField.tsx";
import { momentLabel, shortWhen, whenInLine } from "../common/format.ts";
import { useData } from "../data/state.ts";
import { closeTask, pauseTask, settleTask } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { CommitmentMeta } from "./Commitments.tsx";
import { taskMenu } from "./TaskMenu.tsx";
import { TaskTile } from "./TaskTile.tsx";
import { agentKeeps } from "./taskLists.ts";
import { activeNow, askedByPerson, standing, toApprove, viewWord } from "./taskWords.ts";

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
  const menu = taskMenu(task, { t, onOpen: props.onOpen, onDelete: props.onDelete });
  return (
    <li className={`tasklist__item${props.selected ? " is-selected" : ""}${open ? "" : " is-closed"}`}>
      <ContextMenu items={menu}>
        <button
          type="button"
          className={`tasklist__row${props.stacked ? " is-stacked" : ""}`}
          aria-current={props.selected || undefined}
          onClick={props.onOpen}
        >
          {kept && <TaskTile task={task} size={props.stacked ? 34 : undefined} />}
          <span className="tasklist__text">
            <span className="tasklist__name">{task.title}</span>
            {props.stacked && (
              <time className="tasklist__when" dateTime={task.activity_at}>
                {shortWhen(task.activity_at)}
              </time>
            )}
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
                <RowMeta task={task} project={props.project} kept={kept} dates />
              </>
            )}
          </span>
          {props.stacked && line && <span className="tasklist__line">{line}</span>}
        </button>
      </ContextMenu>
      {open && !kept && <RowAction task={task} onConvert={props.onConvert} />}
      {open && kept && !props.stacked && <WorkAction task={task} onOpen={props.onOpen} />}
      <Menu
        trigger={
          <IconButton
            size="sm"
            className="tasklist__more"
            label={t("taskPanel.moreNamed", { title: task.title })}
            icon={<Icons.Ellipsis size={14} />}
          />
        }
        items={menu}
      />
    </li>
  );
}

/** Whose idea it is, where an errand is done, who a commitment is with and when; the project where several mix. */
function RowMeta({
  task,
  project,
  kept,
  dates = false,
}: {
  task: Task;
  project: string | undefined;
  kept: boolean;
  /** When it was written down and when it last moved. */
  dates?: boolean;
}) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const from = task.proposed_by ? agents[task.proposed_by]?.name : undefined;
  // The minute it was written down in is not news of it.
  const moved = Date.parse(task.activity_at) - Date.parse(task.created_at) > 60_000;
  const parts = [
    task.proposed && (from ? t("tasks.row.proposedBy", { name: from }) : t("tasks.row.proposed")),
    task.proposed && task.proposal_from && t(`taskPanel.from.${task.proposal_from}`),
    !task.due_at && task.remind_at && momentLabel(task.remind_at),
    project,
    dates && t("taskPanel.row.created", { when: whenInLine(task.created_at) }),
    dates && moved && t("taskPanel.row.moved", { when: whenInLine(task.activity_at) }),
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

/** What the owner most likely does now to a task being worked: answer it, approve it, or stop it and let it go on. */
function WorkAction({ task, onOpen }: { task: Task; onOpen(): void }) {
  const t = useT();
  const paused = Boolean(task.paused_at);
  const [label, act] =
    task.view === "waiting"
      ? ([t("taskPanel.answer"), onOpen] as const)
      : toApprove(task)
        ? ([t("taskPanel.approve"), () => void closeTask(task.id, "done")] as const)
        : ([t(paused ? "taskPanel.goOn" : "taskPanel.stop"), () => void pauseTask(task.id, !paused)] as const);
  return (
    <Button
      size="sm"
      variant="outline"
      className="tasklist__work"
      aria-label={t("taskPanel.actNamed", { act: label, title: task.title })}
      onClick={act}
    >
      {label}
    </Button>
  );
}

/** The one thing done to a pending entry from its row: an idea becomes a task, the rest is done. */
function RowAction({ task, onConvert }: { task: Task; onConvert(): void }) {
  const t = useT();
  if (task.proposed || task.list === "ideas" || askedByPerson(task))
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
