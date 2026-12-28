// alarm: an agent shows words on the owner's phone and computer, now or at the time they asked for.
import { AlarmOn } from "@apx/protocol";
import { z } from "zod";
import { defineTool, type Tool } from "./types.ts";

export function alarmTools(): Tool[] {
  return [
    defineTool({
      name: "alarm",
      description:
        'Show a notice on the owner\'s phone and computer, with one short sound: "remind me in 10 minutes", "tell me when it ends", "send it to my phone". in_minutes or at (ISO with offset) for later; neither shows it now. insist: it goes on sounding until they stop it, only when they ask for an alarm or to be woken. on: all unless they name a device. Never now on your own for ordinary news (that is notify_owner). list shows those waiting, cancel calls one off or stops it by id. To check or do something at that time, use chat_followup instead.',
      args: z.object({
        action: z.enum(["set", "list", "cancel"]).default("set"),
        text: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .optional()
          .describe("The words of the notice, in their language: what they need to know"),
        in_minutes: z
          .number()
          .min(0)
          .max(366 * 24 * 60)
          .optional(),
        at: z.iso.datetime({ offset: true }).optional(),
        on: AlarmOn.optional(),
        insist: z.boolean().optional().describe("Sounds until stopped: only for an alarm they asked for as one"),
        id: z.string().max(64).optional(),
      }),
      // It only ever reaches the owner's own devices, with a few words of text.
      effect: "local",
      deadlineMs: 5_000,
      title: (a) =>
        a.action === "list"
          ? "Looked at your alarms"
          : a.action === "cancel"
            ? "Called off an alarm"
            : a.insist
              ? "Set an alarm"
              : "Set a notice",
      async run(a, ctx) {
        if (a.action === "list") return JSON.stringify(await ctx.call("alarms.list", {}));
        if (a.action === "cancel") {
          if (!a.id) throw new Error("say which one: list them and pass its id");
          await ctx.call("alarms.dismiss", { id: a.id });
          return "Called off.";
        }
        if (!a.text) throw new Error("say what the notice tells them (text)");
        const at = a.at ?? (a.in_minutes ? new Date(Date.now() + a.in_minutes * 60_000).toISOString() : undefined);
        const alarm = await ctx.call("alarms.set", {
          text: a.text,
          ...(at ? { at } : {}),
          on: a.on ?? "all",
          insist: a.insist ?? false,
        });
        if (alarm.state === "rung")
          return a.insist ? `Ringing now until they stop it (id ${alarm.id}).` : "Shown, with one short sound.";
        if (alarm.state === "missed") return "It is the owner's quiet hours: left in their notices without a sound.";
        return `Set for ${alarm.at} (id ${alarm.id}). ${a.insist ? "It rings until they stop it" : "It shows by itself"}; you do not come back for it.`;
      },
    }),
  ];
}
