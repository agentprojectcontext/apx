// The tools of connected services an agent may use for people who are not the owner, one by one, as the owner allowed
// them (DECISIONS.md#d-336). A grant holds the tool as the owner saw it: `key` binds it to the service's definition and
// the tool's contract, so a change on the other side turns it off instead of widening it.
import { randomUUID } from "node:crypto";
import { AttentionChoice } from "@apx/protocol";
import { z } from "zod";
import type { Store } from "./store.ts";

/** A service's tool as it listed it; `inputSchema` and `annotations` are kept whole, since `key` covers them. */
export const ServiceTool = z.object({
  name: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: z.record(z.string(), z.unknown()).optional(),
});
export type ServiceTool = z.infer<typeof ServiceTool>;

export const AttentionGrant = z.object({
  id: z.string(),
  /** The service's identity, not its name alone (mcp/approval.ts serverApprovalId). */
  service_id: z.string(),
  service: z.string(),
  key: z.string(),
  tool: ServiceTool,
  /** For an account's: the project whose service it is, since any agent may answer there. */
  project: z.string().optional(),
  choice: AttentionChoice,
  at: z.string(),
});
export type AttentionGrant = z.infer<typeof AttentionGrant>;

/** Who holds a grant: an agent, by its id, or an account, whoever answers there. No agent's id has a colon. */
export const accountHolder = (channel: string): string => `channel:${channel}`;

export function attentionGrants(store: Store) {
  const all = () => store.settings.read("attention_tools");
  const save = (holder: string, grants: AttentionGrant[]) => {
    const { [holder]: _old, ...rest } = all();
    store.settings.write("attention_tools", grants.length ? { ...rest, [holder]: grants } : rest);
  };
  const of = (holder: string): AttentionGrant[] => all()[holder] ?? [];
  return {
    of,
    get: (holder: string, id: string) => of(holder).find((g) => g.id === id),
    /** One grant per tool: allowing it again replaces how it was allowed. */
    allow(holder: string, g: Omit<AttentionGrant, "id" | "at">): AttentionGrant {
      const grant = { ...g, id: `atn_${randomUUID().replaceAll("-", "").slice(0, 16)}`, at: new Date().toISOString() };
      const same = (x: AttentionGrant) => x.service_id === g.service_id && x.tool.name === g.tool.name;
      const list = of(holder);
      const at = list.findIndex(same);
      save(holder, at < 0 ? [...list, grant] : list.map((x, i) => (i === at ? grant : x)));
      return grant;
    },
    remove(holder: string, id: string): boolean {
      const list = of(holder);
      const keep = list.filter((g) => g.id !== id);
      if (keep.length !== list.length) save(holder, keep);
      return keep.length !== list.length;
    },
    /** An agent deleted for good, or an account taken out: its id may be used again. */
    forget: (holder: string) => save(holder, []),
  };
}

/** `on`: the addresses the contact had when the owner wrote it, the only ones it speaks for. */
export const ContactCode = z.object({ code: z.string(), on: z.array(z.string()) });

const addressKey = (channel: string, address: string) => `${channel}:${address}`;

export const contactCode = (store: Store, person: string): string =>
  store.settings.read("contact_codes")[person]?.code ?? "";

/** The code as it stands for one address: one linked to the contact later, by whoever did it, does not inherit it. */
export const codeFor = (store: Store, person: string, channel: string, address: string): string | undefined => {
  const kept = store.settings.read("contact_codes")[person];
  return kept?.on.includes(addressKey(channel, address)) ? kept.code : undefined;
};

export function setContactCode(store: Store, person: string, code: string): void {
  // A contact who is gone leaves no code behind.
  const rest = Object.fromEntries(
    Object.entries(store.settings.read("contact_codes")).filter(([id]) => id !== person && store.persons.get(id)),
  );
  const on = (store.persons.get(person)?.addresses ?? []).map((a) => addressKey(a.channel, a.external_id));
  store.settings.write("contact_codes", code ? { ...rest, [person]: { code, on } } : rest);
}
