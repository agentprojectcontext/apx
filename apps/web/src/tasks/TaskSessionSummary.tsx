import type { Task } from "@apx/protocol";
import { Button, Icons, MarkdownView, Skeleton } from "@apx/ui";
import { useMarkdownLabels } from "../common/useMarkdownLabels.ts";
import type { TaskDetail } from "../data/task-detail.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";

export function TaskSessionSummary({
  task,
  detail,
  onRetry,
}: {
  task: Task;
  detail: TaskDetail | undefined;
  onRetry: () => void;
}) {
  const t = useT();
  const labels = useMarkdownLabels();
  if (!detail) return <Skeleton width="100%" height={60} />;
  if (detail.load_error)
    return (
      <div role="alert" className="taskdetail__session">
        <p>{t("tasks.sessionLoadError")}</p>
        <Button size="sm" variant="secondary" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      </div>
    );
  const session = detail.primary_session;
  return (
    <section className="taskdetail__session" aria-label={t("tasks.primarySession")}>
      {task.state !== "open" && (
        <div className="taskdetail__result">
          <h3 className="taskdetail__sectionhead">{t("tasks.result")}</h3>
          {detail.result ? (
            <MarkdownView source={detail.result.text} size="sm" labels={labels} />
          ) : (
            <p className="taskwork__none">{t("tasks.resultEmpty")}</p>
          )}
        </div>
      )}
      {session ? (
        <>
          {task.state === "open" && (
            <p className="taskwork__none">
              {t(task.awaits_owner ? "tasks.sessionWaiting" : "tasks.primarySessionHelp")}
            </p>
          )}
          <Button
            size="sm"
            variant={task.state === "open" ? "primary" : "secondary"}
            leadingIcon={<Icons.MessageSquare size={14} />}
            onClick={() => go.thread(session.id)}
          >
            {t("tasks.continueSession")}
          </Button>
        </>
      ) : (
        <p className="taskwork__none">
          {t(
            task.state !== "open"
              ? "tasks.noSession"
              : task.assignee
                ? "tasks.sessionPending"
                : "tasks.sessionUnassigned",
          )}
        </p>
      )}
    </section>
  );
}
