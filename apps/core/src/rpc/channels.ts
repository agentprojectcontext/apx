// Channels, the people on them and pairing: owner-only methods (the router refuses anyone else).

import fs from "node:fs";
import { ErrorCode, type Person, SUPER_AGENT_ID } from "@apx/protocol";
import { cannotAdd, defaultLabel, newAccount, newAccountId } from "../channels/accounts.ts";
import { answersInHome } from "../channels/agent-project.ts";
import { pairingRef } from "../channels/inbound.ts";
import type { Channels } from "../channels/manager.ts";
import { countryOf, whatsappDigits } from "../channels/phone.ts";
import { autoApproves } from "../channels/stickers.ts";
import type { ChannelConfig } from "../channels/types.ts";
import { normalJid } from "../channels/whatsapp-address.ts";
import { setContactCode } from "../domain/attention-grants.ts";
import { setRole } from "../domain/blocked-tasks.ts";
import { publicOutbox } from "../domain/channels.ts";
import { composeDiscoveryReport } from "../domain/discovery-report.ts";
import { dayStart } from "../domain/hours.ts";
import { appOnly, noticePrefs, saveNoticePrefs } from "../domain/notices.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import { OWNER_ID } from "../domain/persons.ts";
import { ownerAsked } from "../domain/runs.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Sticker } from "../domain/stickers.ts";
import type { Store } from "../domain/store.ts";
import { previewOf } from "../domain/threads.ts";
import type { AdmitFn } from "../engine/engine.ts";
import { onlyVisible } from "../engine/hidden-text.ts";
import { moveHome } from "../engine/home-channel.ts";
import type { Nudges } from "../engine/nudges.ts";
import { badRequest, CallError, conflict, errorMessage, notFound, unauthorized } from "../errors.ts";
import { finishChannel, leaveBack, leaveTo, moveChats } from "./channel-finish.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";

/** How long a send waits for the platform's answer before saying it is still queued (the tools have 15 s). */
const SETTLE_MS = 8_000;

type KeptOut = Pick<ChannelConfig, "owner_only" | "rooms" | "email">;
/** Whether a change opens an account to people it kept out: answering only the owner, or a sender it never reads. */
const letsMoreIn = (before: KeptOut | undefined, next: KeptOut) =>
  Boolean(
    (before?.owner_only && !next.owner_only) ||
      (before?.rooms?.owner_only && next.rooms && !next.rooms.owner_only) ||
      before?.email?.blocked?.some((x) => !next.email?.blocked?.includes(x)),
  );

