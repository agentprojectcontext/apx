// What comes back from work that left a chat for the owner: the first result of a session of theirs (a task's end is
// told by home-news.ts). A notice in the opener's words, sent on to the owner's chat app, and no turn there: nothing
// waits for it and nothing starts from it (DECISIONS.md#d-322).
import { postAgentWords } from "../domain/agent-words.ts";
import { ownerIdentity } from "../domain/owner.ts";
import { isOwnersSession } from "../domain/owner-work.ts";
import { type RunRecord, TERMINAL } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { engineLabel } from "../harness/labels.ts";
import { fromTeam } from "../tools/result.ts";
import { endedAs, failedSteps, reportCard, resultOf } from "./delegation.ts";
import type { NotifyOwner } from "./discovery-deliver.ts";

/** How much of the answer the notice carries: enough to read on a phone, the rest is in the session. */
const TOLD_CHARS = 600;

export const excerpt = (text: string) => {
  const t = text.trim();
  return t.length > TOLD_CHARS ? `${t.slice(0, TOLD_CHARS - 1)}…` : t;
};
export const oneLine = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The first turn of an owner's session ended: the chat that opened it is told how it went, once. Its later turns are
 * the owner's and tell no one; a canceled one is the owner's decision and tells no one either.
 */
export function reportSession(store: Store, run: RunRecord, notify?: NotifyOwner): string | undefined {
  // The brief's turn: an agent's tool started it (its caller is on record), or the owner's answer on a card did.
  const origin = run.input?.origin;
  const brief = origin?.kind === "agent" && origin.owner_session ? origin : undefined;
  if (!TERMINAL.has(run.state) || run.state === "canceled" || !(run.parent_run_id || brief)) return undefined;
  if (!isOwnersSession(store, run.thread_id)) return undefined;
  const context = store.threads.context(run.thread_id);
  const session = store.threads.get(run.thread_id);
  const opener = context.opened_for_owner ? store.threads.get(context.opened_for_owner) : undefined;
  const teller = store.runs.get(run.parent_run_id ?? "")?.agent_id ?? brief?.id ?? opener?.agent_ids[0];
  if (context.result_told || !session || !opener || !teller || !store.agents.get(teller)) return undefined;
  const who = session.engine
    ? engineLabel(store, session.engine)
    : (store.agents.get(run.agent_id)?.name ?? run.agent_id);
  const { answer, outcome } = resultOf(store, run);
  const en = ownerIdentity(store).language === "en";
  const title = session.title;
  const ended = endedAs(run);
  const ok = run.state === "completed";
  const why = oneLine(run.error ?? answer, 300);
  const cut = ended === "out_of_steps" || ended === "out_of_time";
  const limit = ended === "out_of_steps" ? (en ? "steps" : "pasos") : en ? "time" : "tiempo";
  const line = cut
    ? en
      ? `${who} ran out of ${limit} on the first part of "${title}". It goes on in its session.`
      : `${who} se quedó sin ${limit} en la primera parte de «${title}». Sigue en su sesión.`
    : ok
      ? en
        ? `${who} finished the first part of "${title}". It goes on in its session.`
        : `${who} terminó la primera parte de «${title}». Sigue en su sesión.`
      : en
        ? `${who} could not finish "${title}": ${why}`
        : `${who} no pudo terminar «${title}»: ${why}`;
  const card = reportCard(
    {
      type: "subthread",
      thread_id: session.id,
      agent_id: run.agent_id,
      title,
      state: run.state,
      ...(session.engine ? { engine: session.engine } : {}),
    },
    run,
    answer,
    outcome,
    failedSteps(store, run),
  );
  const text = ok && answer.trim() ? `${line}\n\n${excerpt(answer)}` : line;
  const messageId = store.tx(() => {
    const id = postAgentWords(store, {
      thread_id: opener.id,
      agent_id: teller,
      text,
      parts: [{ type: "text", text: line }, card],
      // The session's answer is another's words: kept as team content in the note, never as this agent's own.
      note: `<system_note>\nThe session ${session.id} "${oneLine(title, 120)}" you opened for the owner ended its first turn (${ended}). It goes on there; nothing is expected of you here.\n${fromTeam("session_result", { from: who, session: session.id, state: ended }, excerpt(answer))}\n</system_note>`,
      said: line,
      unread: true,
    });
    store.threads.mergeContext(session.id, { result_told: true });
    return id;
  });
  notify?.({ text }, opener.id, messageId);
  return messageId;
}

const TASK_ID = /\btask_[a-f0-9]{16}\b/g;

/** Task ids in the closer's words read as the task's name: a link in the chat, the name in quotes elsewhere. */
export function nameTasks(store: Store, text: string, link: boolean): string {
  return text.replace(TASK_ID, (id) => {
    const named = store.tasks.get(id);
    if (!named) return id;
    const title = oneLine(named.title, 120);
    return link ? `[${title}](apx:tasks/${id})` : `«${title}»`;
  });
}
