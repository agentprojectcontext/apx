// The tools of connected services the owner allows an agent with other people, one by one (DECISIONS.md#d-336). Only the
// owner decides: no agent, outside app or channel changes who may do what for whom.
import type { AttentionTool, Person } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import {
  type AttentionGrant,
  attentionGrants,
  codeFor,
  contactCode,
  ServiceTool,
  setContactCode,
} from "../domain/attention-grants.ts";
import { accountsFor, accountsOf, answering, identitiesOf } from "../domain/attention-identity.ts";
import { answerFields } from "../domain/attention-proof.ts";
import {
  alwaysAsks,
  cannotUndo,
  choiceProblem,
  reads,
  SHOWN_DESCRIPTION,
  suggestedChoice,
  toolParams,
} from "../domain/attention-rules.ts";
import { digest, OWN_PREFIX, OWN_SERVICE } from "../domain/own-tools.ts";
import type { Store } from "../domain/store.ts";
import { markedHats, markHat } from "../engine/attention-hats.ts";
import { badRequest, conflict, errorMessage, notFound, unauthorized } from "../errors.ts";
import { mcpApproval, serverApprovalId } from "../mcp/approval.ts";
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

const titleOf = (t: ServiceTool): string => {
  const given = typeof t.annotations?.title === "string" ? t.annotations.title : t.title;
  if (given) return given.slice(0, 120);
  const words = t.name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`.slice(0, 120);
};
const CHANGED = "it changed since you opened it: look at it again";
const plainText = (v: unknown) => (typeof v === "string" ? v : (JSON.stringify(v) ?? ""));
const byCode = (g: AttentionGrant): boolean => identitiesOf(g.choice).includes("code");
const described = (t: ServiceTool) => (t.description ? { description: t.description.slice(0, SHOWN_DESCRIPTION) } : {});

export function attentionHandlers(store: Store, mcp: Mcp, own: OwnTools): Pick<Handlers, Methods> {
  const grants = attentionGrants(store);
  const ownerOnly = (ctx: CallContext) => {
    if (ctx.agent || ctx.client || ctx.channel || ctx.flowEvent || ctx.extensionEvent)
      throw unauthorized("only the owner decides what an agent may do for other people");
  };
  const agentOf = (id: string) => {
    const agent = store.agents.get(id);
    if (!agent) throw notFound(`agent ${id}`);
    return agent;
  };
  const serviceOf = (agent: string, service: string) => {
    const d = mcp.services(agentOf(agent).project_id).find((x) => serverApprovalId(x) === service);
    if (!d) throw notFound("that service is not connected here");
    return d;
  };
  const stateOf = (agent: string, g: AttentionGrant): AttentionTool["state"] => {
    if (g.service_id === OWN_SERVICE) {
      const made = own.get(g.tool.name);
      if (!made || !own.now(made)) return "off";
      return own.granted(g) && !choiceProblem(g.tool, g.choice) ? "ready" : "changed";
    }
    const project = store.agents.get(agent)?.project_id;
    const d = mcp.services(project).find((x) => serverApprovalId(x) === g.service_id);
    if (!d) return "off";
    if (!mcp.grantedTool(project, g) || choiceProblem(g.tool, g.choice)) return "changed";
    return mcp.stillOffers(d, g.tool.name, g.key) === false ? "changed" : "ready";
  };
  /** What a service offers this agent now, each tool with what a grant pins it by. */
  const offered = async (
    agent: string,
    service: string,
  ): Promise<{ name: string; tool: ServiceTool; key: string }[]> => {
    const project = agentOf(agent).project_id;
    if (service === OWN_SERVICE)
      return own.forAgent(project).map(({ own: t, tool, key }) => ({ name: t.name, tool, key }));
    const d = serviceOf(agent, service);
    return (await mcp.describe(d, project))
      .filter((t) => t.name !== d.monitorTool)
      .map((t) => ({ name: d.name, tool: ServiceTool.parse(t), key: mcpApproval(d, t).key }));
  };
  /** All of it as it was shown, its words too: a grant's key is only what it takes and where it comes from. */
  const seenOf = (o: { tool: ServiceTool; key: string }) => digest([o.key, o.tool]);
  /** The tool as the owner saw it: one that changed since is not what they are deciding on. */
  const oneOffered = async (agent: string, service: string, tool: string, seen: string) => {
    const found = (await offered(agent, service)).find((t) => t.tool.name === tool);
    if (!found) throw notFound(`tool ${tool}`);
    if (seenOf(found) !== seen) throw conflict(CHANGED);
    return found;
  };
  const shown = (agent: string, g: AttentionGrant): AttentionTool => ({
    id: g.id,
    service: g.service,
    service_id: g.service_id,
    tool: g.tool.name,
    title: titleOf(g.tool),
    ...described(g.tool),
    reads: reads(g.tool),
    choice: g.choice,
    accounts: accountsFor(store, agent, g.choice),
    needs_code: byCode(g),
    state: stateOf(agent, g),
  });
  /** The services that know people by the number on their card, among those of whoever answers this one. */
  const askingCode = (who: Person): string[] => [
    ...new Set(answering(store, who).flatMap((a) => grants.of(a).flatMap((g) => (byCode(g) ? [g.service] : [])))),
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
    "attention.tools": ({ agent }) => {
      agentOf(agent);
      return {
        tools: grants.of(agent).map((g) => shown(agent, g)),
        accounts: accountsOf(store, agent).map((c) => ({ id: c.id, label: c.label, type: c.type })),
      };
    },
    "attention.services": ({ agent }) => ({
      services: mcp.services(agentOf(agent).project_id).map((d) => ({ id: serverApprovalId(d), name: d.name })),
      own: own.forAgent(agentOf(agent).project_id).length,
    }),
    "attention.offers": async ({ agent, service }, ctx) => {
      ownerOnly(ctx);
      if (service !== OWN_SERVICE) serviceOf(agent, service);
      try {
        const listed = await offered(agent, service);
        const mine = grants.of(agent).filter((g) => g.service_id === service);
        return {
          tools: listed.map(({ tool, key }) => {
            const s = suggestedChoice(tool, service === OWN_SERVICE);
            const lock = alwaysAsks(tool);
            const had = mine.find((g) => g.tool.name === tool.name);
            return {
              tool: tool.name,
              seen: seenOf({ tool, key }),
              title: titleOf(tool),
              ...described(tool),
              reads: reads(tool),
              params: toolParams(tool).map(({ plain: _plain, narrow: _narrow, ...p }) => p),
              ...("blocked" in s
                ? { doubts: [], blocked: s.blocked, needs_proof: false, public_ok: false, told_ok: false }
                : {
                    ...(s.choice ? { suggested: s.choice } : {}),
                    doubts: s.doubts,
                    needs_proof: s.needsProof,
                    public_ok: s.publicOk,
                    told_ok: s.toldOk,
                  }),
              cannot_undo: cannotUndo(tool),
              ...(lock ? { always_asks: lock } : {}),
              ...(had ? { allowed: had.id } : {}),
            };
          }),
        };
      } catch (err) {
        // A service that does not start is an answer to "what can it do", not a failed call.
        return { tools: [], error: errorMessage(err, 300) };
      }
    },
    "attention.allow": async ({ agent, service, tool, seen, choice }, ctx) => {
      ownerOnly(ctx);
      const { name, tool: kept, key } = await oneOffered(agent, service, tool, seen);
      const problem = choiceProblem(kept, choice);
      if (problem) throw badRequest(problem);
      const g = grants.allow(agent, { service_id: service, service: name, key, tool: kept, choice });
      return { tool: shown(agent, g) };
    },
    "attention.try": async ({ agent, service, tool, seen, args }, ctx) => {
      ownerOnly(ctx);
      const { name, tool: kept, key } = await oneOffered(agent, service, tool, seen);
      if (!reads(kept)) throw badRequest("only a tool that reads can be tried");
      if (hasFileRefs(args)) throw badRequest("files cannot be sent from here");
      const pin = { service_id: service, service: name, key, tool: kept };
      const project = agentOf(agent).project_id;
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
    "attention.remove": ({ agent, id }, ctx) => {
      ownerOnly(ctx);
      agentOf(agent);
      return { removed: grants.remove(agent, id) };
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
      const named = (agent: string, tool: string) =>
        grants
          .of(agent)
          .find((g) =>
            g.service_id === OWN_SERVICE
              ? tool === OWN_PREFIX + g.tool.name
              : toolName(g.service, g.tool.name) === tool,
          );
      return {
        entries: store.attentionLog.of(person, limit).map(({ tool, args, ...e }) => {
          const g = named(e.agent_id, tool);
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
