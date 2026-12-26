import { AgentAvatar, type SelectOption } from "@apx/ui";
import { useMemo } from "react";
import { baseName, blobOf } from "../../data/identity.ts";
import { useData } from "../../data/state.ts";
import { availableAgents, channelAgents, servingAgents } from "./agents.ts";

/** Whose agents a channel's picker lists: the owner's own, those made to answer people, or both. */
export type ChannelPick = boolean | "people" | "both";

/**
 * The agents to pick from, grouped by project (global ones first). `projectId` keeps the global agents and that
 * project's; undefined lists every project's. `channel` lists who can be on a channel instead: with the owner, the super-agent and each
 * project's head; with "people", the agents made to answer them; "both", for one person of the owner's choice. `keep`
 * is the agent already chosen.
 */
export function useAgentOptions(
  projectId?: string | undefined,
  all = false,
  globalAgents: "all" | "secretary" = "all",
  channel: ChannelPick = false,
  keep?: string | readonly string[] | undefined,
): SelectOption[] {
  const agents = useData((s) => s.agents);
  const projects = useData((s) => s.projects);
  const kept = typeof keep === "string" ? keep : (keep?.join() ?? "");
  return useMemo(() => {
    const name = (pid: string) => projects.find((p) => p.id === pid)?.name ?? pid;
    const parent = projectId ? projects.find((p) => p.id === projectId)?.parent : undefined;
    const every = Object.values(agents);
    const keeps = kept.split(",");
    const list = !channel
      ? availableAgents(every, projectId, all, globalAgents, parent)
      : [
          ...(channel === true ? [] : servingAgents(every, channel === "people" ? keeps : [])),
          ...(channel === "people"
            ? []
            : channelAgents(every, keeps[0] || undefined).filter((a) => channel === true || !a.serving)),
        ];
    return list.map((a) => ({
      value: a.id,
      label: a.name,
      icon: <AgentAvatar name={a.name} blob={blobOf(a)} size={16} animated={false} />,
      // Those made to answer people belong to no project and share one role: neither tells them apart.
      ...(channel === "people" && a.serving
        ? {}
        : { group: a.project_id ? name(a.project_id) : baseName(), ...(a.role ? { hint: a.role } : {}) }),
    }));
  }, [agents, projects, projectId, all, globalAgents, channel, kept]);
}
