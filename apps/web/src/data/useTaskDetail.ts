import type { Task } from "@apx/protocol";
import { useCallback, useEffect, useState } from "react";
import { type TaskDetail, taskDetail } from "./task-detail.ts";

/** What a task's own screen reads of it, again each time it moves; another task's never shows meanwhile. */
export function useTaskDetail(task: Task) {
  const [read, setRead] = useState<{ task: string; detail: TaskDetail }>();
  const [tries, setTries] = useState(0);
  const { id, activity_at: movedAt } = task;
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again whenever the task moves, or on a retry.
  useEffect(() => {
    let current = true;
    void taskDetail(id).then((detail) => current && setRead({ task: id, detail }));
    return () => {
      current = false;
    };
  }, [id, movedAt, tries]);
  const change = useCallback(
    (part: Partial<TaskDetail>) => setRead((r) => (r?.task === id ? { ...r, detail: { ...r.detail, ...part } } : r)),
    [id],
  );
  const retry = useCallback(() => setTries((n) => n + 1), []);
  return { detail: read?.task === id ? read.detail : undefined, change, retry };
}
