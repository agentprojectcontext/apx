// Whether the last answer in a contact's (or a room's) chat failed and nobody has answered since: what the core checks
// before trying again, and what the panel and the phone offer to do about it under the last message.
import type { Message, Part, Run } from "./domain.ts";

type Said = Pick<Message, "id" | "author" | "parts">;
type FailedNotice = Extract<Part, { type: "notice" }>;

const FAILED: ReadonlySet<string> = new Set(["run.failed", "run.noModel"]);

/** The failed answer nobody made up for, with what the turn said about it; nothing when it was answered or is under way. */
export function failedAnswer(messages: readonly Said[]): { message_id: string; notice: FailedNotice } | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.author.kind === "person" || m.author.kind === "system") continue;
    if (m.author.kind !== "agent" || answersThem(m)) return undefined;
    const notice = m.parts.find((p): p is FailedNotice => p.type === "notice" && FAILED.has(p.code));
    return notice && { message_id: m.id, notice };
  }
  return undefined;
}

const SENT: ReadonlySet<string> = new Set(["text", "image", "file", "audio"]);

/** Whether these words went out to the other side: the owner's own, or an agent's. */
export const answersThem = (m: Pick<Message, "author" | "parts">): boolean =>
  m.author.kind === "user"
    ? Boolean(m.author.direct)
    : m.author.kind === "agent" && m.parts.some((p) => SENT.has(p.type) && (p.type !== "text" || p.text.trim() !== ""));

/** A chat with a contact or a room, not the owner's own on a channel. */
export const withOthers = (thread: { channel?: { person_id?: string | undefined } | undefined }): boolean =>
  Boolean(thread.channel) && thread.channel?.person_id !== "owner";

/** A turn a provider's limit stopped is picked back up when it lifts, unless that is more than this after it stopped. */
export const LIMIT_RESUME_WITHIN_MS = 24 * 3600_000;

/** Whether the agent answers this one by itself once the limit that stopped it lifts. */
export function answersAlone(run: Pick<Run, "end_reason" | "ended_at"> & { resets_at?: string | undefined }): boolean {
  if (run.end_reason !== "provider_limit" || !run.ended_at) return false;
  return !run.resets_at || Date.parse(run.resets_at) - Date.parse(run.ended_at) < LIMIT_RESUME_WITHIN_MS;
}
