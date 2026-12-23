// Runs the tools the owner made out of a Flow or a file of a project (domain/own-tools.ts). What they are asked goes in
// as data, never as part of a command, and what they answer comes out as outside content. See DECISIONS.md#d-331
import fs from "node:fs";
import path from "node:path";
import type { OwnTool, OwnToolEffect } from "@apx/protocol";
import type { AttentionGrant, ServiceTool } from "./domain/attention-grants.ts";
import { asServiceTool, digest, flowEffect, OWN_PREFIX, OWN_SERVICE, ownToolsRepo } from "./domain/own-tools.ts";
import { worksIn } from "./domain/projects.ts";
import type { Store } from "./domain/store.ts";
import type { GrantedTool } from "./engine/attention-tools.ts";
import { flowFolder } from "./flow-work-steps.ts";
import type { Flows } from "./flows.ts";
import { FILE_BYTES, RUN_MS, runFile, runnable } from "./own-tool-file.ts";
import { isInside, real } from "./paths.ts";
import { cap, untrusted } from "./tools/result.ts";

const RANK: Record<OwnToolEffect, number> = { reads: 0, undoable: 1, for_good: 2 };

/** One as it is now: the tool, what it is pinned by, and how it runs; undefined when its Flow or file is not there. */
type Now = {
  tool: ServiceTool;
  key: string;
  project: string;
  /** What the file says, for one made of a file. */
  text?: string;
  run(args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
};

export function createOwnTools(deps: { store: Store; flows: Pick<Flows, "ask">; home: string }) {
  const { store } = deps;
  const repo = ownToolsRepo(store);

  function now(t: OwnTool): Now | undefined {
    if (t.from.kind === "flow") {
      const id = t.from.flow;
      const flow = store.flows.get(id);
      if (!flow?.enabled || store.flowGraphs.trigger(id) !== "webhook") return undefined;
      const graph = store.flowGraphs.get(id).published;
      if (!graph) return undefined;
      const does = flowEffect(graph);
      const effect = does.open || RANK[t.effect] > RANK[does.effect] ? t.effect : does.effect;
      return {
        tool: asServiceTool(t, effect),
        key: digest([t, graph, effect]),
        project: flow.projectId,
        // One said to be undoable only adds rows: writing over one would lose what was there, maybe someone else's.
        run: (args, signal) => deps.flows.ask(id, args, RUN_MS, { signal, addsOnly: effect !== "for_good" }),
      };
    }
    const { project, file: name } = t.from;
    const folder = store.projects.get(project) && flowFolder(store, deps.home, project);
    const file = folder && fileIn(folder, name);
    if (!folder || !file) return undefined;
    const content = fs.readFileSync(file);
    return {
      tool: asServiceTool(t, t.effect),
      key: digest([t, folder, digest(content)]),
      project,
      text: content.toString("utf8"),
      run: (args, signal) => runFile(file, content, folder, args, signal),
    };
  }
  /** The ones an agent may be given: made of what belongs to where it works. */
  const forAgent = (home: string | undefined) =>
    repo.all().flatMap((t) => {
      const n = now(t);
      return n && worksIn(store.projects, home, n.project) ? [{ own: t, ...n }] : [];
    });

  return {
    ...repo,
    now,
    forAgent,
    /** The tool a grant names, while it still is the one the owner allowed. */
    granted(g: Pick<AttentionGrant, "service_id" | "key" | "tool">): GrantedTool | undefined {
      const own = g.service_id === OWN_SERVICE ? repo.get(g.tool.name) : undefined;
      const n = own && now(own);
      if (!own || !n || n.key !== g.key) return undefined;
      const data = async (args: Record<string, unknown>, o: { signal?: AbortSignal | undefined }) => {
        // What it is made of may have changed since the turn began.
        if (now(own)?.key !== g.key) throw new Error("it changed since it was allowed");
        return n.run(args, o.signal);
      };
      return {
        name: `${OWN_PREFIX}${own.slug}`,
        description: own.about || own.name,
        parameters: n.tool.inputSchema,
        effect: n.tool.annotations?.readOnlyHint === true ? "none" : "external",
        confirm: () => "never",
        deadlineMs: RUN_MS + 5000,
        parse: (args) => ({ ok: true, args }),
        title: () => own.name,
        data,
        async run(args, ctx) {
          const v = await data(args, { signal: ctx.signal });
          return untrusted("own_result", { tool: own.name }, cap(typeof v === "string" ? v : JSON.stringify(v)));
        },
      };
    },
  };
}
export type OwnTools = ReturnType<typeof createOwnTools>;

/** The file a tool names, inside its project's folder also once links are followed. */
function fileIn(folder: string, name: string): string | undefined {
  if (path.isAbsolute(name) || name.includes("\0")) return undefined;
  const file = path.resolve(folder, name);
  try {
    const stat = fs.statSync(file);
    const at = real(file);
    const fits = stat.isFile() && stat.size <= FILE_BYTES && runnable(at);
    return fits && isInside(folder, at) && at !== folder ? at : undefined;
  } catch {
    return undefined;
  }
}
