// A delegated session the owner makes theirs (DECISIONS.md#d-322). Its own file, so only the chat's banner and the
// row menu load it.
import type { Thread } from "@apx/protocol";
import { ApxError, secureRequestKey } from "@apx/protocol/client";
import { type MessageKey, t } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { client } from "./client.ts";
import { notify } from "./notices.ts";
import { data } from "./state.ts";

/** Why the core refused, when it said; any other failure is "other". */
type PromoteRefusal = "not_delegated" | "record" | "outside" | "busy" | "agent_inactive" | "project_moving" | "other";

/** The line each refusal shows (threads pack). */
const PROMOTE_REFUSED: Record<PromoteRefusal, MessageKey> = {
  not_delegated: "thread.promote.notDelegated",
  record: "thread.promote.record",
  outside: "thread.promote.outside",
  busy: "thread.promote.busy",
  agent_inactive: "thread.promote.agentInactive",
  project_moving: "thread.promote.projectMoving",
  other: "thread.promote.failed",
};

// One key per session until the core answers: a retry after a lost answer, from the banner or the menu, is the same
// attempt.
const attempts = new Map<string, string>();

/** Makes a delegated session the owner's; the new session and the moved one are in the list at once. */
async function promoteSession(
  id: string,
): Promise<{ ok: true; thread: Thread } | { ok: false; reason: PromoteRefusal }> {
  const key = attempts.get(id) ?? secureRequestKey();
  attempts.set(id, key);
  try {
    const made = await client.call("sessions.promote", { thread: id }, key);
    attempts.delete(id);
    data.set((s) => {
      const source = s.threads[id];
      const parent = source?.parent_id;
      return {
        threads: {
          ...s.threads,
          [made.id]: made,
          ...(source ? { [id]: { ...source, moved_to: made.id, archived: true } } : {}),
        },
        // Its caller's count of delegated chats no longer has it.
        ...(parent && s.delegated[parent] ? { delegated: { ...s.delegated, [parent]: s.delegated[parent] - 1 } } : {}),
      };
    });
    return { ok: true, thread: made };
  } catch (e) {
    if (e instanceof ApxError) attempts.delete(id);
    const said = e instanceof ApxError ? (e.detail as { reason?: unknown } | undefined)?.reason : undefined;
    const reason =
      typeof said === "string" && Object.hasOwn(PROMOTE_REFUSED, said) ? (said as PromoteRefusal) : "other";
    return { ok: false, reason };
  }
}

/** "Make it my session" from the banner or the menu: the new session opens; a refusal says why, in one line. */
export async function makeMySession(id: string): Promise<void> {
  const r = await promoteSession(id);
  if (r.ok) go.inboxThread(r.thread.id);
  else if (r.reason === "other" && data.get().threads[id]?.former) notify(t("thread.former.failed"));
  else notify(t(PROMOTE_REFUSED[r.reason]));
}

/** A delegated session from the chat that asked for it: where it goes on if the owner made it theirs, else beside. */
export function openSubthread(id: string): void {
  const moved = data.get().threads[id]?.moved_to;
  if (moved) go.inboxThread(moved);
  else go.subthread(id);
}
