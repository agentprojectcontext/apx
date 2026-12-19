// A delegated session the owner makes theirs (DECISIONS.md#d-322).
import { randomUUID } from "expo-crypto";
import { type ApxClient, ApxError } from "../protocol";
import type { Thread } from "./useWorkspace";

/** Why the core refused, when it said; any other failure is `other`. */
export type PromoteRefusal =
  | "not_delegated"
  | "record"
  | "outside"
  | "busy"
  | "agent_inactive"
  | "project_moving"
  | "other";
const KNOWN = new Set<string>(["not_delegated", "record", "outside", "busy", "agent_inactive", "project_moving"]);

export type PromoteResult = { ok: true; thread: Thread } | { ok: false; reason: PromoteRefusal };

// One key per session until the core answers: a retry after a lost answer is the same attempt, even from another
// screen.
const attempts = new Map<string, string>();

/** Makes a delegated session the owner's; the result is the new session. */
export async function promoteSession(client: ApxClient, id: string): Promise<PromoteResult> {
  const key = attempts.get(id) ?? randomUUID();
  attempts.set(id, key);
  try {
    const made = await client.call("sessions.promote", { thread: id }, key);
    attempts.delete(id);
    return { ok: true, thread: made as Thread };
  } catch (error) {
    if (error instanceof ApxError) attempts.delete(id);
    const said = error instanceof ApxError ? (error.detail as { reason?: unknown } | undefined)?.reason : undefined;
    return { ok: false, reason: typeof said === "string" && KNOWN.has(said) ? (said as PromoteRefusal) : "other" };
  }
}
