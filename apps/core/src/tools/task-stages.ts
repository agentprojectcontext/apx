// How agents keep a task's stages: arguments of task_create and task_update (DECISIONS.md#d-323).
import { TaskIcon, type TaskStage } from "@apx/protocol";
import { z } from "zod";
import type { ToolContext } from "./types.ts";

const LINK_KINDS = ["thread", "message", "media", "routine", "url"] as const;

export const newStagesArg = z
  .array(z.string().trim().min(1).max(120))
  .max(20)
  .optional()
  .describe("its first stages, in order: short results, not steps");

export const stageArgs = {
  summary: z.string().trim().max(300).optional().describe("where it stands and what is missing, for the owner"),
  icon: TaskIcon.optional(),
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

type Kept = { [K in keyof typeof stageArgs]?: z.output<(typeof stageArgs)[K]> };

const STATE: Record<TaskStage["state"], string> = { pending: "to do", doing: "under way", done: "done" };

/** Writes what was given of the stages, the summary, the icon and the pause; undefined when none was. */
export async function keepStages(
  ctx: ToolContext,
  { task, ...a }: Kept & { task: string },
): Promise<string | undefined> {
  const told =
    a.paused === undefined
      ? undefined
      : await ctx
          .call("tasks.pause", { task, paused: a.paused })
          .then(() => (a.paused ? "stopped: nothing starts on it until the owner says so." : "it goes on."));
  if (a.summary === undefined && a.icon === undefined && !a.stages?.length) return told;
  const { stages } = await ctx.call("tasks.stages", {
    task,
    summary: a.summary,
    icon: a.icon,
    stages: a.stages?.map(({ stage, ...s }) => ({ ...s, ...(stage ? { id: stage } : {}) })),
  });
  const kept = stages.length
    ? `kept. Stages now:\n${stages.map((s) => `- ${s.title} (${s.id}, ${STATE[s.state]})`).join("\n")}`
    : "kept.";
  return [told, kept].filter(Boolean).join("\n");
}
