// Whether the super-agent answers people who are not the owner (DECISIONS.md#d-324). Off, only an agent the owner
// chose answers them; where none was, what they send is kept, unanswered, and the owner hears it.
import type { Store } from "./store.ts";

/** Whether this agent may answer a contact or a room's people. One that no longer exists answers nobody. */
export function answersOthers(store: Store, agentId: string): boolean {
  if (store.settings.read("others").super_agent) return true;
  const agent = store.agents.get(agentId);
  return agent !== undefined && agent.kind !== "secretary";
}
