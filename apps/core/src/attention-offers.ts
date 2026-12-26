// What an agent or an account may be given for other people: the tools of the connected services it reaches and those the
// owner made, each as it is now, and allowing one (DECISIONS.md#d-336). Whoever calls makes sure it is the owner deciding.
import type { AttentionChoice, AttentionTool, Result } from "@apx/protocol";
import { type AttentionGrant, accountHolder, attentionGrants, ServiceTool } from "./domain/attention-grants.ts";
import { accountsFor, accountsOf, identitiesOf } from "./domain/attention-identity.ts";
import {
  alwaysAsks,
  cannotUndo,
  choiceProblem,
  reads,
  SHOWN_DESCRIPTION,
  suggestedChoice,
  toolParams,
} from "./domain/attention-rules.ts";
import { digest, OWN_SERVICE } from "./domain/own-tools.ts";
import type { Store } from "./domain/store.ts";
import { badRequest, conflict, errorMessage, notFound } from "./errors.ts";
import { mcpApproval, serverApprovalId } from "./mcp/approval.ts";
import type { McpDef } from "./mcp/config.ts";
import type { Mcp } from "./mcp/manager.ts";
import type { OwnTools } from "./own-tools.ts";

export const titleOf = (t: ServiceTool): string => {
  const given = typeof t.annotations?.title === "string" ? t.annotations.title : t.title;
  if (given) return given.slice(0, 120);
  const words = t.name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`.slice(0, 120);
};

/** Who the tools are for, as the caller names it, and where its services and answers are. */
type HeldBy = { agent?: string | undefined; channel?: string | undefined };
export type Holder = {
  by: string;
  /** An agent's own project; an account takes services of any (`everywhere`). */
  project?: string | undefined;
  everywhere: boolean;
  accounts: ReturnType<typeof accountsOf>;
};
/** A service as the holder reaches it: its project's, or one of them all. */
type Reached = { d: McpDef; project: string | undefined };

const CHANGED = "it changed since you opened it: look at it again";
export const byCode = (g: AttentionGrant): boolean => identitiesOf(g.choice).includes("code");
const described = (t: ServiceTool) => (t.description ? { description: t.description.slice(0, SHOWN_DESCRIPTION) } : {});

export function createAttentionOffers(store: Store, mcp: Mcp, own: OwnTools) {
  const grants = attentionGrants(store);
  const agentOf = (id: string) => {
    const agent = store.agents.get(id);
    if (!agent) throw notFound(`agent ${id}`);
    return agent;
  };
  const holderOf = ({ agent, channel }: HeldBy): Holder => {
    if (channel === undefined) {
      const found = agentOf(agent ?? "");
      return { by: found.id, project: found.project_id, everywhere: false, accounts: accountsOf(store, found.id) };
    }
    const account = store.settings.read("channels").find((c) => c.id === channel);
    if (!account) throw notFound(`channel ${channel}`);
    return { by: accountHolder(channel), everywhere: true, accounts: [account] };
  };
  /** Its services, each once: an account's are the ones of every project, after those that belong to none. */
  const reached = (h: Holder): Reached[] => {
    const projects = h.everywhere ? [undefined, ...store.projects.list().map((p) => p.id)] : [h.project];
    const all = projects.flatMap((project) => mcp.services(project).map((d) => ({ d, project })));
    const seen = new Set<string>();
    return all.filter(({ d }) => !seen.has(serverApprovalId(d)) && seen.add(serverApprovalId(d)));
  };
  const serviceOf = (h: Holder, service: string): Reached => {
    const found = reached(h).find(({ d }) => serverApprovalId(d) === service);
    if (!found) throw notFound("that service is not connected here");
    return found;
  };
  const stateOf = (h: Holder, g: AttentionGrant): AttentionTool["state"] => {
    if (g.service_id === OWN_SERVICE) {
      const made = own.get(g.tool.name);
      if (!made || !own.now(made)) return "off";
      return own.granted(g) && !choiceProblem(g.tool, g.choice) ? "ready" : "changed";
    }
    const project = h.everywhere ? g.project : h.project;
    const d = mcp.services(project).find((x) => serverApprovalId(x) === g.service_id);
    if (!d) return "off";
    if (!mcp.grantedTool(project, g) || choiceProblem(g.tool, g.choice)) return "changed";
    return mcp.stillOffers(d, g.tool.name, g.key) === false ? "changed" : "ready";
  };
  /** What a service offers here now, each tool with what a grant pins it by. */
  const offered = async (
    h: Holder,
    service: string,
  ): Promise<{ name: string; tool: ServiceTool; key: string; project: string | undefined }[]> => {
    if (service === OWN_SERVICE)
      return own.forAgent(h.project).map(({ own: t, tool, key }) => ({ name: t.name, tool, key, project: h.project }));
    const { d, project } = serviceOf(h, service);
    return (await mcp.describe(d, project))
      .filter((t) => t.name !== d.monitorTool)
      .map((t) => ({ name: d.name, tool: ServiceTool.parse(t), key: mcpApproval(d, t).key, project }));
  };
  /** All of it as it was shown, its words too: a grant's key is only what it takes and where it comes from. */
  const seenOf = (o: { tool: ServiceTool; key: string }) => digest([o.key, o.tool]);
  /** The tool as the owner saw it: one that changed since is not what they are deciding on. */
  const oneOffered = async (h: Holder, service: string, tool: string, seen: string) => {
    const found = (await offered(h, service)).find((t) => t.tool.name === tool);
    if (!found) throw notFound(`tool ${tool}`);
    if (seenOf(found) !== seen) throw conflict(CHANGED);
    return found;
  };
  const shown = (h: Holder, g: AttentionGrant): AttentionTool => ({
    id: g.id,
    service: g.service,
    service_id: g.service_id,
    tool: g.tool.name,
    title: titleOf(g.tool),
    ...described(g.tool),
    reads: reads(g.tool),
    choice: g.choice,
    accounts: accountsFor(h.accounts, g.choice),
    needs_code: byCode(g),
    state: stateOf(h, g),
  });

  return {
    agentOf,
    holderOf,
    reached,
    oneOffered,
    shown,
    /** The connected services it could be given tools of; starts none. */
    services: (h: Holder): Result<"attention.services">["services"] =>
      reached(h).map(({ d, project }) => {
        const name = h.everywhere && project ? store.projects.get(project)?.name : undefined;
        return { id: serverApprovalId(d), name: d.name, ...(name ? { project: name } : {}) };
      }),
    /** One service's tools, each with where the owner would start from. */
    async offers(h: Holder, service: string): Promise<Result<"attention.offers">> {
      if (service !== OWN_SERVICE) serviceOf(h, service);
      try {
        const listed = await offered(h, service);
        const mine = grants.of(h.by).filter((g) => g.service_id === service);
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
    /** Allows the tool as the owner saw it (`seen`), or changes how it is allowed. */
    async allow(h: Holder, w: { service: string; tool: string; seen: string; choice: AttentionChoice }) {
      const { service, tool, seen, choice } = w;
      const { name, tool: kept, key, project } = await oneOffered(h, service, tool, seen);
      const problem = choiceProblem(kept, choice);
      if (problem) throw badRequest(problem);
      const pin = { service_id: service, service: name, key, tool: kept, choice };
      const g = grants.allow(h.by, { ...pin, ...(h.everywhere && project ? { project } : {}) });
      return shown(h, g);
    },
  };
}
export type AttentionOffers = ReturnType<typeof createAttentionOffers>;
