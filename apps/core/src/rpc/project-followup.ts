import type { Thread } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { canReadChat } from "../domain/chat-access.ts";
import { ownerAgentOf, worksForOwner } from "../domain/owner-work.ts";
import {
  asksSessionPeer,
  canFollowUpFromHome,
  sessionPeer,
  sessionSender,
  sessionStopped,
} from "../domain/project-followup.ts";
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
  const source = parent && store.threads.get(parent.thread_id);
  const fromHome = sender && source && canFollowUpFromHome(sender, source.id);
  if (
    !caller ||
    !sender ||
    !parent ||
    !source ||
    parent.state !== "working" ||
    parent.depth !== 0 ||
    parent.agent_id !== sender.id ||
    parent.thread_id !== caller.thread_id ||
    (source.id === HOME_THREAD_ID && !fromHome) ||
    !sessionPeer(store, source, target) ||
    !worksForOwner(store, target) ||
    !canReadChat(store, sender, target) ||
    store.agentMigrationPending.blocked(sender.id, source.id) ||
    store.agentMigrationPending.blocked(recipient.id, target.id)
  )
    throw unauthorized("This chat is not available for a direct session message");
  if (
    ctx.sessionFollowup?.outside ||
    !ownerSaid(store, parent.id) ||
    ((fromHome || source.engine === "claude") && !asksSessionPeer(store, parent.input?.text ?? "", target))
  )
    throw unauthorized("A direct session message needs an owner-led turn without unapproved outside content");
  if (ctx.sessionFollowup?.reply && !sessionPeer(store, target, source))
    throw unauthorized("This chat cannot send a reply back across its project boundary");
  if (target.archived && !fromHome) throw conflict("This chat is archived; ask the owner to reopen it first");

  const task = holderOf(store, target.id);
  if (task && (task.paused_at || task.state !== "open" || task.proposed))
    throw conflict("This task is not running; the owner must let it go on first");
  if (sessionStopped(store, target)) throw conflict("This chat was stopped; the owner must continue it first");
  const sourcePause = tripped(store, source.id) ?? agentTripped(store, source.id, sender.id, sender.name);
  const targetPause = tripped(store, target.id) ?? agentTripped(store, target.id, recipient.id, recipient.name);
  if (sourcePause || targetPause) throw conflict(sourcePause ?? targetPause ?? "This chat is paused");
  return store.tx(() => {
    const key = `direct-session:${parent.input?.resume_of ?? parent.id}:${target.id}`;
    const previous = store.idempotency.get(key, "threads.send") as ReturnType<typeof postWords> | undefined;
    if (previous) return previous;
    if (target.archived) store.threads.arrange(target.id, { archived: false });
    const identity = sessionSender(store, source, sender);
    const sent = postWords(store, engine, target.id, text, identity.author, false, {
      agent_id: recipient.id,
      trigger: "a2a",
      reply_to: null,
      origin: {
        kind: "agent",
        id: sender.id,
        name: identity.name,
        thread_id: source.id,
        run_id: parent.id,
        session_followup: true,
        ...(ctx.sessionFollowup?.reply ? { session_reply_requested: true as const } : {}),
      },
      depth: parent.depth + 1,
    });
    store.idempotency.put(key, "threads.send", sent);
    return sent;
  });
}
