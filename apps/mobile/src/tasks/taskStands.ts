// Synced from apps/web/src/tasks/taskStands.ts by scripts/sync-design-assets.mjs.
// How a task stands and what the owner can do to it now. Pure, so the panel and the phone say and offer the same
// (DECISIONS.md#d-355).
import { restOf } from "../../../../packages/protocol/src/task-talk.ts";
import { agentKeeps } from "./taskLists.ts";

type Entry = Omit<Parameters<typeof agentKeeps>[0], "title" | "activity_at"> & {
  title: string;
  activity_at: string;
  status: string;
  awaits_owner: boolean;
  start_at?: string | undefined;
  active_until?: string | undefined;
  look_at?: string | undefined;
  reviewer?: string | undefined;
  proposal_intent?: string | undefined;
  owed_by?: string | undefined;
  person_id?: string | undefined;
};

const line = (text: string | undefined) => text?.replace(/\s+/g, " ").trim() ?? "";

/** Where a task is, in a line: what its agent last said, else what it is for. */
export const standing = (task: Pick<Entry, "summary" | "goal" | "description">): string =>
  line(task.summary) || line(task.goal) || line(task.description);

/** Whether it is following something until a date (DECISIONS.md#d-335). */
export const activeNow = <T extends Pick<Entry, "state" | "active_until" | "paused_at" | "status">>(
  task: T,
): task is T & { active_until: string } =>
  task.state === "open" && Boolean(task.active_until) && !task.paused_at && task.status !== "review";

/** Delivered, and the owner is who says it is done. */
export const toApprove = (task: Pick<Entry, "state" | "proposed" | "reviewer" | "status">): boolean =>
  task.state === "open" && !task.proposed && !task.reviewer && task.status === "review";

/** When it looks again by itself: not while it waits for the owner, nor a time already past. */
export const looksAgain = (
  task: Pick<Entry, "state" | "active_until" | "paused_at" | "status" | "view" | "look_at">,
  now = Date.now(),
): string | undefined =>
  activeNow(task) &&
  task.view !== "waiting" &&
  task.look_at &&
  task.look_at < task.active_until &&
  Date.parse(task.look_at) > now
    ? task.look_at
    : undefined;

const DAY = 86_400_000;
/** A week more than its end now, a month from today at most; undefined when it already lasts that long. */
export function weekMore(until: string, now = Date.now()): string | undefined {
  const more = Math.min(Math.max(Date.parse(until), now) + 7 * DAY, now + 31 * DAY);
  return more - Date.parse(until) < DAY ? undefined : new Date(more).toISOString();
}

/** What someone asked the owner on a channel, that nobody took up yet: it is not the owner's to "do", but to give out. */
export const askedByPerson = (
  task: Pick<Entry, "state" | "proposed" | "kind" | "owed_by" | "person_id" | "assignee">,
): boolean =>
  task.state === "open" &&
  !task.proposed &&
  task.kind === "commitment" &&
  task.owed_by === "owner" &&
  Boolean(task.person_id) &&
  !task.assignee;

type Tone = "neutral" | "brand" | "violet" | "info" | "warning";
export type StandName =
  | "expired"
  | "dropped"
  | "done"
  | "proposed"
  | "pending"
  | "stopped"
  | "later"
  | "unbegun"
  | "toReview"
  | "waiting"
  | "review"
  | "until"
  | "doing";

const TONE: Partial<Record<StandName, Tone>> = {
  done: "brand",
  proposed: "violet",
  toReview: "violet",
  waiting: "warning",
  review: "violet",
  until: "brand",
  doing: "info",
};

function nameOf(task: Entry): StandName {
  if (task.state === "dropped") return task.outcome === "expired" ? "expired" : "dropped";
  if (task.state !== "open") return "done";
  if (task.proposed) return "proposed";
  if (!agentKeeps(task)) return "pending";
  const rest = restOf(task);
  if (rest) return rest === "left" ? "stopped" : rest;
  if (toApprove(task) && !task.awaits_owner) return "toReview";
  if (task.view === "waiting") return "waiting";
  if (task.status === "review") return "review";
  return activeNow(task) ? "until" : "doing";
}

/** How a task stands, always said and in the same words wherever it shows. */
export function standsAs(task: Entry): { stand: StandName; tone: Tone } {
  const stand = nameOf(task);
  return { stand, tone: TONE[stand] ?? "neutral" };
}

export type ActName =
  | "reopen"
  | "accept"
  | "keepIdea"
  | "start"
  | "startNow"
  | "resume"
  | "stop"
  | "approve"
  | "notWaiting"
  | "weekMore"
  | "endNow"
  | "markDone"
  | "did"
  | "kept"
  | "missed"
  | "release"
  | "drop";
/** `leads`: the step it asks for now, shown filled; the rest are there when wanted. */
export type Act = { act: ActName; leads?: true };

const lead = (act: ActName): Act => ({ act, leads: true });
const also = (...acts: ActName[]): Act[] => acts.map((act) => ({ act }));

/**
 * What the owner can do to a task now, the likeliest first: that one is its button wherever the task shows, and all of
 * them open from its state.
 */
export function actsOf(task: Entry): Act[] {
  if (task.state !== "open") return also("reopen");
  if (task.proposed) return [lead(task.proposal_intent === "capture" ? "keepIdea" : "accept"), ...also("drop")];
  if (task.kind === "commitment")
    return askedByPerson(task)
      ? [lead("start"), ...also("kept", "missed", "release")]
      : [lead("kept"), ...also("missed", "release")];
  if (!agentKeeps(task))
    return task.kind === "errand" ? [lead("did"), ...also("drop")] : [lead("start"), ...also("markDone", "drop")];
  const rest = restOf(task);
  if (rest)
    return [lead(rest === "later" ? "startNow" : rest === "unbegun" ? "start" : "resume"), ...also("markDone", "drop")];
  const approve = toApprove(task);
  const until = activeNow(task) ? task.active_until : undefined;
  return [
    ...(approve ? [lead("approve")] : []),
    ...also("stop"),
    ...(task.awaits_owner ? also("notWaiting") : []),
    ...(until ? [...(weekMore(until) ? also("weekMore") : []), ...also("endNow")] : approve ? [] : also("markDone")),
    ...also("drop"),
  ];
}
