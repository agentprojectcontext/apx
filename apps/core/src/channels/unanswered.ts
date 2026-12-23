// Answers to a contact or a room that failed: the owner hears it once per chat, in their language, and only their tap
// tries again. The notice leaves once somebody answers.
import { noticeText, type Thread } from "@apx/protocol";
import { failedAnswer } from "@apx/protocol/unanswered";
import { answersPerson, noLongerAnswered } from "../domain/others.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import { endNotice } from "../domain/run-failure.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import type { AdmitFn } from "../engine/engine.ts";
import { conflict, notFound } from "../errors.ts";
import type { TellOwner } from "./owner-notices.ts";
import { channelTexts } from "./texts.ts";

const refOf = (threadId: string) => `unanswered:${threadId}`;

export function createUnanswered(deps: {
  store: Store;
  tell: TellOwner;
  /** Whether nothing may go out in this chat: its person is blocked. */
  silenced(thread: Thread): boolean;
}) {
  const { store } = deps;

  /** Why a turn failed, in the owner's language; nothing when it is no known kind (the raw error is never shown). */
  function reason(run: RunRecord): string | undefined {
    const notice = endNotice(run, ownerTimeZone(store));
    if (!notice || (notice.code === "run.failed" && !notice.vars?.variant)) return undefined;
    return noticeText({ text: "", ...notice }, store.settings.get("owner_language") === "en" ? "en" : "es");
  }

  /** Whether they were already told of the turn before this one failing, and have not written since. */
  function heardAlready(run: RunRecord): boolean {
    const [, before] = store.runs.list(run.thread_id, 2);
    if (before?.state !== "failed" || !before.ended_at) return false;
    const last = store.messages.list(run.thread_id, 40).findLast((m) => m.author.kind === "person");
    return !last || last.created_at < before.ended_at;
  }

  return {
    reason,

    /** The turn failed with nothing to send: the owner is told. True when the contact heard it already. */
    failed(run: RunRecord, who: { name: string } | { room: string }): boolean {
      const texts = channelTexts(store);
      const why = reason(run) ?? "";
      const text = "room" in who ? texts.roomFailed(who.room, why) : texts.contactFailedOwner(who.name, why);
      const title = "room" in who ? who.room : who.name;
      deps.tell({ text }, { level: "error", title, thread_id: run.thread_id, ref: refOf(run.thread_id), quiet: true });
      return heardAlready(run);
    },

    /** Somebody answered in this chat. */
    settled(threadId: string): void {
      store.notifications.resolve("channel", refOf(threadId));
    },

    /** The owner asked for the failed answer again: one more turn on the same message. Returns its run. */
    again(threadId: string, admit: AdmitFn): string {
      const thread = store.threads.get(threadId);
      if (!thread) throw notFound(`thread ${threadId}`);
      const run = store.runs.list(threadId, 1)[0];
      const input = run?.input;
      if (!run || !input || run.state !== "failed" || !failedAnswer(store.messages.list(threadId, 60)))
        throw conflict("There is nothing left to answer in this chat");
      if (deps.silenced(thread)) throw conflict("They are blocked: let them in again to answer them");
      const channel = thread.channel;
      if (!channel || noLongerAnswered(store, run) || !answersHere(store, thread))
        throw conflict("Only you are answered on this account now: write to them yourself");
      return admit({
        thread_id: threadId,
        agent_id: thread.agent_ids[0] ?? run.agent_id,
        trigger: run.trigger,
        origin: input.origin,
        text: input.text,
        ...(input.attachments ? { attachments: input.attachments } : {}),
        reply_to: input.reply_to ?? { channel: channel.id, conversation: channel.conversation },
      }).id;
    },
  };
}

/** Rooms are settled by noLongerAnswered; a contact's chat by who their account answers. */
const answersHere = (store: Store, thread: Thread): boolean =>
  Boolean(store.threads.context(thread.id).room) ||
  !thread.channel ||
  answersPerson(store, thread.channel.id, thread.channel.person_id);
