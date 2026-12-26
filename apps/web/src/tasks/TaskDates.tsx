import type { Task, TaskEvent, Thread } from "@apx/protocol";
import { Icons } from "@apx/ui";
import { momentLabel } from "../common/format.ts";
import { useT } from "../i18n/index.ts";
import { taskDates } from "./taskMoments.ts";

/** Every date of a task, in the order they happen: when it was written down, began, moves next, is due and ended. */
export function TaskDates({
  task,
  events,
  sessions,
  quiet = false,
}: {
  task: Task;
  events: readonly TaskEvent[] | undefined;
  sessions: readonly Thread[] | undefined;
  /** Among an entry's own sections: its heading as small as theirs. */
  quiet?: boolean;
}) {
  const t = useT();
  return (
    <section className={quiet ? "taskpanel__section" : undefined}>
      <h3 className={quiet ? "taskdetail__sectionhead" : "progress__head"}>
        {quiet && <Icons.Calendar size={13} />}
        {t("taskPanel.dates")}
      </h3>
      <dl className="taskdates">
        {taskDates(task, events, sessions).map(({ key, at }) => (
          <div key={key}>
            <dt>{t(`taskPanel.dates.${key}`)}</dt>
            <dd>
              <time dateTime={at}>{momentLabel(at)}</time>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
