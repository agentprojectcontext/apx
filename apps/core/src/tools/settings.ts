// apx_settings: the super-agent changes what the owner sets up in APX for them, through the owner's own methods, each
// change at the owner's word, run in Auto unless outside content is in the turn (DECISIONS.md#d-267). One tool for every setting,
// read on demand, so the prompt does not grow with the panel (rules/PROMPT_SIZE.md). Which methods it reaches is
// settings-reach.ts's to say. See DECISIONS.md#d-138
// Flows and their tables are the owner's work, not settings: they have apx_flow (flow-tool.ts), built on areaTool here.
import { isMethodName, type MethodName, methods } from "@apx/protocol";
import { z } from "zod";
import type { TemplateRoot } from "../apc/templates.ts";
import type { Store } from "../domain/store.ts";
import type { ProfileRoot } from "../engine/profiles.ts";
import { USAGE } from "./plan-usage.ts";
import { CONTACT_SOURCES } from "./settings-contact-sources.ts";
import { EMAIL } from "./settings-email.ts";
import type { Asks, Params, Setting, SettingsDeps } from "./settings-kit.ts";
import { MCP } from "./settings-mcp.ts";
import { MEDIA } from "./settings-media.ts";
import { MODELS } from "./settings-models.ts";
import { NEW_CHANNEL } from "./settings-new-channel.ts";
import { PEOPLE } from "./settings-people.ts";
import { PUBLIC_ARTIFACTS } from "./settings-public-artifacts.ts";
import { TEAM } from "./settings-team.ts";
import { WORK } from "./settings-work.ts";
import { defineTool, type Tool } from "./types.ts";

/** What the super-agent may read and change, by method. */
export const SETTINGS: Readonly<Record<string, Setting>> = {
  ...PEOPLE,
  ...NEW_CHANNEL,
  ...CONTACT_SOURCES,
  ...TEAM,
  ...WORK,
  ...MEDIA,
  ...MODELS,
  ...MCP,
  ...EMAIL,
  ...USAGE,
  ...PUBLIC_ARTIFACTS,
};

/** The area a method belongs to, as its card's title names it ("Changed a channel"). */
const AREA: Readonly<Record<string, string>> = {
  email: "an email signature",
  contacts: "a contact",
  channels: "a channel",
  imessage: "iMessage",
  owner: "the owner's profile",
  notices: "the notices",
  offers: "work apart from Home",
  agents: "the agents",
  routines: "a routine",
  profiles: "an agent profile",
  secretary: "a secretary capability",
  tasks: "a task",
  threads: "a chat",
  sessions: "the imported sessions",
  projects: "a project",
  memory: "memory",
  activity_review: "activity review",
  discovery: "contextual research",
  skills: "the skills",
  resources: "a project's skills and servers",
  mcp: "an MCP server",
  extensions: "an extension",
  services: "the media services",
  embeddings: "memory's embedding engine",
  models: "the models",
  providers: "a model provider",
  voice: "APX's voice",
  transcription: "transcription",
  surfaces: "a widget",
  stickers: "the stickers",
  environments: "the isolated computer",
  panel: "the panel",
};

/** What a call does, for its card's title in each language: a look, a change, or a removal, and in which area. */
export function settingAct(
  a: { method?: unknown; params?: unknown },
  table: Readonly<Record<string, Setting>> = SETTINGS,
): {
  act: "look" | "change" | "remove";
  area: string;
} {
  const method = typeof a.method === "string" ? a.method : "";
  const s = table[method];
  const area = method.split(".")[0] ?? "";
  if (!s || s.read || s.own?.reads || !a.params) return { act: "look", area };
  return { act: /[._](remove|delete|unregister)$/.test(method) ? "remove" : "change", area };
}

/** The methods of each area ("contacts" → list, set…), the index the agent drills down from. */
function areasOf(table: Readonly<Record<string, Setting>>, deps?: SettingsDeps): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const [m, s] of Object.entries(table)) {
    if (deps && s.offered && !s.offered(deps)) continue;
    const [area = "", ...parts] = m.split(".");
    const verb = parts.join(".");
    by.set(area, [...(by.get(area) ?? []), verb]);
  }
  return by;
}

const empty = (v: unknown) => v === undefined || v === null || v === "";
const same = (a: unknown, b: unknown) => (empty(a) && empty(b)) || JSON.stringify(a) === JSON.stringify(b);
const plain = (v: unknown): v is Params => !!v && typeof v === "object" && !Array.isArray(v);

