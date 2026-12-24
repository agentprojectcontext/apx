import type { Task } from "@apx/protocol";
import { Badge } from "@apx/ui";
import { useT } from "../i18n/index.ts";
import { stateOf } from "./taskWords.ts";

/** How the task stands, in sight wherever it is open: beside its actions and over its work. */
export function TaskState({ task }: { task: Task }) {
  const { word, tone } = stateOf(task, useT());
  return (
    <Badge tone={tone} dot className="taskstate">
      {word}
    </Badge>
  );
}
