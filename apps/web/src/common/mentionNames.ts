import type { Agent } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";

const MENTION = /(^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_-]+)/gu;

/** The agent an `@token` names: by its id, or by its slug when only one agent has it. */
function mentioned(token: string, agents: Record<string, Agent>): Agent | undefined {
  const exact = agents[token];
  if (exact) return exact;
  const lower = token.toLowerCase();
  const bySlug = Object.values(agents).filter((a) => a.slug?.toLowerCase() === lower);
  return bySlug.length === 1 ? bySlug[0] : undefined;
}

/**
 * What an "@name" in a message is here: one of the owner's agents, or a hat; `agent` is who to open, unless several
 * share the name or it is a hat. Undefined for anything else (someone on another app, an address).
 */
export function mentionOf(
  name: string,
  agents: Record<string, Agent>,
  former: Record<string, Agent> = {},
): { label: string; agent?: string } | undefined {
  const lower = name.toLowerCase();
  const named = (a: Agent) => a.id === name || a.slug?.toLowerCase() === lower || a.name.toLowerCase() === lower;
  const found = agents[name] ? [agents[name]] : Object.values(agents).filter(named);
  if (found[0]) return { label: found[0].name, ...(found.length === 1 ? { agent: found[0].id } : {}) };
  const hats = Object.values(former).filter((a) => a.is_hat);
  const hat = hats.find((a) => hatName(a).toLowerCase() === lower) ?? hats.find(named);
  return hat && { label: hatName(hat) };
}

/**
 * A line to show where agents were @mentioned by id ("@a1b2c3d4e5f6-security review…"): each mention reads as the
 * agent's name. A leading mention of `addressee` goes, since the row already names who was asked.
 */
export function namedMentions(text: string, agents: Record<string, Agent>, addressee?: string): string {
  const lead = /^\s*@([\p{L}\p{N}_-]+)[\s,:]*/u.exec(text);
  const rest =
    lead && addressee && mentioned(lead[1] ?? "", agents)?.id === addressee ? text.slice(lead[0].length) : text;
  return rest.replace(MENTION, (all, before: string, token: string) => {
    const agent = mentioned(token, agents);
    return agent ? `${before}@${agent.name}` : all;
  });
}

/** "Ramiro → Bruno: " that starts the title of a conversation one agent opened with another. */
export const ASKED = /^[^→\n]*→[^:\n]*:\s*/;

/** A conversation's title to show: its "Ramiro → Bruno: " kept, the request after it with names for mentions. */
export function namedTitle(title: string, agents: Record<string, Agent>, addressee?: string): string {
  const head = ASKED.exec(title)?.[0] ?? "";
  return head + namedMentions(title.slice(head.length), agents, addressee);
}
