// What a hat may do to an agent's permissions: only make it ask more or do less (DECISIONS.md#d-322). An agent with
// a hat on is judged once as itself and once as each hat, and the strictest answer stands.
import { type AgentRules, type RulePolicy, ToolRisk } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { type Decision, modeOf, outsideList, strictestMode } from "./policy.ts";
import type { Tool } from "./types.ts";

/** Everyone a call answers to: the agent as itself, then as each hat over it. Just the agent when it wears none. */
export const limitsOf = (agent: AgentRecord): readonly AgentRecord[] => agent.limits ?? [agent];

/** The rule that holds under both: off beats ask, and running unasked takes both. */
function bothRules(a: AgentRules | undefined, b: AgentRules | undefined): AgentRules | undefined {
  const out: AgentRules = {};
  for (const risk of ToolRisk.options) {
    const said: Array<RulePolicy | undefined> = [a?.[risk], b?.[risk]];
    if (said.includes("off")) out[risk] = "off";
    else if (said.includes("ask")) out[risk] = "ask";
    else if (said.every((p) => p === "auto")) out[risk] = "auto";
  }
  return Object.keys(out).length ? out : undefined;
}

/** An agent held to another's mode and rules on top of its own. */
function heldTo(agent: AgentRecord, by: AgentRecord): AgentRecord {
  const { rules: _r, ...rest } = agent;
  const rules = bothRules(agent.rules, by.rules);
  return { ...rest, autonomy: strictestMode(modeOf(agent), modeOf(by)), ...(rules ? { rules } : {}) };
}

/**
 * The agent as it acts with these hats on, each in the mode its project gives it. The super-agent answers to the hat
 * itself (its mode, rules, tools and grants); a teammate asked from a chat with a hat on, to its mode and rules.
 */
export function wearing(agent: AgentRecord, hats: readonly AgentRecord[]): AgentRecord {
  if (!hats.length) return agent;
  const held = hats.reduce(heldTo, agent);
  const over = agent.kind === "secretary" ? hats : hats.map((h) => heldTo(agent, h));
  // A hat kept away from the owner's signed-in browser keeps the agent away too: in a profile of its own instead.
  const profile = hats.some((h) => h.browser_profile === "incognito")
    ? "incognito"
    : hats.some((h) => h.browser_profile === "isolated") && agent.browser_profile === "shared"
      ? "isolated"
      : agent.browser_profile;
  return { ...held, browser_profile: profile, limits: [agent, ...over] };
}

/** Which card shows when several ask: one no judge or folder card answers goes first. */
const askRank = (d: Decision): number =>
  d.kind !== "confirm" ? 0 : d.why === "rule" ? 3 : d.why === "always" || d.why === "kept" ? 2 : 1;
const RANK = { allow: 0, confirm: 1, deny: 2 } as const;

/** The answer that lets least. */
export const strictest = (decisions: readonly Decision[]): Decision =>
  decisions.reduce((top, d) =>
    RANK[d.kind] > RANK[top.kind] || (d.kind === top.kind && askRank(d) > askRank(top)) ? d : top,
  );

/**
 * What could free a turn from the hats over it (agent files, the project's mode, APX through its own command) is the
 * owner's say in every mode; a helper's too. The agent as itself (the first limit) goes by its own mode.
 */
export const freesFrom = (limit: AgentRecord, agent: AgentRecord, frees: boolean | undefined): Decision =>
  frees && limitsOf(agent).indexOf(limit) > 0
    ? { kind: "confirm", why: "always", reason: "this could change what the hat it has on holds it to" }
    : { kind: "allow" };

/**
 * What a hat says of a tool before its mode and rules: the super-agent's own tools are not its to use, and one its
 * `tools:` does not name asks when it changes something. `known`: every tool APX has, to read its list by;
 * `agent`: who wears it.
 */
export function hatSays(
  tool: Tool,
  args: Record<string, unknown>,
  limit: AgentRecord,
  o: { known: readonly string[]; walled: boolean; agent: string },
): Decision {
  // The agent as itself: its own list is a focus, never a card (DECISIONS.md#d-271).
  if (limit.id === o.agent) return { kind: "allow" };
  const out = outsideList(limit, tool.name, o.known);
  if (out === "super" || (out && o.walled))
    return { kind: "deny", reason: `${tool.name} is not for the hat ${limit.name}; the owner takes it off to use it` };
  if (!out || tool.effect === "none" || tool.reads?.(args) || tool.scratch?.(args)) return { kind: "allow" };
  return { kind: "confirm", why: "rule", reason: `the hat ${limit.name} does not name ${tool.name} among its tools` };
}

/** Our tools that do what another app's own tool of each kind does: a hat that names one of them names it. */
const LIKE: Record<string, readonly string[]> = {
  edit: ["file_edit", "file_write"],
  execute: ["shell"],
  fetch: ["web_read", "web_search"],
};

/**
 * The same for a tool of another agent app's own (Claude Code, Codex), by its kind. One that does something none of
 * ours is known to do is outside any list. `reads`: the call only reads here.
 */
export function hatSaysOfKind(
  kind: string,
  reads: boolean,
  limit: AgentRecord,
  o: { known: readonly string[]; walled: boolean; agent: string },
): Decision {
  if (limit.id === o.agent || reads) return { kind: "allow" };
  if (!(LIKE[kind] ?? [`${kind} (not ours)`]).every((name) => outsideList(limit, name, o.known)))
    return { kind: "allow" };
  const reason = `the hat ${limit.name} does not name this among its tools`;
  return o.walled ? { kind: "deny", reason } : { kind: "confirm", why: "rule", reason };
}
