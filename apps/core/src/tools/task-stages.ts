// How agents keep a task's stages: arguments of task_create and task_update (DECISIONS.md#d-326).
import { TaskIcon, type TaskStage } from "@apx/protocol";
import { z } from "zod";
import { ownerAsksToGoOn } from "../domain/owner-asks.ts";
import { worksForOwner } from "../domain/owner-work.ts";
import type { Store } from "../domain/store.ts";
import type { CheckContext, ToolContext } from "./types.ts";

const LINK_KINDS = ["thread", "message", "media", "routine", "url"] as const;

export const newStagesArg = z
  .array(z.string().trim().min(1).max(120))
  .max(20)
  .optional()
  .describe("its first stages, in order: short results, not steps");

export const stageArgs = {
  summary: z.string().trim().max(300).optional().describe("where it stands and what is missing, for the owner"),
  icon: TaskIcon.optional(),
  look_at: z.string().max(40).optional().describe("task with until: when to look again"),
  news: z.string().trim().min(1).max(600).optional().describe("task with until: what changed, for the owner"),
  paused: z.boolean().optional().describe("when the owner asks to stop it, or to let it go on"),
  stages: z
    .array(
      z.object({
        stage: z.string().max(120).optional().describe("id or exact title; none: a new one"),
        title: z.string().trim().min(1).max(120).optional(),
        state: z.enum(["pending", "doing", "done"]).optional(),
        note: z.string().trim().max(300).optional().describe("what came out or is missing"),
        evidence: z
          .array(z.object({ kind: z.enum(LINK_KINDS), ref: z.string().max(2000), label: z.string().max(80) }))
          .max(5)
          .optional()
          .describe("ref: the id, or the page's address"),
        after: z.string().max(120).optional().describe('a stage, or "start"'),
        remove: z.literal(true).optional(),
      }),
    )
    .max(40)
    .optional()
    .describe("only the ones that change"),
};

/** What marking a stage done says while others are left. */
export const STAGE_ENDS =
  " If a stage just ended and the next one is real work, end this turn now with what it needs to know: APX opens it in a clean chat.";

type Kept = { [K in keyof typeof stageArgs]?: z.output<(typeof stageArgs)[K]> };

const STATE: Record<TaskStage["state"], string> = { pending: "to do", doing: "under way", done: "done" };

/**
 * A call that lets a stopped task go on with no such ask of the owner's in this turn: it waits on a card, whatever the
 * agent's mode, and their yes is what lets it (DECISIONS.md#d-326). Who does not work for them gets no card: refused.
 */
export const goesOnUnasked = (store: Store, a: { task: string; paused?: boolean | undefined }, ctx?: CheckContext) =>
  a.paused === false &&
  Boolean(ctx?.run && store.tasks.get(a.task)?.paused_at) &&
  worksForOwner(store, ctx?.thread as CheckContext["thread"]) &&
  !ownerAsksToGoOn(store, { run_id: ctx?.run?.id ?? "", thread_id: ctx?.thread.id ?? "" });

/** Writes what was given of the stages, the summary, the icon and the pause; undefined when none was. */
export async function keepStages(
  ctx: ToolContext,
  { task, ...a }: Kept & { task: string },
): Promise<string | undefined> {
  // Their yes on the card is their own act; without a card the call answers for itself.
  const hold = a.paused === false && ctx.callAsOwner ? ctx.callAsOwner : ctx.call;
  const told =
    a.paused === undefined
      ? undefined
      : await hold("tasks.pause", { task, paused: a.paused }).then(() =>
          a.paused ? "stopped: nothing starts on it until the owner says so." : "it goes on.",
        );
  if ([a.summary, a.icon, a.look_at, a.news].every((v) => v === undefined) && !a.stages?.length) return told;
  const { task: now, stages } = await ctx.call("tasks.stages", {
    task,
    summary: a.summary,
    icon: a.icon,
    look_at: a.look_at,
    news: a.news,
    stages: a.stages?.map(({ stage, ...s }) => ({ ...s, ...(stage ? { id: stage } : {}) })),
  });
  const kept = stages.length
    ? `kept. Stages now:\n${stages.map((s) => `- ${s.title} (${s.id}, ${STATE[s.state]})`).join("\n")}`
    : "kept.";
  const back = a.look_at && now.look_at ? `APX brings you back at ${now.look_at}: end this turn.` : "";
  const ended = !back && a.stages?.some((s) => s.state === "done") && stages.some((s) => s.state !== "done");
  return [told, kept, ended ? STAGE_ENDS.trim() : "", back].filter(Boolean).join("\n");
}
