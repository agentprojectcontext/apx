import type { PendingInput } from "@apx/protocol";
export function currentQuestions(inputs: PendingInput[], now: number) {
  const byChat: Record<string, PendingInput[]> = {};
  for (const item of inputs) {
    if (item.state !== "pending" || Date.parse(item.expires_at) <= now) continue;
    byChat[item.thread_id] ??= [];
    byChat[item.thread_id]?.push(item);
  }
  return byChat;
}

export function canReply(q: PendingInput) {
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
