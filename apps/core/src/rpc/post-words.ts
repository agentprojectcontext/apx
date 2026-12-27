// Words written into a chat: kept as a message, then heard by the turn working there or by a new one.
import { type Author, CHROME_VIA } from "@apx/protocol";
import { type Attachment, ownerOrigin, publicRun } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { acknowledgeTaskComment, answeredInChat } from "../domain/task-input-wait.ts";
import { previewOf } from "../domain/threads.ts";
import type { Admit, Engine } from "../engine/engine.ts";
import { hatInWords, noHatsHere } from "../engine/hats.ts";
import { badRequest } from "../errors.ts";

/** The owner's attachments as a run keeps them: files uploaded to this chat (or to none) that exist, each once. */
export function attachedFiles(store: Store, thread: string, ids: string[]): Attachment[] {
  return [...new Set(ids)].map((id) => {
    const m = store.media.get(id);
    // Not media APX made (it has a service) nor another chat's upload.
    if (!m || m.service || store.taskAttachments.pending(id) || (m.thread_id && m.thread_id !== thread))
      throw badRequest(`no attachment ${id}`);
    return { media_id: m.id, kind: m.kind, mime: m.mime, name: m.prompt ?? m.id };
  });
}

/** Words into a thread: the message, the preview, then the running turn (steer) or a new run. */
export function postWords(
  store: Store,
  engine: Engine,
  threadId: string,
  text: string,
  author: Author,
  steer: boolean,
  admit: Omit<Admit, "thread_id" | "text">,
  attachmentNotes?: string[],
) {
  const files = admit.attachments ?? [];
  const quiet = admit.origin.kind === "user";
  return store.tx(() => {
    const message = store.messages.add({
      thread_id: threadId,
      author,
      quiet,
      via:
        admit.origin?.kind === "channel"
          ? admit.origin.channel
          : admit.origin?.kind === "user" && admit.origin.via === "chrome"
            ? CHROME_VIA
            : undefined,
      parts: [
        { type: "text", text, ...(attachmentNotes?.length ? { attachment_notes: attachmentNotes } : {}) },
        ...files.map((f) =>
          f.kind === "image"
            ? ({ type: "image", media_id: f.media_id, mime: f.mime, alt: f.name } as const)
            : f.kind === "audio"
              ? ({ type: "audio", media_id: f.media_id, mime: f.mime } as const)
              : ({
                  type: "file",
                  media_id: f.media_id,
                  name: f.name,
                  mime: f.mime,
                  bytes: store.media.get(f.media_id)?.bytes ?? 0,
                } as const),
        ),
      ],
    });
    if (author.kind === "user" && admit.origin.kind === "user") {
      const released = acknowledgeTaskComment(store, threadId) ?? answeredInChat(store, threadId);
      if (released) engine.releaseTaskInputs(released);
    }
    store.threads.patch(threadId, { preview: previewOf(text), preview_by_owner: author.kind === "user" });
    // Words that change its hat start with that done, so they get a turn of their own (DECISIONS.md#d-322).
    const thread = store.threads.get(threadId);
    const names = Boolean(thread && ownerOrigin(admit.origin) && !noHatsHere(store, thread));
    const swaps = Boolean(names && thread && hatInWords(store, thread, text) !== undefined);
    // Attachments need a turn of their own: a steer only carries words.
    // The owner's words from the app show they wait until the turn takes them; a channel's are not shown so.
    const into =
      steer && !files.length && !swaps
        ? engine.steer(threadId, text, admit.origin?.kind === "user" ? message.id : undefined)
        : undefined;
    // As stored now: the engine may have marked it as waiting for the agent.
    const now = () => {
      const saved = store.messages.get(message.id) ?? message;
      if (quiet) store.messages.publishCreated(saved);
      return saved;
    };
    if (into) {
      store.runs.setReplyTo(into.id, store.threads.context(threadId).reply_to);
      return { message: now(), run: publicRun(into), steered: true };
    }
    const run = engine.admit({
      ...admit,
      names_hat: names,
      origin: ownerOrigin(admit.origin) ? { ...admit.origin, message_id: message.id } : admit.origin,
      thread_id: threadId,
      text,
    });
    return { message: now(), run: publicRun(run) };
  });
}
