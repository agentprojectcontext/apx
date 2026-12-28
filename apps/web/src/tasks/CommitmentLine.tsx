import type { Task } from "@apx/protocol";
import { Badge } from "@apx/ui";
import { settleTask } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { DueField } from "./TaskFields.tsx";

/** How a commitment went, or while it is open the new date agreed with the person: what its state's menu cannot ask. */
export function CommitmentLine({ task }: { task: Task }) {
  const t = useT();
  if (task.state !== "open")
    return task.outcome ? (
      <Badge tone={task.outcome === "kept" ? "brand" : "neutral"}>{t(`tasks.outcome.${task.outcome}`)}</Badge>
    ) : null;
  return (
    <>
      {task.renegotiated > 0 && <Badge>{t("tasks.renegotiated", { n: String(task.renegotiated) })}</Badge>}
      <DueField
        size="sm"
        label={t("tasks.newDate")}
        value={undefined}
        onChange={(v) => v && void settleTask(task.id, "renegotiated", v)}
      />
    </>
  );
}