/** A value on the card, cut at 300 characters unless the setting shows its values whole (Setting.whole). */
const shown = (v: unknown, whole = false) => {
  if (empty(v)) return "(none)";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return `"${!whole && s.length > 300 ? `${s.slice(0, 300)}…` : s}"`;
};

type Words = Readonly<Record<string, (v: unknown) => string>>;

/** The card's lines: each field that changes, before → after, nested settings by their path ("channel.strangers"). */
function changedFields(
  now: Params | undefined,
  p: Params,
  path = "",
  named: readonly string[] = [],
  words: Words = {},
  whole = false,
): string[] {
  const lines = Object.entries(p).flatMap(([k, v]) => {
    // The record's own id names it on the card's first line; only another id is a change.
    if (!path && k === "id" && (!now || same(now.id, v))) return [];
    if (!path && named.includes(k)) return [];
    const word = words[`${path}${k}`];
    if (!now) return [word ? word(v) : `${path}${k}: ${shown(v, whole)}`];
    const was = now[k];
    if (same(was, v)) return [];
    if (word) return [word(v)];
    const inner =
      plain(v) && (plain(was) || empty(was))
        ? changedFields(plain(was) ? was : {}, v, `${path}${k}.`, [], words, whole)
        : [];
    return inner.length ? inner : [`${path}${k}: ${shown(was, whole)} → ${shown(v, whole)}`];
  });
  // Inside a record given back whole (a channel), a worded field left out is dropped (its hours): a change too.
  const dropped = Object.entries(words).flatMap(([w, word]) => {
    const k = w.slice(path.length);
    const gone = path && now && w.startsWith(path) && !k.includes(".") && !empty(now[k]) && !(k in p);
    return gone ? [word(undefined)] : [];
  });
  return [...lines, ...dropped];
}

/** A tool over a table of owner methods: no args lists its areas, a method its fields, method + params runs it. */
export type AreaToolSpec = {
  name: string;
  description: string;
  table: Readonly<Record<string, Setting>>;
  /** The area a method belongs to, as its card's title names it ("Changed a channel"). */
  areas: Readonly<Record<string, string>>;
  /** The card's title for a look. */
  looked: string;
  /** How a change asks when its method does not say (Setting.asks); none: `untrusted` (DECISIONS.md#d-267). */
  asks?: Asks;
  /** The index's last line: what lives elsewhere. */
  elsewhere: string;
};