export function channelHandlers(
  store: Store,
  channels: Channels,
  nudges: Pick<Nudges, "offer">,
  admit: AdmitFn,
  now: () => Date = () => new Date(),
) {
  /** A message an agent sent, with how it went: an agent must not say it went when the platform refused it. */
  const withDelivery = async ({ outbox, at: _at, ...sent }: ReturnType<Channels["postInRoom"]>) => ({
    ...sent,
    delivery: await channels.settled(outbox, SETTLE_MS),
  });
  /** The run is the owner's own request (their message, or their answer in a run they asked for). */
  const askedByOwner = (runId: string) =>
    ownerAsked(
      store.runs.get(runId)?.input?.origin,
      (id) => store.runs.get(store.inputs.get(id)?.run_id ?? "")?.input?.origin,
    );
  /** A kept sticker as the app shows it (none when its file is gone). */
  const shown = ({ created_at: _c, hash: _h, ...s }: Sticker) => {
    const media = store.media.get(s.media_id);
    return media ? [{ ...s, mime: media.mime }] : [];
  };
  /** An address typed for a channel, as the platform writes it; a number without its country code is read in the
   * person's country, else the owner's. */
  const addressOn = (cfg: { type: string; label: string }, address: string, who?: Person) => {
    const phones = [...(who ? [who] : []), store.persons.owner()].flatMap((p) =>
      p.addresses.flatMap((a) => phoneIn(a.external_id)),
    );
    const typed = typedAddress(cfg.type, address, phones.map(countryOf).find(Boolean));
    if ("problem" in typed) throw badRequest(typed.problem);
    if (!typed.external) throw badRequest(`"${address}" is not a ${cfg.label} address`);
    return typed.external;
  };
  /**
   * Who is blocked is the owner's word alone: no agent, outside app or channel changes it, not even in a call approved
   * for something else.
   */
  const ownerOnly = (ctx: CallContext, what = "only the owner blocks people or lets them in again") => {
    if (ctx.agent || ctx.client || ctx.channel || ctx.flowEvent || ctx.extensionEvent) throw unauthorized(what);
  };
  /** A blocked address becomes nobody's contact, and not the owner's either, until it is let in again. */
  const refuseBlocked = (channel: string, address: string) => {
    if (channels.blocks.blocked(channel, address))
      throw conflict(`${address.split("@s.whatsapp.net")[0]} is blocked on this channel: take it off the list first`);
  };
  const orRefuse = <T>(work: () => T): T => {
    try {
      return work();
    } catch (err) {
      throw badRequest(errorMessage(err));
    }
  };
  return {
    "channels.guide": ({ agent }) => {
      if (!store.agents.get(agent)) throw notFound(`agent ${agent}`);
      return { text: store.settings.read("others_guide")[agent] ?? "" };
    },
    "channels.guide.set": ({ agent, text: given }, ctx) => {
      ownerOnly(ctx, "only the owner writes how an agent serves other people");
      if (!store.agents.get(agent)) throw notFound(`agent ${agent}`);
      // People are answered with it: nothing the owner cannot see in the field goes in, wherever the words came from.
      const text = onlyVisible(given);
      const { [agent]: _old, ...rest } = store.settings.read("others_guide");
      store.settings.write("others_guide", text ? { ...rest, [agent]: text } : rest);
      return { text };
    },
    "channels.blocks": ({ channel }) => ({
      blocks: channels.blocks.list(channel),
      covers: channel ? channels.blocks.covers(channel) : {},
    }),
    "channels.block": ({ channel, addresses, ids }, ctx) => {
      ownerOnly(ctx);
      if (!channels.info().some((c) => c.id === channel)) throw notFound(`channel ${channel}`);
      return orRefuse(() => channels.blocks.add(channel, addresses, ids));
    },
    "channels.unblock": ({ id }, ctx) => {
      ownerOnly(ctx);
      return { removed: channels.blocks.remove(id) };
    },
    "contacts.block": ({ person, blocked }, ctx) => {
      ownerOnly(ctx);
      if (!store.persons.get(person)) throw notFound(`person ${person}`);
      return orRefuse(() => channels.blocks.person(person, blocked));
    },
    "channels.list": () => ({ channels: channels.info() }),
    "channels.email_history": async ({ channel, ...request }) => {
      if (!channels.info().some((c) => c.id === channel)) throw notFound(`channel ${channel}`);
      try {
        return await channels.mailHistory(channel, request);
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
    },
    // Open to agents: what channel_list shows. Disabled channels are not there for them.
    "channels.overview": () => ({
      channels: channels
        .info()
        .filter((c) => c.enabled)
        .map((c) => ({
          id: c.id,
          type: c.type,
          label: c.label,
          status: c.status,
          rooms: (c.rooms?.rooms ?? []).map((r) => ({ name: r.name || r.id, mode: r.mode })),
        })),
    }),
    "channels.set": async ({ id, channel, token }, ctx) => {
      const roomAgents = (channel?.rooms?.rooms ?? []).map((r) => r.agent_id);
      // One that answers there already stays when the rest of the account is edited, also as a hat of its project.
      const set = channels.info().find((c) => c.id === id);
      const kept = new Set([
        set?.agent_id,
        set?.contacts_agent_id,
        ...(set?.rooms?.rooms ?? []).map((r) => r.agent_id),
      ]);
      for (const agent of [channel?.agent_id, channel?.contacts_agent_id, ...roomAgents])
        if (agent && !store.agents.active(agent) && !(kept.has(agent) && store.agents.serves(agent)))
          throw notFound(`agent ${agent}`);
      if (channel?.type === "telegram" && !token && !channels.info().find((c) => c.id === id)?.token_set)
        throw badRequest("a Telegram channel needs its bot token (from @BotFather)");
      const saved = channels.info();
      if (
        channel &&
        letsMoreIn(
          saved.find((c) => c.id === id),
          channel,
        )
      )
        ownerOnly(ctx, "only the owner lets an account answer other people again, or read a sender it never reads");
      const refused = channel && cannotAdd(channel.type, saved, id);
      if (refused) throw conflict(refused);
      const label = channel?.label || saved.find((c) => c.id === id)?.label;
      // Another agent than the super-agent answers the owner in the channel's own chat: Home is the super-agent's.
      const ownerThread = channel && !answersInHome(store, channel.agent_id) ? "own" : channel?.owner_thread;
      const config = channel
        ? { ...channel, owner_thread: ownerThread ?? "home", label: label || defaultLabel(channel.type, id, saved) }
        : null;
      return { channels: await channels.set(id, config, token) };
    },
    "channels.add": async ({ type, label, self_owner, email, token }) => {
      if (type === "telegram" && !token) throw badRequest("a Telegram channel needs its bot token (from @BotFather)");
      const saved = channels.info();
      const refused = cannotAdd(type, saved);
      if (refused) throw conflict(refused);
      const id = newAccountId(type, saved);
      const superAgent = store.agents.list().find((a) => a.kind === "secretary")?.id ?? SUPER_AGENT_ID;
      const name = label?.trim() || defaultLabel(type, id, saved);
      const config = newAccount(type, superAgent, { label: name, self_owner, email });
      return { id, channels: await channels.add(id, config, token) };
    },
    "channels.finish": (p, ctx) => {
      // An agent's call acts as the human only once they approved its card, which names the account and who answers.
      if (!(ctx.agent && ctx.actor === "human")) ownerOnly(ctx, "only the owner says who answers a new account");
      return finishChannel(store, channels, p);
    },
    "channels.answerer": (p, ctx) => {
      ownerOnly(ctx, "only the owner says who answers an account");
      return leaveTo(store, channels, p);
    },
    "channels.answerer_back": (p, ctx) => {
      ownerOnly(ctx, "only the owner says who answers an account");
      return leaveBack(store, channels, p);
    },
    "channels.send": ({ thread, text, omit_signature }) => {
      if (!store.threads.get(thread)) throw notFound(`thread ${thread}`);
      try {
        channels.sendAsOwner(thread, text, { omit_signature });
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
      return { ok: true as const };
    },
    // Open to agents (the owner's, never a contact's turn): their way to write to a contact for the owner.
    "channels.message": async ({ person, text, channel, files, omit_signature, stay }, ctx) => {
      if (person === OWNER_ID && ctx.agent) text = composeDiscoveryReport(store, ctx.agent.run_id, text, now());
      let sent: ReturnType<typeof channels.messageContact> | undefined;
      const send = () => {
        try {
          sent = channels.messageContact(person, text, { channel, by: ctx.agent?.id, files, omit_signature });
        } catch (err) {
          throw badRequest(errorMessage(err));
        }
        return true;
      };
      // An agent writing to the owner unasked goes through their notice budget, as notify_owner does (DECISIONS.md#d-035).
      if (person === OWNER_ID && ctx.agent && !askedByOwner(ctx.agent.run_id)) {
        const thread = store.threads.get(ctx.agent.thread_id);
        // With the app only chosen, it goes as any unasked notice: the tray, never a chat app (DECISIONS.md#d-161).
        const inApp = appOnly(noticePrefs(store));
        const state = nudges.offer({
          kind: `agent:${ctx.agent.id}`,
          text,
          thread_id: thread?.id,
          project_id: thread?.project_id,
          ...(inApp ? {} : { send }),
        });
        if (inApp) {
          store.notifications.add({
            kind: "agent",
            level: "info",
            title: store.agents.get(ctx.agent.id)?.name ?? ctx.agent.id,
            body: previewOf(text),
            ...(thread ? { thread_id: thread.id } : {}),
          });
          return { withheld: state === "held" || state === "dropped" ? state : "app_only" };
        }
        if (state === "held" || state === "dropped") return { withheld: state };
      } else send();
      if (!sent) throw badRequest("the owner has no chat app to write to");
      // Only Home moves, and only when the owner asked for it there (DECISIONS.md#d-224).
      const at = stay && person === OWNER_ID && sent.thread === HOME_THREAD_ID ? sent.at : undefined;
      const moved = Boolean(at && ctx.agent?.thread_id === HOME_THREAD_ID && askedByOwner(ctx.agent.run_id));
      if (moved && at) moveHome(store, at);
      return { ...(await withDelivery(sent)), ...(stay ? { moved } : {}) };
    },
    // Open to agents like channels.message: their way to post in a public room for the owner.
    "channels.post": async ({ room, text, channel, files }, ctx) => {
      let sent: ReturnType<typeof channels.postInRoom>;
      try {
        sent = channels.postInRoom(room, text, { channel, by: ctx.agent?.id, files });
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
      return withDelivery(sent);
    },
    "channels.open": ({ person, channel }) => {
      if (!store.persons.get(person)) throw notFound(`person ${person}`);
      try {
        return channels.openChat(person, channel);
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
    },
    "channels.presence": ({ channel }) => ({ people: channels.presence(channel) }),
    "channels.rooms": async ({ channel }) => {
      if (!channels.info().some((c) => c.id === channel)) throw notFound(`channel ${channel}`);
      try {
        return { rooms: await channels.serverRooms(channel) };
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
    },
    "channels.recover": async ({ thread }) => {
      if (!store.threads.get(thread)) throw notFound(`thread ${thread}`);
      try {
        return await channels.recover(thread);
      } catch (err) {
        throw badRequest(errorMessage(err));
      }
    },
    "channels.answer_again": ({ thread }) => ({ run_id: channels.answerAgain(thread, admit) }),
    "stickers.list": ({ platform }) => ({
      stickers: store.stickers.list(platform).flatMap(shown),
      auto: autoApproves(store),
    }),
    "stickers.auto": ({ on }) => {
      store.settings.set("stickers_auto", on ? "on" : "off");
      return { on };
    },
    "stickers.set": ({ id, meaning, blocked }) => {
      const s = store.stickers.set(id, { meaning, blocked });
      const out = s && shown(s)[0];
      if (!out) throw notFound(`sticker ${id}`);
      return out;
    },
    "stickers.remove": ({ id }) => {
      const s = store.stickers.get(id);
      if (!s || !store.stickers.remove(id)) return { removed: false };
      const media = store.media.get(s.media_id);
      if (media) {
        store.media.remove(media.id);
        fs.rmSync(media.path, { force: true });
      }
      return { removed: true };
    },
    "channels.outbox": ({ limit, channel }) => ({
      items: store.channels.outbox.recent(limit, channel).map(publicOutbox),
    }),

    "notices.get": () => noticePrefs(store),
    "notices.log": ({ limit }) => {
      const since = dayStart(new Date(), ownerTimeZone(store)).toISOString();
      return {
        items: store.nudges.list(limit),
        today: { sent: store.nudges.countedSince(since), cap: noticePrefs(store).budget_per_day },
      };
    },
    "notices.feedback": ({ id, feedback }) => {
      const n = store.nudges.feedback(id, feedback, new Date().toISOString());
      if (!n) throw notFound(`notice ${id}`);
      return n;
    },
    "notices.set": (prefs) => saveNoticePrefs(store, prefs),
    "contacts.list": () => {
      store.persons.owner();
      return { persons: store.persons.list() };
    },
    "contacts.set": ({ id, name, role, ...details }, ctx) => {
      const before = id ? store.persons.get(id) : undefined;
      // Only a working agent is given a contact; one they already had may be gone while the rest is edited.
      if (details.agent_id && details.agent_id !== before?.agent_id && !store.agents.active(details.agent_id))
        throw notFound(`agent ${details.agent_id}`);
      if (!id) {
        if (role === "owner") throw badRequest("there is one owner");
        if (role === "blocked") {
          ownerOnly(ctx);
          throw badRequest(
            `${name} has no address yet, so there is nothing to block: add the address to Blocked in the channel's settings`,
          );
        }
        const created = store.persons.create({ name, role: role ?? "contact", note: details.note });
        return store.persons.update(created.id, details) ?? created;
      }
      if (before?.role === "owner" && details.agent_id)
        throw badRequest("the owner is answered by each account's agent");
      // Blocking, or letting in again, is what the blocked list does, however it is asked.
      const block = role && before && before.role !== "owner" && (role === "blocked") !== (before.role === "blocked");
      if (block) {
        ownerOnly(ctx);
        orRefuse(() => channels.blocks.person(id, role === "blocked"));
      }
      return store.tx(() => {
        const p = store.persons.update(id, { name, ...(role ? { role } : {}), ...details });
        if (!p) throw notFound(`person ${id}`);
        // Their open chats follow a change of who answers them, on every channel.
        if (before && before.agent_id !== p.agent_id) moveChats(store, channels, p);
        return p;
      });
    },
    "contacts.suggestions.list": ({ state, person, thread, limit }) => ({
      suggestions: store.suggestions.list({ state: state === "all" ? undefined : state, person, thread, limit }),
    }),
    "contacts.suggestions.send": async ({ id, text, author }) => {
      const { suggestion, outbox } = channels.suggestions.send(id, { text, author });
      return { suggestion, delivery: await channels.settled(outbox, SETTLE_MS) };
    },
    "contacts.suggestions.discard": ({ id }) => ({ suggestion: channels.suggestions.discard(id) }),
    "contacts.remove": ({ id, address }) => {
      if (address) return { removed: store.persons.unlink(address) };
      if (!id) throw badRequest("give a person or an address");
      if (id === OWNER_ID) throw badRequest("the owner cannot be removed");
      const removed = store.persons.remove(id);
      if (removed) setContactCode(store, id, "");
      return { removed };
    },
    "contacts.never_read": async ({ person, channel, scope, undo }, ctx) => {
      if (undo) ownerOnly(ctx);
      const cfg = channels.info().find((c) => c.id === channel);
      if (!cfg?.email) throw badRequest("only an email account has a list of senders it never reads");
      const who = store.persons.get(person);
      const address = who?.addresses.find((a) => a.channel === channel)?.external_id;
      if (!who || !address) throw notFound(`person ${person} on ${channel}`);
      if (who.role === "owner") throw badRequest("your own addresses are always read");
      const blocked = scope === "domain" ? `@${address.split("@")[1] ?? ""}` : address;
      if (blocked === "@") throw badRequest(`${address} has no domain`);
      const {
        token_set: _t,
        token_hint: _h,
        publishes: _p,
        status: _s,
        error: _e,
        account: _a,
        qr: _q,
        id: _id,
        ...saved
      } = cfg;
      const list = cfg.email.blocked ?? [];
      const next = undo ? list.filter((x) => x !== blocked) : list.includes(blocked) ? list : [...list, blocked];
      if (next.length !== list.length)
        await channels.set(channel, { ...saved, email: { ...cfg.email, blocked: next } });
      // Blocked, not forgotten: their card and chat stay, and the card can read them again.
      setRole(store, who.id, undo ? "contact" : "blocked");
      return { blocked };
    },
    "contacts.claim": ({ address }) => {
      const a = store.persons
        .list()
        .flatMap((p) => p.addresses)
        .find((x) => x.id === address);
      if (a) refuseBlocked(a.channel, a.external_id);
      const chats = a ? store.threads.ofPerson(a.channel, a.person_id) : [];
      const moved = store.persons.giveToOwner(address);
      // Whoever shows those chats as the contact's learns they are the owner's now.
      if (moved) for (const chat of chats) store.threads.write(chat.id, {});
      return { moved };
    },
    "contacts.unclaim": ({ address }) => {
      const mine = store.persons.owner().addresses.find((a) => a.id === address);
      if (!mine) throw notFound(`address ${address} of yours`);
      const cfg = channels.info().find((c) => c.id === mine.channel);
      const signed = cfg && store.persons.seenOn(cfg.id, cfg.type).find((s) => s.address === mine.external_id)?.name;
      // An address the owner typed carries the account's own label: their id says more than that.
      const label = mine.label && mine.label !== cfg?.label ? mine.label : undefined;
      const name = (signed ?? label ?? mine.external_id).slice(0, 80);
      const person = store.persons.takeFromOwner(address, name);
      if (!person) throw notFound(`address ${address} of yours`);
      return person;
    },
    "contacts.seen": ({ channel }) => {
      const cfg = channels.info().find((c) => c.id === channel);
      if (!cfg) throw notFound(`channel ${channel}`);
      return {
        seen: store.persons.seenOn(cfg.id, cfg.type).filter((s) => !channels.blocks.blocked(cfg.id, s.address)),
      };
    },
    "contacts.keep": ({ channel, address, as, relation }) => {
      const cfg = channels.info().find((c) => c.id === channel);
      if (!cfg) throw notFound(`channel ${channel}`);
      // Only an address that wrote here, exactly as the platform wrote it: nothing typed is trusted as someone's.
      const seen = store.persons.seenOn(cfg.id, cfg.type).find((s) => s.address === address);
      if (!seen) throw notFound(`nobody wrote from ${address} on ${cfg.label}`);
      refuseBlocked(cfg.id, address);
      const holder = store.persons.byAddress(cfg.id, address);
      if (holder)
        throw conflict(`${address} on ${cfg.label} is already ${holder.role === "owner" ? "yours" : holder.name}`);
      const id = store.tx(() => {
        const who =
          as === "owner"
            ? store.persons.owner()
            : store.persons.create({ name: seen.name.slice(0, 80), role: "contact", unreviewed: true });
        store.persons.link(who.id, { channel: cfg.id, external_id: address, label: seen.name });
        if (relation && who.role !== "owner") store.persons.update(who.id, { relation });
        return who.id;
      });
      return store.persons.get(id) as NonNullable<ReturnType<typeof store.persons.get>>;
    },
    "contacts.avatar": async ({ person }) => {
      // Old messages may be signed by a contact who is no longer one (the owner said that account is theirs).
      if (!store.persons.get(person)) return {};
      const media = await channels.avatar(person);
      return media ? { media_id: media } : {};
    },
    "contacts.address": ({ channel, address, person }) => {
      const cfg = channels.info().find((c) => c.id === channel);
      if (!cfg) throw notFound(`channel ${channel}`);
      const who = person ? store.persons.get(person) : store.persons.owner();
      if (!who) throw notFound(`person ${person}`);
      const external = addressOn(cfg, address, who);
      refuseBlocked(cfg.id, external);
      if (cfg.type === "email" && external === cfg.email?.address.toLowerCase())
        throw badRequest(`${address} is this mailbox's own address: its mail is never read as anyone's`);
      store.tx(() => store.persons.link(who.id, { channel, external_id: external, label: cfg.label }));
      return store.persons.get(who.id) as NonNullable<ReturnType<typeof store.persons.get>>;
    },
    "contacts.add": ({ channel, name, address }) => {
      const cfg = channels.info().find((c) => c.id === channel);
      if (!cfg) throw notFound(`channel ${channel}`);
      const external = addressOn(cfg, address);
      refuseBlocked(cfg.id, external);
      const holder = store.persons.byAddress(channel, external);
      if (holder)
        throw conflict(`${address} on ${cfg.label} is already ${holder.role === "owner" ? "yours" : holder.name}`);
      const made = store.tx(() => {
        const p = store.persons.create({ name, role: "contact" });
        store.persons.link(p.id, { channel, external_id: external, label: cfg.label });
        return p.id;
      });
      return store.persons.get(made) as NonNullable<ReturnType<typeof store.persons.get>>;
    },

    "pairing.list": () => ({
      requests: store.channels.pairing.open().map(({ conversation: _c, ...r }) => r),
    }),
    "pairing.respond": ({ code, decision, person, name }) => {
      const req = store.channels.pairing.get(code);
      if (!req) {
        // What became of it travels as detail, so a client can say what to do next in the owner's language.
        const was = store.channels.pairing.status(code);
        if (was && was !== "pending")
          throw new CallError({
            code: ErrorCode.Conflict,
            message: `pairing code ${code} is ${was}`,
            detail: { pairing: was },
          });
        throw notFound(`pairing code ${code}`);
      }
      store.notifications.resolve("channel", pairingRef(code));
      if (decision === "deny") {
        store.channels.pairing.close(code, "denied");
        return {};
      }
      if (person && !store.persons.get(person)) throw notFound(`person ${person}`);
      if (decision === "contact" && person === OWNER_ID)
        throw badRequest("use decision owner to link your own address");
      const id = store.tx(() => {
        const who =
          decision === "owner"
            ? store.persons.owner()
            : person
              ? (store.persons.get(person) as NonNullable<ReturnType<typeof store.persons.get>>)
              : store.persons.create({ name: (name ?? req.name).slice(0, 80), role: "contact" });
        store.persons.link(who.id, { channel: req.channel, external_id: req.external_id, label: req.name });
        store.channels.pairing.close(code, "approved");
        return who.id;
      });
      channels.approved(req);
      return { person: store.persons.get(id) };
    },
  } satisfies Partial<Handlers>;
}

/**
 * What the owner typed as the address the channel uses: a WhatsApp number's account (its country code filled in from
 * `country` when it has none, or why not), a Telegram chat id.
 */
function typedAddress(
  type: string,
  typed: string,
  country?: ReturnType<typeof countryOf>,
): { external: string | undefined } | { problem: string } {
  if (type === "whatsapp") {
    const jid = typed.includes("@") ? normalJid(typed) : "";
    if (jid && !jid.endsWith("@s.whatsapp.net")) return { external: jid };
    const n = whatsappDigits(jid ? (jid.split("@")[0] ?? "") : typed, { country, stored: Boolean(jid) });
    return "problem" in n ? n : { external: `${n.digits}@s.whatsapp.net` };
  }
  return { external: otherAddress(type, typed) };
}
/** The phone number an address is, when it is one (a WhatsApp number's account, an SMS or iMessage number). */
const phoneIn = (external: string): string[] =>
  /^(\+\d{6,15}|\d{6,15}@s\.whatsapp\.net)$/.test(external) ? [external] : [];
function otherAddress(type: string, typed: string): string | undefined {
  const a = typed.trim().toLowerCase();
  const mail = /^[^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+$/.test(a) ? a : undefined;
  if (type === "email") return mail;
  // A phone number as the platform writes it (+E.164); iMessage also knows people by their Apple ID's mail.
  if (type === "sms" || type === "imessage") {
    const phone = typed.replace(/[\s().-]/g, "");
    return /^\+[1-9]\d{6,14}$/.test(phone) ? phone : type === "imessage" ? mail : undefined;
  }
  return /^-?\d{3,20}$/.test(typed.trim()) ? typed.trim() : undefined;
}
