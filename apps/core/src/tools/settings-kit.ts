// What a method of apx_settings and apx_flow is made of, and the lookups its cards share: every record named as the owner names
// it in the panel, never by a bare id. The areas are settings-people.ts, settings-team.ts and settings-work.ts.

import type { z } from "zod";
import type { TemplateRoot } from "../apc/templates.ts";
import type { Store } from "../domain/store.ts";
import type { ProfileRoot } from "../engine/profiles.ts";
import type { createPublicationDrafts } from "../public-artifacts/drafts.ts";
import { inlineName } from "./result.ts";
import type { ToolContext } from "./types.ts";

export type Params = Record<string, unknown>;

/** How a settings change waits for the owner, per method (Setting.asks). */
export type Asks = "untrusted" | "always" | "card";

/** What a setting reads besides the store: where profiles and agent templates are found. */
export type SettingsDeps = {
  store: Store;
  profiles: readonly ProfileRoot[];
  templates: TemplateRoot[];
  publications?: ReturnType<typeof createPublicationDrafts> | undefined;
  /** Whether the owner saved a variable by this name, for every project or one of them. */
  variable?: ((name: string) => boolean) | undefined;
};

export type Setting = {
  /** What it does, in the list the agent reads. */
  does: string;
  /** A read: answered from the store, with no confirmation. */
  read?: (p: Params, d: SettingsDeps, caller?: Pick<ToolContext, "agent">) => string;
  /** The card's first line: what changes, named as the owner names it. */
  says?: (p: Params, d: SettingsDeps) => string;
  /** The params that first line already says (the record it names), left off the lines under it. */
  named?: readonly string[];
  /**
   * A field the owner reads in words, not as before → after, by its path ("channel.hours"); undefined: it is dropped;
   * "": the first line already says it.
   */
  words?: Readonly<Record<string, (v: unknown, d: SettingsDeps) => string>>;
  /** The record as it is now, so the card shows each field before and after, and an equal one asks nobody. */
  now?: (p: Params, d: SettingsDeps) => Params | undefined;
  /** The whole record the method needs, from what the agent gave and what the record already has. */
  keep?: (p: Params, d: SettingsDeps) => Params;
  /** Why this call stays the owner's (a field like autonomy, a record that is not there), before anyone is asked. */
  refuse?: (p: Params, d: SettingsDeps) => string | undefined;
  /** What the agent reads back once it ran (default: the method's result). */
  shows?: (result: unknown) => string;
  /**
   * Run as the owner, once they approved the card, when one call is not enough (publish then turn on): what the agent
   * reads back. Without it, the method itself runs with the params `keep` fills.
   */
  owner?: (p: Params, d: SettingsDeps, call: NonNullable<ToolContext["callAsOwner"]>) => Promise<string>;
  /** Its card shows every value whole: a cut could hide what it runs or where a key goes. */
  whole?: true;
  /**
   * How a change asks (DECISIONS.md#d-267). None or `untrusted`: what the owner asked runs in Auto unless outside
   * content is in the turn. `always`: cannot be undone or speaks for the owner, so Auto asks and Total runs it.
   * `card`: on the owner's card in every mode, never granted for good (keys, who reaches the owner, what agents may do).
   */
  asks?: Asks | ((p: Params, d: SettingsDeps) => Asks | undefined);
  /**
   * Run as the agent's own call through the router, not as the owner's: a Flow's drawing, which runs nothing until the
   * owner publishes it. `confirm`: `untrusted` asks the owner only while outside content is in the turn (a change, or
   * a read that hands back a whole drawing); `reads` names it a look (DECISIONS.md#d-174).
   */
  own?: {
    reads?: true;
    confirm: "never" | "untrusted";
    args: z.ZodType;
    run: (
      p: Params,
      d: SettingsDeps,
      ctx: Pick<ToolContext, "call" | "upsertPart" | "run" | "untrusted" | "callId">,
    ) => Promise<string>;
  };
  /** Offered only while this holds (research on): otherwise not listed and not run. */
  offered?: (d: SettingsDeps) => boolean;
};

export const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A field the owner keeps for themselves, refused when the call would change it. */
export function ownersField(p: Params, now: Params | undefined, field: string, why: string): string | undefined {
  if (p[field] === undefined) return undefined;
  if (now && JSON.stringify(now[field] ?? null) === JSON.stringify(p[field] ?? null)) return undefined;
  return `${field} stays the owner's: ${why}`;
}

/** Fields given over what the record has: the method replaces the whole record, so a field left out keeps its value. */
export const merged = (now: Params | undefined, p: Params): Params => ({ ...now, ...p });

export function projectName(store: Store, id: unknown): string {
  if (id === undefined || id === null || id === "") return "the base project";
  const p = store.projects.get(str(id));
  return `the project ${inlineName(p?.name ?? str(id))}`;
}

/** An agent by id or slug, archived ones too. */
export function agentName(store: Store, ref: unknown): string {
  const r = str(ref);
  const a = store.agents.get(r) ?? [...store.agents.list(), ...store.agents.archived()].find((x) => x.slug === r);
  return inlineName(a?.name ?? store.agents.archived().find((x) => x.id === r)?.name ?? r);
}

export const quoted = (text: string | undefined, max = 200) =>
  `"${(text ?? "").replace(/\s+/g, " ").trim().slice(0, max)}${(text?.length ?? 0) > max ? "…" : ""}"`;
