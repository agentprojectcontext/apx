import type { Task, TaskEvent, TaskEvidence } from "@apx/protocol";
import { Button, Icons, MarkdownView, Menu, type MenuEntry, PickRow } from "@apx/ui";
import { formatNumber, shortWhen } from "../common/format.ts";
import { availableAgents } from "../common/pickers/agents.ts";
import { useMarkdownLabels } from "../common/useMarkdownLabels.ts";
import { useData, useShownAgents } from "../data/state.ts";
import type { TaskDetail } from "../data/task-detail.ts";
import { updateTask } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";

type Delivery = NonNullable<TaskDetail["result"]>;

/**
 * What the work delivered, against what was asked: what it did and what it checked, the evidence it attached (each
 * opens where it was delivered), and at its foot who reviews it, or how it was closed.
 */
export function TaskResult({
  task,
  result,
  events,
}: {
  task: Task;
  result: Delivery | undefined;
  events: TaskEvent[] | undefined;
}) {
  const t = useT();
  const labels = useMarkdownLabels();
  return (
    <section className="taskpanel__section" aria-label={t("tasks.result")}>
      <h3 className="taskdetail__sectionhead">
        <Icons.CircleCheck size={13} />
        {t("tasks.result")}
      </h3>
      <div className="taskpanel__card taskpanel__result">
        {!result ? (
          <p className="taskwork__none">
            {t(task.state === "open" ? "taskPanel.result.reviewEmpty" : "tasks.resultEmpty")}
          </p>
        ) : result.verified ? (
          <dl className="taskpanel__report">
            <dt>{t("taskPanel.result.did")}</dt>
            <dd>
              <MarkdownView source={result.text} size="sm" labels={labels} />
            </dd>
            <dt>{t("taskPanel.result.checked")}</dt>
            <dd>{result.verified}</dd>
          </dl>
        ) : (
          <MarkdownView source={result.text} size="sm" labels={labels} />
        )}
        {result && result.evidence.length > 0 && <Evidence result={result} />}
        <ReviewLine task={task} events={events} />
      </div>
    </section>
  );
}

const EVIDENCE_ICON = {
  changes: Icons.GitBranch,
  image: Icons.Image,
  video: Icons.Film,
  file: Icons.FileText,
} as const;

function Evidence({ result }: { result: Delivery }) {
  const t = useT();
  const open = () => result.thread_id && result.message_id && go.message(result.thread_id, result.message_id);
  const meta = (e: TaskEvidence) =>
    e.kind === "changes"
      ? t("taskPanel.evidence.changes", { count: formatNumber(e.files ?? 0) })
      : t(`taskPanel.evidence.${e.kind}`);
  return (
    <>
      <h4 className="taskpanel__evhead">{t("taskPanel.result.evidence", { count: result.evidence.length })}</h4>
      <ul className="taskpanel__evlist">
        {result.evidence.map((e, i) => {
          const Icon = EVIDENCE_ICON[e.kind];
          const name = e.kind === "changes" ? (e.name.split(/[\\/]/).filter(Boolean).pop() ?? e.name) : e.name;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the delivery's parts in their order, never reordered
            <li key={i}>
              <PickRow
                className="taskpanel__ev"
                leading={
                  <span className="taskpanel__evicon">
                    <Icon size={14} />
                  </span>
                }
                title={name || meta(e)}
                trailing={
                  <>
                    <span className="taskpanel__evmeta">{meta(e)}</span>
                    <Icons.ExternalLink size={12} aria-label={t("taskPanel.evidence.open")} />
                  </>
                }
                onClick={open}
              />
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Open: who reviews it, with a way to change it. Closed: who closed it and when. */
function ReviewLine({ task, events }: { task: Task; events: TaskEvent[] | undefined }) {
  const t = useT();
  const shown = useShownAgents();
  const agents = useData((s) => s.agents);
  if (task.state !== "open") {
    const close = events?.findLast((e) => e.op === "done" || e.op === "drop");
    if (!close) return null;
    const when = shortWhen(close.at);
    const you = close.by === "owner";
    const name = shown[close.by]?.name ?? close.by;
    const done = task.state === "done";
    return (
      <p className={done ? "taskpanel__review is-approved" : "taskpanel__review"}>
        {done ? <Icons.Check size={14} /> : <Icons.X size={14} />}
        {done
          ? you
            ? t("taskPanel.closed.you", { when })
            : t("taskPanel.closed.by", { name, when })
          : you
            ? t("taskPanel.dropped.you", { when })
            : t("taskPanel.dropped.by", { name, when })}
      </p>
    );
  }
  const choices = availableAgents(Object.values(agents), task.project_id, false, task.project_id ? "secretary" : "all");
  const pick = (id: string | null) => id !== (task.reviewer ?? null) && void updateTask(task.id, { reviewer: id });
  const items: MenuEntry[] = [
    { label: t("tasks.reviewerOwner"), checked: !task.reviewer, onSelect: () => pick(null) },
    ...choices.map((a) => ({ label: a.name, checked: task.reviewer === a.id, onSelect: () => pick(a.id) })),
  ];
  const reviewer = task.reviewer ? (shown[task.reviewer]?.name ?? task.reviewer) : undefined;
  return (
    <div className="taskpanel__review">
      <Icons.Eye size={14} />
      <span>{reviewer ? t("taskPanel.review.agent", { name: reviewer }) : t("taskPanel.review.you")}</span>
      <Menu
        trigger={
          <Button size="sm" variant="ghost">
            {t("taskPanel.review.change")}
          </Button>
        }
        items={items}
      />
    </div>
  );
}
