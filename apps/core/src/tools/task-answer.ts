// task_update awaits_owner:false in a turn the owner wrote about that task: their own words are the answer it gets
// (DECISIONS.md#d-326).
import type { TaskWaiting } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import { untrusted } from "./result.ts";
import type { ToolContext } from "./types.ts";

const asks = (waiting: TaskWaiting[]): string => waiting.map((w) => `- ${w.text}`).join("\n");

/** What came of it, for the agent; undefined when there was nothing to hand over and the change goes on as any other. */
export async function answerWithTheirWords(store: Store, ctx: ToolContext, task: string): Promise<string | undefined> {
  const origin = store.runs.get(ctx.run.id)?.input?.origin;
  if (origin?.kind !== "user" || origin.about_task !== task) return undefined;
  const { passed, waiting, files, kept } = await ctx.call("tasks.answer", { task });
  if (passed !== undefined)
    return `the message that opened this turn went to the task exactly as written, and it goes on. Tell them so in a line; do not do its work here. What they wrote after it did not go.${
      files ? ` Their files did not go: add them now with task_update attachments ${JSON.stringify(files)}.` : ""
    }`;
  if (kept === "late")
    return `not passed on: the task began to wait for this after they wrote, so their words are not its answer. Tell them what it needs now.\n${untrusted("task", {}, asks(waiting))}`;
  const cards = waiting.filter((w) => w.kind !== "hold");
  if (kept === "held" && !cards.length)
    return "not passed on: the task is not to go on now (stopped, for later or with nobody on it). It keeps their words, and whoever works it reads them when it goes on. Tell them so; if their words say to go on, change that now.";
  if (!cards.length) return undefined;
  if (kept === "held")
    return `not passed on: the task is not to go on now (stopped, in review, for later or with nobody on it); it keeps their words, and its question stays. Tell them so; if their words say to go on, change that first and then do this again.\n${untrusted("task", {}, asks(cards))}`;
  return `not passed on: only the owner answers this, on the card in the task's own chat. Tell them so.\n${untrusted("task", {}, asks(cards))}`;
}
