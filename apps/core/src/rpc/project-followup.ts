import type { Thread } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { canReadChat } from "../domain/chat-access.ts";
import { asksToContinueSession } from "../domain/owner-intent.ts";
import { ownerAgentOf, worksForOwner } from "../domain/owner-work.ts";
import { canFollowUpFromHome, projectSession } from "../domain/project-followup.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Store } from "../domain/store.ts";
import { ownerSaid } from "../domain/task-asked.ts";
import { agentTripped, tripped } from "../engine/breaker.ts";
import type { Engine } from "../engine/engine.ts";
import { holderOf } from "../engine/task-freeze.ts";
import { conflict, unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";
import { postWords } from "./post-words.ts";

export function sendProjectFollowup(
  store: Store,
  engine: Engine,
  ctx: CallContext,
  target: Thread,
  recipient: AgentRecord,
  text: string,
) {
  const caller = ctx.agent;
  const sender = ownerAgentOf(store, ctx);
  const parent = caller && store.runs.get(caller.run_id);
  if (
    !caller ||
    !sender ||
    !parent ||
    parent.state !== "working" ||
    parent.depth !== 0 ||
    parent.agent_id !== sender.id ||
    parent.thread_id !== caller.thread_id ||
    !canFollowUpFromHome(sender, caller.thread_id) ||
    !projectSession(store, target) ||
    !worksForOwner(store, target) ||
    !canReadChat(store, sender, target) ||
    store.agentMigrationPending.blocked(recipient.id, target.id)
  )
    throw unauthorized("This chat is not available for continuation from Home");
  if (ctx.sessionFollowup?.outside || !ownerSaid(store, parent.id) || !asksToContinueSession(parent.input?.text ?? ""))
    throw unauthorized(
      "Continue a project chat only when the owner asks for it in Home, without relying on outside content",
    );

  const task = holderOf(store, target.id);
  if (task && (task.paused_at || task.state !== "open" || task.proposed))
    throw conflict("This task is not running; the owner must let it go on first");
  const latest = store.runs.get(store.runs.latestId(target.id) ?? "");
  if (target.state === "canceled" || latest?.state === "canceled")
    throw conflict("This chat was stopped; the owner must continue it first");
  for (const id of [HOME_THREAD_ID, target.id]) {
    const paused = tripped(store, id) ?? agentTripped(store, id, recipient.id, recipient.name);
    if (paused) throw conflict(paused);
  }
  return store.tx(() => {
    if (target.archived) store.threads.arrange(target.id, { archived: false });
    return postWords(
      store,
      engine,
      target.id,
      text,
      { kind: "agent", id: sender.id, from_home: { name: sender.name } },
      false,
      {
        agent_id: recipient.id,
        trigger: "a2a",
        origin: {
          kind: "agent",
          id: sender.id,
          name: sender.name,
          thread_id: HOME_THREAD_ID,
          run_id: parent.id,
          session_followup: true,
        },
        depth: parent.depth + 1,
      },
    );
  });
}
