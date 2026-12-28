// Alarms: words an agent (or the owner) has shown on the owner's phone, their computer or both, now or at a time. They
// sound once, like any notice; only one asked for as an alarm goes on until it is stopped (`insist`).
import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { schemaFields } from "./schema-fields.ts";

/** Where an alarm rings: every paired phone and the desktop app, or only one kind. */
export const AlarmOn = z.enum(["all", "phone", "computer"]);
export type AlarmOn = z.infer<typeof AlarmOn>;

export const Alarm = z.object(
  schemaFields({
    id: () => z.string(),
    text: () => z.string(),
    at: () => z.string(),
    on: () => AlarmOn,
    /** The chat it was asked in: tapping it opens it. */
    thread_id: () => z.string().optional(),
    /** The agent who set it, by name. */
    by: () => z.string().optional(),
    /** Goes on sounding until the owner stops it; without it, it sounds once. */
    insist: () => z.boolean().optional(),
    /** The owner did not ask for it: it stays silent in their quiet hours, so no device rings it by itself. */
    soft: () => z.boolean().optional(),
    /** `missed`: its time passed with APX off; it is told in the tray and never rings. */
    state: () => z.enum(["pending", "rung", "missed", "done"]),
    created_at: () => z.string(),
  }),
);
export type Alarm = z.infer<typeof Alarm>;

export const alarmMethods = {
  "alarms.set": deferMethod({
    params: () =>
      z
        .object({
          text: z.string().trim().min(1).max(500),
          /** When it rings; left out, now. */
          at: z.iso.datetime({ offset: true }).optional(),
          on: AlarmOn.default("all"),
          insist: z.boolean().default(false),
        })
        .strict(),
    result: () => Alarm,
    effect: true,
  }),
  /** The ones that have not rung yet, soonest first. */
  "alarms.list": deferMethod({
    params: () => z.object({}).strict(),
    result: () => z.object({ alarms: z.array(Alarm) }),
    effect: false,
  }),
  /** One still to ring is called off; one that rang stops ringing on every device. */
  "alarms.dismiss": deferMethod({
    params: () => z.object({ id: z.string().min(1).max(64) }).strict(),
    result: () => Alarm,
    effect: true,
  }),
} as const;
