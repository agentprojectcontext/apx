// The chat where the owner sets up how an account answers people, and the button that turns on what the agent proposed
// there. Only the owner's own session does either (DECISIONS.md#d-347).
import type { ChannelPlan, ChannelRooms } from "@apx/protocol";
import { withComments } from "@apx/protocol/comment-mode";
import type { AttentionOffers } from "../attention-offers.ts";
import { accountTitle } from "../channels/accounts.ts";
import type { Channels } from "../channels/manager.ts";
import { accountBase, planAt, setPlan } from "../domain/channel-plans.ts";
import { openSetupChat, setsUp } from "../domain/serving-agents.ts";
import type { Store } from "../domain/store.ts";
import { conflict, notFound, unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";

/** Its groups and channels answer only when called; one that is only read goes on so. */
const onlyCalled = (rooms: ChannelRooms, names: string[]): ChannelRooms => ({
  ...rooms,
  names,
  rooms: rooms.rooms.map((r) => (r.mode === "read" ? r : { ...r, mode: "mention" })),
});

type Does = ChannelPlan["does"][number];

export function channelSetupHandlers(
  store: Store,
  channels: Channels,
  offers: AttentionOffers,
): Pick<Handlers, "channels.setup" | "channels.setup.apply"> {
  const ownerOnly = (ctx: CallContext) => {
    if (ctx.agent || ctx.client || ctx.channel || ctx.flowEvent || ctx.extensionEvent)
      throw unauthorized("only the owner sets up how an account answers people");
  };
  const applying = new Set<string>();

  /** Allows one tool as the card showed it; what changed since, or is the owner's to decide, stays out. */
  async function turnOn(channel: string, d: Does): Promise<Does> {
    if (d.state !== "ready") return d;
    const holder = offers.holderOf({ channel });
    try {
      const o = (await offers.offers(holder, d.service)).tools.find((t) => t.tool === d.tool);
      if (!o?.suggested || o.seen !== d.seen) return { ...d, state: "look" };
      const { service, tool, seen, mode } = d;
      await offers.allow(holder, { service, tool, seen, choice: { ...o.suggested, mode } });
      return { ...d, state: "on" };
    } catch {
      // Whatever kept it out, the owner sees which one and allows it by hand.
      return { ...d, state: "look" };
    }
  }

  return {
    "channels.setup": ({ id }, ctx) => {
      ownerOnly(ctx);
      const account = channels.info().find((c) => c.id === id);
      if (!account) throw notFound(`channel ${id}`);
      const agent = store.agents.get(account.contacts_agent_id ?? account.agent_id);
      if (!agent) throw notFound("the agent that answers there");
      return { thread: openSetupChat(store, agent, { id, name: accountTitle(account) }).id };
    },
    "channels.setup.apply": async ({ message, plan }, ctx) => {
      ownerOnly(ctx);
      const at = planAt(store, message, plan);
      if (!at) throw notFound("that proposal");
      const p = at.part;
      if (p.state === "on") return { part: p, channels: channels.info() };
      if (p.state === "closed") throw conflict("a newer proposal took its place");
      if (!setsUp(store, at.message.thread_id, p.channel))
        throw conflict("another agent answers this account now: set it up with that one");
      if (applying.has(plan)) throw conflict("it is being turned on");
      applying.add(plan);
      try {
        const settings =
          p.appointments || p.web || p.called_by || p.comments || p.knowledge !== undefined || p.rules !== undefined;
        if (settings)
          await channels.change(p.channel, (now) => {
            if (!now) throw notFound(`channel ${p.channel}`);
            if (accountBase(store, p.channel) !== p.base)
              throw conflict("the account's settings changed since this was proposed: ask for it again");
            // A card says all of the web it opens: the sites it does not name are not kept.
            const { web_sites: _sites, ...rest } = now;
            const { how, minutes, hours } = p.appointments ?? {};
            return {
              ...(p.web ? rest : now),
              ...(p.web ? { research: p.web.who, ...(p.web.sites ? { web_sites: p.web.sites } : {}) } : {}),
              ...(p.called_by && now.rooms && now.type !== "instagram"
                ? { rooms: onlyCalled(now.rooms, p.called_by.names) }
                : {}),
              ...(p.comments && now.rooms && now.type === "instagram"
                ? { rooms: withComments(now.rooms, p.comments) }
                : {}),
              ...(p.knowledge === undefined ? {} : { knowledge: p.knowledge }),
              ...(p.rules === undefined ? {} : { rules: p.rules }),
              ...(how
                ? {
                    contacts: {
                      ...now.contacts,
                      appointments: how,
                      // One that answered at any time goes on so: the hours are for the appointments.
                      ...(hours && !now.hours ? { any_hour: true } : {}),
                    },
                  }
                : {}),
              ...(minutes ? { appointment_minutes: minutes } : {}),
              ...(hours ? { hours: { ...now.hours, ...hours } } : {}),
            };
          });
        const does: Does[] = [];
        for (const d of p.does) does.push(await turnOn(p.channel, d));
        return { part: setPlan(store, at, { state: "on", does }), channels: channels.info() };
      } finally {
        applying.delete(plan);
      }
    },
  };
}
