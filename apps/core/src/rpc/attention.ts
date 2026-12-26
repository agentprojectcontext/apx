// The tools of connected services the owner allows an agent with other people, one by one (DECISIONS.md#d-336). Only the
// owner decides: no agent, outside app or channel changes who may do what for whom.
import type { Person } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import { type AttentionOffers, byCode, titleOf } from "../attention-offers.ts";
import { accountHolder, attentionGrants, codeFor, contactCode, setContactCode } from "../domain/attention-grants.ts";
import { holdersFor } from "../domain/attention-identity.ts";
import { answerFields } from "../domain/attention-proof.ts";
import { reads } from "../domain/attention-rules.ts";
import { OWN_PREFIX, OWN_SERVICE } from "../domain/own-tools.ts";
import type { Store } from "../domain/store.ts";
import { markedHats, markHat } from "../engine/attention-hats.ts";
import { badRequest, conflict, errorMessage, notFound, unauthorized } from "../errors.ts";
import { hasFileRefs } from "../mcp/file-args.ts";
import type { Mcp } from "../mcp/manager.ts";
import { toolName } from "../mcp/tool-policy.ts";
import type { OwnTools } from "../own-tools.ts";
import { cap } from "../tools/result.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";

type Methods =
  | "attention.tools"
  | "attention.services"
  | "attention.offers"
  | "attention.allow"
  | "attention.try"
  | "attention.remove"
  | "attention.hats"
  | "attention.hats.mark"
  | "attention.log"
  | "contacts.code"
  | "contacts.code.set";

const CHANGED = "it changed since you opened it: look at it again";
const plainText = (v: unknown) => (typeof v === "string" ? v : (JSON.stringify(v) ?? ""));

export function attentionHandlers(
  store: Store,
  mcp: Mcp,
  own: OwnTools,
  offers: AttentionOffers,
): Pick<Handlers, Methods> {
  const grants = attentionGrants(store);
  const { agentOf, holderOf, oneOffered, shown } = offers;
  const ownerOnly = (ctx: CallContext) => {
    if (ctx.agent || ctx.client || ctx.channel || ctx.flowEvent || ctx.extensionEvent)
      throw unauthorized("only the owner decides what an agent may do for other people");
  };
  /** The services that know people by the number on their card, among what may be used with this one. */
  const askingCode = (who: Person): string[] => [
    ...new Set(holdersFor(store, who).flatMap((a) => grants.of(a).flatMap((g) => (byCode(g) ? [g.service] : [])))),
  ];
  const codeOf = (who: Person) => {
    const code = contactCode(store, who.id);
    const outside = code ? who.addresses.filter((a) => !codeFor(store, who.id, a.channel, a.external_id)) : [];
    const labels = new Map(store.settings.read("channels").map((c) => [c.id, c.label]));
    return {
      code,
      services: askingCode(who),
      left_out: [...new Set(outside.map((a) => labels.get(a.channel) ?? a.channel))],
    };
  };
  return {
    "attention.tools": (p) => {
      const h = holderOf(p);
      return {
        tools: grants.of(h.by).map((g) => shown(h, g)),
        accounts: h.accounts.map((c) => ({ id: c.id, label: c.label, type: c.type })),
      };
    },
    "attention.services": (p) => {
      const h = holderOf(p);
      return {
        services: offers.services(h),
        own: own.forAgent(h.project).length,
      };
    },
    "attention.offers": async ({ service, ...who }, ctx) => {
      ownerOnly(ctx);
      return offers.offers(holderOf(who), service);
    },
    "attention.allow": async ({ service, tool, seen, choice, ...who }, ctx) => {
      ownerOnly(ctx);
      return { tool: await offers.allow(holderOf(who), { service, tool, seen, choice }) };
    },
    "attention.try": async ({ service, tool, seen, args, ...who }, ctx) => {
      ownerOnly(ctx);
      const { name, tool: kept, key, project } = await oneOffered(holderOf(who), service, tool, seen);
      if (!reads(kept)) throw badRequest("only a tool that reads can be tried");
      if (hasFileRefs(args)) throw badRequest("files cannot be sent from here");
      const pin = { service_id: service, service: name, key, tool: kept };
      const run = service === OWN_SERVICE ? own.granted(pin) : mcp.grantedTool(project, pin);
      if (!run) throw notFound(`tool ${tool}`);
      try {
        const answer = await run.data(args, {});
        const fields = answerFields(answer);
        return fields.length ? { fields } : { fields, text: cap(plainText(answer), 2000) };
      } catch (err) {
        return { fields: [], error: errorMessage(err, 300) };
      }
    },
    "attention.remove": ({ id, ...who }, ctx) => {
      ownerOnly(ctx);
      return { removed: grants.remove(holderOf(who).by, id) };
    },
    "attention.hats": ({ agent }) => ({
      hats: markedHats(store, agentOf(agent)).map(({ hat, serves, changed, words, seen }) => ({
        id: hat.id,
        name: hatName(hat),
        about: (hat.description || hat.role || "").slice(0, 300),
        serves,
        changed,
        words,
        seen,
      })),
    }),
    "attention.hats.mark": ({ agent, hat, serves, seen }, ctx) => {
      ownerOnly(ctx);
      const mine = markedHats(store, agentOf(agent)).find((h) => h.hat.id === hat);
      if (!mine) throw notFound(`hat ${hat}`);
      if (serves && mine.seen !== seen) throw conflict(CHANGED);
      markHat(store, hat, serves ? mine.seen : undefined);
      return { serves };
    },
    "attention.log": ({ person, limit }) => {
      if (!store.persons.get(person)) throw notFound(`person ${person}`);
      const named = (agent: string, thread: string, tool: string) => {
        const account = store.threads.get(thread)?.channel?.id;
        return [...(account ? grants.of(accountHolder(account)) : []), ...grants.of(agent)].find((g) =>
          g.service_id === OWN_SERVICE ? tool === OWN_PREFIX + g.tool.name : toolName(g.service, g.tool.name) === tool,
        );
      };
      return {
        entries: store.attentionLog.of(person, limit).map(({ tool, args, ...e }) => {
          const g = named(e.agent_id, e.thread_id, tool);
          const words = Object.values(args).filter((v) => typeof v === "string" || typeof v === "number");
          const detail = words.join(" · ").replace(/\s+/g, " ").slice(0, 160);
          return {
            ...e,
            title: g ? titleOf(g.tool) : tool.replace(/^(mcp|own)_/, "").replace(/_+/g, " "),
            ...(detail ? { detail } : {}),
          };
        }),
      };
    },
    "contacts.code": ({ person }) => {
      const who = store.persons.get(person);
      if (!who) throw notFound(`person ${person}`);
      return codeOf(who);
    },
    "contacts.code.set": ({ person, code }, ctx) => {
      ownerOnly(ctx);
      const who = store.persons.get(person);
      if (who?.role !== "contact") throw notFound(`contact ${person}`);
      setContactCode(store, person, code);
      return codeOf(who);
    },
  };
}
