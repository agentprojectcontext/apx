// What an agent the owner deletes was doing, handed to the super-agent so nothing is left with nobody on it: the accounts
// and people it answers, its routines and its open tasks. See DECISIONS.md#d-341
import { SUPER_AGENT_ID } from "@apx/protocol";
import { agentProject, contactAnswerer } from "../channels/agent-project.ts";
import type { Channels } from "../channels/manager.ts";
import { type ChannelConfig, contactAgentOf } from "../channels/types.ts";
import type { Store } from "../domain/store.ts";

const boss = (store: Store) => store.agents.list().find((a) => a.kind === "secretary")?.id ?? SUPER_AGENT_ID;

/** An account without `agent`; undefined when it is nowhere on it. A room of its own goes to who answers the account. */
function accountWithout(cfg: ChannelConfig, agent: string, to: string): ChannelConfig | undefined {
  const rooms = cfg.rooms?.rooms.some((r) => r.agent_id === agent);
  if (cfg.agent_id !== agent && contactAgentOf(cfg) !== agent && !rooms) return undefined;
  const { contacts_agent_id: _was, ...rest } = cfg;
  const owners = cfg.agent_id === agent ? to : cfg.agent_id;
  const people = contactAgentOf(cfg) === agent ? to : contactAgentOf(cfg);
  return {
    ...rest,
    agent_id: owners,
    ...(people === owners ? {} : { contacts_agent_id: people }),
    ...(cfg.rooms && rooms
      ? {
          rooms: {
            ...cfg.rooms,
            rooms: cfg.rooms.rooms.map(({ agent_id, ...room }) =>
              agent_id && agent_id !== agent ? { ...room, agent_id } : room,
            ),
          },
        }
      : {}),
  };
}

export async function handOver(store: Store, channels: Pick<Channels, "set">, agent: string): Promise<void> {
  const to = boss(store);
  for (const cfg of store.settings.read("channels") as ChannelConfig[]) {
    const next = accountWithout(cfg, agent, to);
    if (!next) continue;
    const { id, ...config } = next;
    await channels.set(id, config);
  }
  store.tx(() => {
    // Someone it answered by the owner's choice is answered like everyone else on each account.
    for (const p of store.persons.list().filter((x) => x.agent_id === agent)) {
      const person = store.persons.update(p.id, { agent_id: null });
      const configs = store.settings.read("channels") as ChannelConfig[];
      store.threads.movePerson(p.id, (channel) => {
        const cfg = configs.find((c) => c.id === channel);
        if (!cfg) return undefined;
        const next = contactAnswerer(store, cfg, person);
        const project = agentProject(store, next);
        return { agent: next, ...(project ? { project } : {}) };
      });
    }
    for (const { id, ...routine } of store.routines.list().filter((r) => r.agent_id === agent))
      store.routines.update(id, { ...routine, next_run_at: routine.next_run_at, agent_id: to });
    // Only whose they are changes: nothing starts by itself, and what waits for the owner goes on waiting.
    for (const task of store.tasks.list({ assignee: agent, state: "open", limit: 10_000 }))
      store.tasks.change(task.id, { assignee: to }, "owner");
  });
}
