import "../styles/chat-cards.css";
import { Button, Icons } from "@apx/ui";
import { useEffect } from "react";
import { ensureTask, useTasks } from "../data/tasks.ts";
import { usePack, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { stateOf } from "../tasks/taskWords.ts";

/** In a chat that helped on a task (a teammate's, an outside engine's): the way to the task, and how it stands. */
export function TaskOfChat({ taskId, named = false }: { taskId: string; named?: boolean }) {
  const t = useT();
  const packed = usePack("taskPanel");
  const task = useTasks((s) => s.tasks[taskId]);
  useEffect(() => ensureTask(taskId), [taskId]);
  if (!task) return null;
  const { word, tone } = stateOf(task, t);
  return (
    <Button
      size="sm"
      variant="secondary"
      title={t("tasks.header.show")}
      leadingIcon={<Icons.ListChecks size={14} />}
      onClick={() => go.inboxTask(taskId)}
    >
      {named && t("tasks.header.show")}
      {packed && <span className={`taskstate apx-tone--${tone}`}>{word}</span>}
    </Button>
  );
}