export function areaTool(spec: AreaToolSpec, deps: SettingsDeps): Tool {
  const { table } = spec;
  const areas = () => areasOf(table, deps);
  /** A method of this tool, or why there is none by that name. */
  const settingOf = (method: string): { name: MethodName; setting: Setting } | string => {
    const setting = table[method];
    if (!setting || !isMethodName(method) || (setting.offered && !setting.offered(deps)))
      return `no method "${method}": call ${spec.name} with no args for the areas`;
    return { name: method, setting };
  };
  const args = z.object({
    method: z.string().trim().min(1).max(60).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  });
  type Args = z.output<typeof args>;
  /** A call that changes something: a setting that is not a read, with what to change. */
  const changes = (a: Args) => {
    const s = a.method ? table[a.method] : undefined;
    return !!s && !s.read && !s.own && a.params !== undefined;
  };
  /** A Flow drawing's change or whole read: the agent's own call, asked only with outside content in the turn. */
  const drafts = (a: Args) => {
    const s = a.method ? table[a.method] : undefined;
    return s?.own?.confirm === "untrusted" && a.params !== undefined;
  };
  const filled = (a: Args) => {
    const s = settingOf(a.method ?? "");
    const p = a.params ?? {};
    return typeof s === "string" ? p : (s.setting.keep?.(p, deps) ?? p);
  };
  const card = (a: Args) => {
    const s = table[a.method ?? ""];
    const p = filled(a);
    const now = s?.now?.(p, deps);
    const words = Object.fromEntries(Object.entries(s?.words ?? {}).map(([k, w]) => [k, (v: unknown) => w(v, deps)]));
    return {
      says: s?.says?.(p, deps) ?? a.method,
      lines: changedFields(now, p, "", s?.named, words, s?.whole),
      known: !!now,
    };
  };
  /** A change to a record that already is so: answered without asking the owner. */
  const unchanged = (a: Args) => {
    if (!changes(a)) return false;
    const c = card(a);
    return c.known && !c.lines.length;
  };
  const real = (a: Args) => changes(a) && !unchanged(a);
  const asks = (a: Args) => {
    const s = table[a.method ?? ""]?.asks ?? spec.asks;
    return typeof s === "function" ? s(filled(a), deps) : s;
  };
  return defineTool({
    name: spec.name,
    description: spec.description,
    args,
    effect: "local",
    // What the owner asked runs in Auto unless outside content is in the turn; what cannot be undone asks there, and a
    // few keep the owner's card in every mode (DECISIONS.md#d-267).
    confirm: (a) =>
      real(a)
        ? asks(a) === undefined || asks(a) === "untrusted"
          ? "untrusted"
          : "always"
        : drafts(a)
          ? "untrusted"
          : "never",
    // Only at the owner's own word, whatever the mode (DECISIONS.md#d-140).
    ownerSetting: real,
    keepsCard: (a) => (real(a) && asks(a) === "card" ? "card" : undefined),
    // Long enough for a reindex or a repo's skills; a read answers at once.
    deadlineMs: 120_000,
    title: (a) => {
      const { act, area } = settingAct(a, table);
      const what = spec.areas[area] ?? "a setting";
      return act === "look" ? spec.looked : `${act === "remove" ? "Removed" : "Changed"} ${what}`;
    },
    // Before the owner is asked: nobody approves a call the method would refuse, or a field that stays theirs.
    check(a) {
      if (!a.method || areas().has(a.method)) return;
      const s = settingOf(a.method);
      if (typeof s === "string") throw new Error(s);
      const own = s.setting.own?.args.safeParse(a.params ?? {});
      if (own && a.params && !own.success)
        throw new Error(`${a.method}: ${own.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
      if (s.setting.read || s.setting.own || !a.params) return;
      const refused = s.setting.refuse?.(a.params, deps);
      if (refused) throw new Error(`${a.method}: ${refused}`);
      const r = methods[s.name].params.safeParse(filled(a));
      if (!r.success)
        throw new Error(`${a.method}: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    },
    explain: (a) => {
      if (!changes(a)) return undefined;
      const c = card(a);
      return [c.says, ...c.lines].filter(Boolean).join("\n");
    },
    async run(a, ctx) {
      if (!a.method)
        return [
          "Areas and their methods; call with method: an area for what each does, a method for its fields.",
          ...[...areas()].map(([area, verbs]) => `- ${area}: ${verbs.join(", ")}`),
          spec.elsewhere,
        ].join("\n");
      const area = areas().get(a.method);
      if (area)
        return area
          .map((verb) => `${a.method}.${verb}`)
          .map((m) => `- ${m}${table[m]?.read ? " (read)" : ""}: ${table[m]?.does}`)
          .join("\n");
      const s = settingOf(a.method);
      if (typeof s === "string") return s;
      if (s.setting.read) return s.setting.read(a.params ?? {}, deps, ctx);
      if (s.setting.own) return a.params ? s.setting.own.run(a.params, deps, ctx) : `${a.method}: ${s.setting.does}`;
      if (!a.params) {
        const { $schema: _, ...schema } = z.toJSONSchema(methods[s.name].params, { io: "input" }) as Params;
        return `${a.method} takes: ${JSON.stringify(schema).slice(0, 4000)}`;
      }
      if (unchanged(a)) return `nothing to change: ${card(a).says} — it already is so.`;
      if (!ctx.callAsOwner) return "not run: the owner did not approve it";
      if (s.setting.owner) return s.setting.owner(filled(a), deps, ctx.callAsOwner);
      const result = await ctx.callAsOwner(s.name, filled(a) as never);
      return `done: ${s.setting.shows?.(result) ?? JSON.stringify(result).slice(0, 1500)}`;
    },
  });
}

export function settingsTools(
  store: Store,
  roots: {
    profiles?: readonly ProfileRoot[];
    templates?: TemplateRoot[];
    publications?: SettingsDeps["publications"];
    variable?: SettingsDeps["variable"];
  } = {},
): Tool[] {
  const deps: SettingsDeps = {
    store,
    profiles: roots.profiles ?? [],
    templates: roots.templates ?? [],
    publications: roots.publications,
    variable: roots.variable,
  };
  return [
    areaTool(
      {
        name: "apx_settings",
        description:
          "Read and change what the owner sets up in APX for them (chats to archive or rename, contacts, channels, their profile, notices, projects, memory, which agents may use the isolated computer…). No args: the areas; method: an area's methods, or a method's fields; method + params: run it. Change only what the owner asks you.",
        table: SETTINGS,
        areas: AREA,
        looked: "Looked at the settings",
        elsewhere:
          "Agents' definitions, routines, Flows and the shared limits have tools of their own. Keys, sign-ins, how far agents may act and the machine APX runs on stay the owner's, in Settings.",
      },
      deps,
    ),
  ];
}
