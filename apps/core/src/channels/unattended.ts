// Who would go without an answer with the super-agent answering only the owner: what the owner reads before and after
// turning it off (DECISIONS.md#d-324). Nothing is moved: each account, contact and room keeps the agent it has.
import type { Unattended } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import { answersInHome, contactAnswerer, roomAnswerer } from "./agent-project.ts";
import type { ChannelConfig } from "./types.ts";

export function unattended(store: Store, configs: readonly ChannelConfig[]): Unattended[] {
  const superAgent = (id: string) => !store.agents.get(id) || answersInHome(store, id);
  const persons = store.persons.list();
  return configs.flatMap((cfg) => {
    // An account that answers only the owner loses nobody.
    if (!cfg.enabled || cfg.owner_only) return [];
    const everyone = superAgent(contactAnswerer(store, cfg, undefined));
    const people = persons.filter(
      (p) =>
        p.role === "contact" &&
        !p.muted &&
        p.addresses.some((a) => a.channel === cfg.id) &&
        superAgent(contactAnswerer(store, cfg, p)),
    ).length;
    const rooms = (cfg.rooms?.off ? [] : (cfg.rooms?.rooms ?? []))
      .filter((r) => r.mode !== "read" && superAgent(roomAnswerer(store, cfg, r)))
      .map((r) => r.name || r.id);
    return everyone || people || rooms.length ? [{ channel: cfg.id, label: cfg.label, everyone, people, rooms }] : [];
  });
}
