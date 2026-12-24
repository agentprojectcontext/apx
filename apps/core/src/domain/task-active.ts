// Dates of a task that follows something for days (DECISIONS.md#d-335): it always has an end, a month away at most.
import type { Task } from "@apx/protocol";
import { badRequest, unauthorized } from "../errors.ts";
import { dueOf } from "./tasks.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** The furthest its end may be from now: the longest month. */
const MAX_ACTIVE_MS = 31 * DAY;
/** The soonest its agent may come back by itself. */
const LOOK_AT_LEAST_MS = 15 * MIN;
/** The chain of turns behind one of a task's: a month of looks, several a day. */
export const MAX_STAGES_BACK = 1000;

/**
 * The end asked for a task. `owner`: they asked for it, so it may be pushed back or be now (it ends with its summary);
 * its agent alone may only bring it closer.
 */
export function activeUntil(
  text: string | null,
  o: { owner: boolean; cur?: string | undefined; now?: Date },
): string | null {
  const now = (o.now ?? new Date()).getTime();
  const until = dueOf(text);
  if (!until) {
    if (!o.owner && o.cur) throw unauthorized("active_until: only the owner takes its end away");
    return null;
  }
  const at = Date.parse(until);
  if (at > now + MAX_ACTIVE_MS + MIN) throw badRequest("active_until: a month from now at most");
  if (o.owner) return at <= now ? new Date(now).toISOString() : until;
  if (at <= now) throw badRequest("active_until: that is past; to end it now, close it");
  if (o.cur && until > o.cur)
    throw unauthorized(
      "active_until: only the owner makes it last longer: from its menu, or asking you in a turn with nothing read from outside",
    );
  return until;
}

/** The end of a proposal the owner accepts late: as long as it was going to last, from now. */
export function untilOnAccept(task: Pick<Task, "active_until" | "created_at">, now = Date.now()): string | undefined {
  if (!task.active_until || Date.parse(task.active_until) > now) return undefined;
  const lasted = Date.parse(task.active_until) - Date.parse(task.created_at);
  return new Date(now + Math.min(Math.max(lasted, DAY), MAX_ACTIVE_MS)).toISOString();
}

/** When its agent looks again, kept between the soonest it may and the task's end. */
export function lookAt(task: Pick<Task, "active_until">, text: string, now = new Date()): string {
  if (!task.active_until) throw badRequest("look_at: only for a task with an end date (until)");
  const asked = Date.parse(dueOf(text) ?? "");
  const at = Math.max(asked, now.getTime() + LOOK_AT_LEAST_MS);
  return new Date(Math.min(at, Date.parse(task.active_until))).toISOString();
}
