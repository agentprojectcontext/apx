// The tools the owner makes for an agent out of what they already have: a published Flow or a file of a project. They
// are allowed for other people one by one, like a connected service's (DECISIONS.md#d-336).
import { createHash, randomUUID } from "node:crypto";
import { OwnTool, type OwnToolDraft, type OwnToolEffect } from "@apx/protocol";
import type { FlowGraph, FlowNode } from "@apx/protocol/flow-graph";
import type { ServiceTool } from "./attention-grants.ts";
import type { Store } from "./store.ts";

/** The service they all belong to, beside the connected ones. */
export const OWN_SERVICE = "own";
/** How the model's name of one starts, so its calls are told apart from any other tool's. */
export const OWN_PREFIX = "own_";
const MAX_TOOLS = 200;

export function ownToolsRepo(store: Pick<Store, "settings">) {
  const all = () => store.settings.read("own_tools");
  return {
    all,
    get: (slug: string) => all().find((t) => t.slug === slug),
    save(draft: OwnToolDraft, slug?: string): OwnTool {
      const list = all();
      const old = slug === undefined ? undefined : list.find((t) => t.slug === slug);
      if (!old && list.length >= MAX_TOOLS) throw new Error("There are too many tools: remove one first");
      const tool = OwnTool.parse({ ...draft, slug: old?.slug ?? free(draft.name, list) });
      store.settings.write("own_tools", old ? list.map((t) => (t === old ? tool : t)) : [...list, tool]);
      return tool;
    },
    remove(slug: string): boolean {
      const list = all();
      const keep = list.filter((t) => t.slug !== slug);
      if (keep.length !== list.length) store.settings.write("own_tools", keep);
      return keep.length !== list.length;
    },
  };
}

/** Its name as the model calls it; never changes, or what was allowed would point at another one. */
function free(name: string, list: readonly OwnTool[]): string {
  const base =
    name
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "tool";
  const taken = new Set(list.map((t) => t.slug));
  if (!taken.has(base)) return base;
  return `${base}_${randomUUID().slice(0, 6)}`;
}

/** Steps whose doing APX cannot tell: a command, a call to a system, a write in a database. */
const UNTOLD: ReadonlySet<FlowNode["kind"]> = new Set(["cmd", "http"]);

/**
 * What a drawing does at most, by its steps, and whether the owner may say otherwise: only of a command or a call,
 * which may be a plain look-up.
 */
export function flowEffect(graph: FlowGraph): { effect: OwnToolEffect; open: boolean } {
  let effect: OwnToolEffect = "reads";
  let open = true;
  for (const n of graph.nodes) {
    switch (n.kind) {
      case "webhook":
      case "schedule":
      case "condition":
      case "vars":
      case "js":
      case "table_read":
      case "llm":
        break;
      case "table_write":
        if (effect === "reads") effect = "undoable";
        open = false;
        break;
      case "sql":
        if (n.mode === "read") break;
        effect = "for_good";
        open = false;
        break;
      case "http":
        if (n.method !== "GET") effect = "for_good";
        break;
      default:
        effect = "for_good";
        if (!UNTOLD.has(n.kind)) open = false;
    }
  }
  return { effect, open: open && effect !== "reads" };
}

/** The names a drawing reads of what starts it. */
export function flowInputs(graph: FlowGraph): string[] {
  const names = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(/\$trigger\.([A-Za-z_][A-Za-z0-9_-]*)/g)) if (m[1]) names.add(m[1]);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      const { kind, path } = v as { kind?: unknown; path?: unknown };
      if (kind === "event" && Array.isArray(path) && typeof path[0] === "string") names.add(path[0]);
      Object.values(v).forEach(walk);
    }
  };
  walk(graph.nodes);
  return [...names].slice(0, 20);
}

/** The tool as a service's, so the same rules and limits hold for it. */
export const asServiceTool = (t: OwnTool, effect: OwnToolEffect): ServiceTool => ({
  name: t.slug,
  title: t.name,
  ...(t.about ? { description: t.about } : {}),
  inputSchema: {
    type: "object",
    properties: Object.fromEntries(
      t.inputs.map((i) => [i.name, { type: "string", ...(i.about ? { description: i.about } : {}) }]),
    ),
    required: t.inputs.filter((i) => i.required).map((i) => i.name),
    additionalProperties: false,
  },
  annotations: { readOnlyHint: effect === "reads", destructiveHint: effect === "for_good" },
});

export const digest = (v: unknown): string =>
  createHash("sha256")
    .update(Buffer.isBuffer(v) ? v : JSON.stringify(v))
    .digest("hex");
