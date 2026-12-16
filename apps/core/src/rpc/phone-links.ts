import type { createPhoneLinks } from "../account/phone-links.ts";
import { unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";

function owner(ctx: CallContext) {
  if (
    !ctx.local ||
    ctx.actor !== "human" ||
    ctx.device ||
    ctx.agent ||
    ctx.client ||
    ctx.channel ||
    ctx.transport !== "http"
  )
    throw unauthorized("local_owner_required");
}
export function phoneLinkHandlers(links: ReturnType<typeof createPhoneLinks>) {
  return {
    "devices.link_state": (_, ctx) => {
      owner(ctx);
      return links.state();
    },
    "devices.link_window": async ({ enabled }, ctx) => {
      owner(ctx);
      await links.configure(enabled);
      return { ok: true as const };
    },
    "devices.link_decide": ({ id, approve }, ctx) => {
      owner(ctx);
      links.decide(id, approve);
      return { ok: true as const };
    },
    "devices.link_request": ({ instance, proof }) => links.request(instance, proof),
    "devices.link_status": ({ id, secret, device_hash }) => links.status(id, secret, device_hash),
    "devices.link_finish": ({ id, action, secret, device_hash }) => links.finish(id, action, secret, device_hash),
  } satisfies Partial<Handlers>;
}
