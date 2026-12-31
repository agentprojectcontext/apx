import type { PendingInput, Result } from "@apx/protocol";

type TaskNotice = NonNullable<Result<"runs.pending">["proposals"]>[number] & { kind: "proposal" };
export type NoticeItem = PendingInput | TaskNotice;
export function currentQuestions(
  inputs: PendingInput[],
  now: number,
  proposals: Result<"runs.pending">["proposals"] = [],
) {
  const byChat: Record<string, NoticeItem[]> = {};
  for (const item of inputs) {
    if (item.state !== "pending" || Date.parse(item.expires_at) <= now) continue;
    byChat[item.thread_id] ??= [];
    byChat[item.thread_id]?.push(item);
  }
  for (const item of proposals) {
    byChat[item.thread_id] ??= [];
    byChat[item.thread_id]?.push({ ...item, kind: "proposal" });
  }
  return byChat;
}

export function canReply(q: NoticeItem): q is PendingInput & { kind: "question" } {
  return (
    q.kind === "question" &&
    (!q.tool || q.tool === "ask_owner") &&
    !q.artifact_draft &&
    !q.approval_scopes &&
    !q.folders &&
    !q.deletion &&
    !q.change
  );
}
