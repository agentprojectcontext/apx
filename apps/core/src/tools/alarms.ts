// alarm: an agent makes the owner's phone and computer ring, now or at the time they asked for.
import { AlarmOn } from "@apx/protocol";
import { z } from "zod";
import { defineTool, type Tool } from "./types.ts";

export function alarmTools(): Tool[] {
  return [
    defineTool({
      name: "alarm",
      description:
        'Make the owner\'s phone and computer ring with a notice: "remind me in 10 minutes", "wake me at 7", "alert me when it ends". in_minutes or at (ISO with offset) for later; neither rings now. on: all unless they name a device. Never ring now on your own for ordinary news (that is notify_owner). list shows those waiting, cancel calls one off by id. To check or do something at that time, use chat_followup instead.',
      args: z.object({
        action: z.enum(["set", "list", "cancel"]).default("set"),
        text: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("What they read when it rings, in their language, a few words"),
        in_minutes: z
          .number()
          .min(0)
          .max(366 * 24 * 60)
          .optional(),
        at: z.iso.datetime({ offset: true }).optional(),
        on: AlarmOn.optional(),
        id: z.string().max(64).optional(),
      }),
      // It only ever reaches the owner's own devices, with a few words of text.
      effect: "local",
      deadlineMs: 5_000,
      title: (a) =>
        a.action === "list" ? "Looked at your alarms" : a.action === "cancel" ? "Called off an alarm" : "Set an alarm",
      async run(a, ctx) {
        if (a.action === "list") return JSON.stringify(await ctx.call("alarms.list", {}));
        if (a.action === "cancel") {
          if (!a.id) throw new Error("say which one: list them and pass its id");
          await ctx.call("alarms.dismiss", { id: a.id });
          return "Called off.";
        }
        if (!a.text) throw new Error("say what they read when it rings (text)");
        const at = a.at ?? (a.in_minutes ? new Date(Date.now() + a.in_minutes * 60_000).toISOString() : undefined);
        const alarm = await ctx.call("alarms.set", { text: a.text, ...(at ? { at } : {}), on: a.on ?? "all" });
        if (alarm.state === "rung") return "Ringing now.";
        if (alarm.state === "missed") return "It is the owner's quiet hours: left in their notices without ringing.";
        return `Set for ${alarm.at} (id ${alarm.id}). It rings by itself; you do not come back for it.`;
      },
    }),
  ];
}
