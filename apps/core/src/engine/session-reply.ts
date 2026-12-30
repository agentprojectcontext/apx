import { canReadChat } from "../domain/chat-access.ts";
import { sessionPeer, sessionSender, sessionStopped } from "../domain/project-followup.ts";
import { INTERRUPTED } from "../domain/run-failure.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { previewOf } from "../domain/threads.ts";
import { fromTeam } from "../tools/result.ts";
import { agentTripped, tripped } from "./breaker.ts";
import type { AdmitFn } from "./engine.ts";
import { answerOf } from "./run-outcome.ts";
import { holderOf } from "./task-freeze.ts";

export function deliverSessionReply(store: Store, admit: AdmitFn, finished: RunRecord): void {
  const o = finished.input?.origin;
  if (
    o?.kind !== "agent" ||
    !o.session_followup ||
    !o.session_reply_requested ||
    !(finished.state === "completed" || (finished.state === "failed" && finished.error !== INTERRUPTED.error))
  )
    return;
  store.tx(() => {
    const run = store.runs.get(finished.id);
    if (!run?.input || run.input.session_replied) return;
    // The receipt, visible reply and queued turn commit together; boot retries a result not yet settled.
    store.runs.markSessionReplied(run.id);
    const source = store.threads.get(run.thread_id);
    const destination = store.threads.get(o.thread_id);
    const sender = store.agents.get(run.agent_id);
    const receiver = store.agents.get(o.id);
    if (
      !source ||
      !destination ||
      !sender ||
      !receiver ||
      !destination.agent_ids.includes(receiver.id) ||
      !sessionPeer(store, source, destination) ||
      !canReadChat(store, receiver, source) ||
      store.agentMigrationPending.blocked(sender.id, source.id) ||
      store.agentMigrationPending.blocked(receiver.id, destination.id)
    )
      return;
    const outcome =
      run.end_reason === "step_limit" || run.end_reason === "deadline" ? "stopped before finishing" : run.state;
    const text = answerOf(store, run)?.trim().slice(0, 12_000) || `(${outcome}; no answer)`;
    const identity = sessionSender(store, source, sender);
    store.messages.add({
      thread_id: destination.id,
      author: identity.author,
      parts: [{ type: "text", text }],
    });
    store.threads.patch(destination.id, { preview: previewOf(text), preview_by_owner: false });
    const task = holderOf(store, destination.id);
    if (
      destination.archived ||
      sessionStopped(store, destination) ||
      (task && (task.paused_at || task.state !== "open" || task.proposed)) ||
      tripped(store, destination.id) ||
      agentTripped(store, destination.id, receiver.id, receiver.name)
    ) {
      store.modelLog.append(destination.id, undefined, [
        {
          role: "user",
          content: fromTeam("session_reply", { from: identity.name, session: source.id }, text),
        },
      ]);
      return;
    }
    admit({
      thread_id: destination.id,
      agent_id: receiver.id,
      trigger: "a2a_result",
      origin: {
        kind: "agent",
        id: sender.id,
        name: identity.name,
        thread_id: source.id,
        run_id: run.id,
        session_reply: true,
      },
      depth: 1,
      reply_to: null,
      text,
    });
  });
}
