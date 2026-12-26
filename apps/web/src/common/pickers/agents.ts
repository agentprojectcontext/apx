import type { Agent } from "@apx/protocol";
import { teamHead } from "@apx/protocol/team-tree";
import { DEFAULT_PID, forWork } from "../../data/identity.ts";

/** Project tasks use their team and the super-agent; the base space keeps its specialists. */
export function availableAgents(
  agents: readonly Agent[],
  projectId?: string,
  all = false,
  globalAgents: "all" | "secretary" = "all",
  /** A subproject's project: its agents work in the subproject too (the base project's: the global ones). */
  parentId?: string,
): Agent[] {
  const baseParent = parentId === DEFAULT_PID;
  return agents
    .filter(forWork)
    .filter((a) =>
      a.project_id
        ? all || a.project_id === projectId || a.project_id === parentId
        : globalAgents === "all" || baseParent || a.kind === "secretary",
    )
    .sort(
      (a, b) =>
        Number(b.kind === "secretary") - Number(a.kind === "secretary") ||
        Number(Boolean(a.project_id)) - Number(Boolean(b.project_id)) ||
        a.name.localeCompare(b.name),
    );
}

/** Who can answer the people on a channel: the agents made for that, and whoever does it now or did (`keep`). */
export const servingAgents = (agents: readonly Agent[], keep: readonly string[] = []): Agent[] =>
  agents.filter((a) => a.serving || keep.includes(a.id)).sort((a, b) => a.name.localeCompare(b.name));

/**
 * Who the owner can talk to on a channel: the super-agent and the head of each project's team. The rest of a team is reached
 * through its head, so a channel's list stays one name per project. `keep` stays listed even when it is none of
 * those, so a channel set some other way still shows who answers.
 */
export function channelAgents(agents: readonly Agent[], keep?: string): Agent[] {
  const teams = new Map<string, Agent[]>();
  for (const a of agents) if (a.project_id) teams.set(a.project_id, [...(teams.get(a.project_id) ?? []), a]);
  const heads = [...teams.values()].flatMap((team) => teamHead(team)?.agent ?? []);
  const listed = [...agents.filter((a) => !a.project_id && a.kind === "secretary"), ...heads];
  const kept = keep && !listed.some((a) => a.id === keep) ? agents.find((a) => a.id === keep) : undefined;
  return [...listed, ...(kept ? [kept] : [])].sort(
    (a, b) =>
      Number(b.kind === "secretary") - Number(a.kind === "secretary") ||
      Number(Boolean(a.project_id)) - Number(Boolean(b.project_id)) ||
      a.name.localeCompare(b.name),
  );
}
