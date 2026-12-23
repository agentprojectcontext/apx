import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { Device } from "./device-methods.ts";
import { phoneHex } from "./phone-link.ts";

const key = () => z.string().regex(phoneHex);
const signature = () => z.string().min(8).max(100);
const local = { access: "human", local: true, replay: false } as const;
const remote = { open: true, replay: false } as const;
const ok = () => z.object({ ok: z.literal(true) });
export const phoneLinkMethods = {
  "devices.link_state": deferMethod({
    ...local,
    effect: false,
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        origin: z.string().nullable(),
        signed_in: z.boolean(),
        until: z.number().nullable(),
        requests: z.array(
          z.object({
            id: key(),
            phrase: z.string(),
            /** Typed on the phone by the person at this computer. */
            code: z.string().regex(/^[0-9]{6}$/),
            until: z.number(),
            approved: z.boolean(),
          }),
        ),
      }),
  }),
  "devices.link_window": deferMethod({
    ...local,
    effect: true,
    params: () => z.object({ enabled: z.boolean() }).strict(),
    result: ok,
  }),
  "devices.link_decide": deferMethod({
    ...local,
    effect: true,
    params: () => z.object({ id: key(), approve: z.boolean() }).strict(),
    result: ok,
  }),
  "devices.link_request": deferMethod({
    ...remote,
    effect: true,
    params: () => z.object({ instance: key(), proof: key() }).strict(),
    result: () =>
      z.object({ id: key(), until: z.number(), public_key: z.string().length(124), signature: signature() }),
  }),
  "devices.link_status": deferMethod({
    ...remote,
    effect: false,
    params: () => z.object({ id: key(), secret: key(), device_hash: key() }).strict(),
    result: () =>
      z.union([
        z.object({ state: z.enum(["waiting", "closed"]) }),
        z.object({ state: z.literal("approved"), signature: signature() }),
      ]),
  }),
  "devices.link_finish": deferMethod({
    ...remote,
    effect: true,
    params: () =>
      z.object({ id: key(), action: z.enum(["claim", "cancel"]), secret: key(), device_hash: key() }).strict(),
    result: () =>
      z.union([z.object({ canceled: z.literal(true) }), z.object({ device: Device, signature: signature() })]),
  }),
} as const;
