import { ahead, sinceDay, untilDay } from "../format.ts";
import type { Task } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n/index.ts";
import type { TalkHint } from "./talkOf.ts";
import { type ActName, type StandName, standsAs } from "./taskStands.ts";

const WORD: Record<Exclude<StandName, "stopped" | "later" | "until">, Key> = {
  expired: "tkOutcomeExpired",
  dropped: "tkStateDropped",
  done: "tkAtDone",
  proposed: "tkProposed",
  pending: "tkAtPending",
  unbegun: "tkAtQueued",
  toReview: "tkToReview",
  waiting: "tkAwaitsYou",
  review: "tkInReview",
  doing: "tkAtWorking",
};

/** How a task stands, in words, with the color they carry. */
export function stateOf(task: Task): { word: string; tone: ReturnType<typeof standsAs>["tone"] } {
  const { stand, tone } = standsAs(task);
  if (stand === "stopped") {
    const { ago, day } = sinceDay(task.paused_at ?? task.activity_at);
    return {
      word: t(ago === "today" ? "tkStoppedToday" : ago === "yesterday" ? "tkStoppedYesterday" : "tkStoppedDay", {
        day,
      }),
      tone,
    };
  }
  if (stand === "later") return { word: t("tkStarts", { when: ahead(task.start_at) }), tone };
  if (stand === "until") return { word: t("tkUntil", { day: untilDay(task.active_until ?? "").day }), tone };
  return { word: t(WORD[stand]), tone };
}

/** What each thing done to a task is called. */
export const ACT_KEY: Record<ActName, Key> = {
  reopen: "tkReopen",
  accept: "tkAccept",
  keepIdea: "tkKeep",
  start: "tkStart",
  startNow: "tkStartNow",
  resume: "tkGoOn",
  stop: "tkStop",
  approve: "tkApprove",
  notWaiting: "tkNotWaiting",
  weekMore: "tkWeekMore",
  endNow: "tkEndNow",
  markDone: "tkFinish",
  did: "tkMarkDone",
  kept: "tkKept",
  missed: "tkMissed",
  release: "tkRelease",
  drop: "tkDrop",
};

/** What the box says before the owner writes. */
export const HINT_KEY: Record<TalkHint, Key> = {
  plain: "tkWriteTo",
  answer: "tkWriteAnswer",
  resume: "tkWriteResume",
  begin: "tkWriteBegin",
  rework: "tkWriteRework",
  ask: "tkWriteAsk",
  proposal: "tkWriteProposal",
  about: "tkWriteAbout",
};

/** What it waits on the owner for: the words that came with the latest "waits for you". */
export function waitingAsk(events: ReadonlyArray<{ data: Record<string, unknown> }> = []): string {
  const mark = events.findLast((e) => e.data.awaits_owner !== undefined);
  return mark?.data.awaits_owner === true && typeof mark.data.note === "string" ? mark.data.note.trim() : "";
}
