import { type ReactElement, type ReactNode, Suspense } from "react";
import { TaskLink } from "../lazy.ts";

/** A task id as the core mints it (task_ + hex). */
const TASK_ID = /^task_[0-9a-f]{8,}$/;

/** MarkdownView's renderCodeSpan: a task id becomes its chip, any other code stays code. */
export function taskCodeSpan(text: string, code: ReactElement, key: string): ReactNode {
  if (!TASK_ID.test(text)) return code;
  return (
    <Suspense key={key} fallback={code}>
      <TaskLink id={text} code={code} />
    </Suspense>
  );
}
