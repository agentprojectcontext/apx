// The tools of connected services the owner allows an agent with other people, one by one (DECISIONS.md#d-331). Only the
// owner decides: no agent, outside app or channel changes who may do what for whom.
import type { AttentionTool, Person } from "@apx/protocol";
import {
  type AttentionGrant,
  attentionGrants,
  codeFor,
  contactCode,
  ServiceTool,
  setContactCode,
} from "../domain/attention-grants.ts";
import { accountsFor, answering } from "../domain/attention-identity.ts";
import { alwaysAsks, choiceProblem, reads, suggestedChoice, toolParams } from "../domain/attention-rules.ts";
import type { Store } from "../domain/store.ts";
import { badRequest, errorMessage, notFound, unauthorized } from "../errors.ts";
import { mcpApproval, serverApprovalId } from "../mcp/approval.ts";
import type { Mcp } from "../mcp/manager.ts";
import { toolName } from "../mcp/tool-policy.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";

type Methods =
  | "attention.tools"
  | "attention.services"
  | "attention.offers"
  | "attention.allow"
  | "attention.remove"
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
const byCode = (g: AttentionGrant): boolean => g.choice.bind.some((b) => b.from === "code");
const described = (t: ServiceTool) => (t.description ? { description: t.description.slice(0, 1000) } : {});

export function attentionHandlers(store: Store, mcp: Mcp): Pick<Handlers, Methods> {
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
    const project = store.agents.get(agent)?.project_id;
    const d = mcp.services(project).find((x) => serverApprovalId(x) === g.service_id);
    if (!d) return "off";
    if (!mcp.grantedTool(project, g) || choiceProblem(g.tool, g.choice)) return "changed";
    return mcp.stillOffers(d, g.tool.name, g.key) === false ? "changed" : "ready";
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
      return { tools: grants.of(agent).map((g) => shown(agent, g)) };
    },
    "attention.services": ({ agent }) => ({
      services: mcp.services(agentOf(agent).project_id).map((d) => ({ id: serverApprovalId(d), name: d.name })),
    }),
    "attention.offers": async ({ agent, service }, ctx) => {
      ownerOnly(ctx);
      const d = serviceOf(agent, service);
      try {
        const listed = await mcp.describe(d, agentOf(agent).project_id);
        const mine = grants.of(agent).filter((g) => g.service_id === service);
        return {
          tools: listed
            .filter((t) => t.name !== d.monitorTool)
            .map((t) => {
              const tool = ServiceTool.parse(t);
              const s = suggestedChoice(tool);
              const lock = alwaysAsks(tool);
              const had = mine.find((g) => g.tool.name === t.name);
              return {
                tool: t.name,
                title: titleOf(tool),
                ...described(tool),
                reads: reads(tool),
                params: toolParams(tool).map(({ plain: _plain, narrow: _narrow, ...p }) => p),
                ...("choice" in s ? { suggested: s.choice, doubts: s.doubts } : { doubts: [], blocked: s.blocked }),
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
    "attention.allow": async ({ agent, service, tool, choice }, ctx) => {
      ownerOnly(ctx);
      const d = serviceOf(agent, service);
      const listed = (await mcp.describe(d, agentOf(agent).project_id)).find(
        (t) => t.name === tool && t.name !== d.monitorTool,
      );
      if (!listed) throw notFound(`tool ${tool}`);
      const kept = ServiceTool.parse(listed);
      const problem = choiceProblem(kept, choice);
      if (problem) throw badRequest(problem);
      const key = mcpApproval(d, listed).key;
      const g = grants.allow(agent, { service_id: service, service: d.name, key, tool: kept, choice });
      return { tool: shown(agent, g) };
    },
    "attention.remove": ({ agent, id }, ctx) => {
      ownerOnly(ctx);
      agentOf(agent);
      return { removed: grants.remove(agent, id) };
    },
    "attention.log": ({ person, limit }) => {
      if (!store.persons.get(person)) throw notFound(`person ${person}`);
      const named = (agent: string, tool: string) =>
        grants.of(agent).find((g) => toolName(g.service, g.tool.name) === tool);
      return {
        entries: store.attentionLog.of(person, limit).map(({ tool, args, ...e }) => {
          const g = named(e.agent_id, tool);
          const words = Object.values(args).filter((v) => typeof v === "string" || typeof v === "number");
          const detail = words.join(" · ").replace(/\s+/g, " ").slice(0, 160);
          return {
            ...e,
            title: g ? titleOf(g.tool) : tool.replace(/^mcp_/, "").replace(/_+/g, " "),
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
