// Who takes a proposal the owner accepted with nobody on it. See DECISIONS.md#d-317.
import { teamHead } from "@apx/protocol";
import { lineage, worksIn } from "./projects.ts";
import type { Store } from "./store.ts";

/**
 * The agent an accepted proposal goes to when it has no assignee: the agent that proposed it, when it works in the
 * task's project; else the lead of that project's team (or of its parent's); else the owner's super-agent.
 */
export function acceptedTaker(
  store: Store,
  task: { proposed_by?: string | undefined },
  project: string | undefined,
): string | undefined {
  const fits = (id: string | undefined) => {
    const agent = id ? store.agents.get(id) : undefined;
    return agent && worksIn(store.projects, agent.project_id, project) ? agent.id : undefined;
  };
  const agents = store.agents.list();
  const lead = lineage(store.projects, project)
    .map((id) => teamHead(agents.filter((a) => a.project_id === id))?.agent.id)
    .find(Boolean);
  return fits(task.proposed_by) ?? fits(lead) ?? agents.find((a) => a.kind === "secretary")?.id;
}
