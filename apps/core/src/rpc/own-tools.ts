// The tools the owner makes for their agents out of a Flow or a project's file (DECISIONS.md#d-336). Making one gives it
// to nobody: each agent is allowed it apart (rpc/attention.ts).
import { flowEffect, flowInputs } from "../domain/own-tools.ts";
import { worksIn } from "../domain/projects.ts";
import type { Store } from "../domain/store.ts";
import { badRequest, notFound, unauthorized } from "../errors.ts";
import type { OwnTools } from "../own-tools.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";

type Methods = "own_tools.list" | "own_tools.source" | "own_tools.set" | "own_tools.remove";

export function ownToolHandlers(store: Store, own: OwnTools): Pick<Handlers, Methods> {
  const ownerOnly = (ctx: CallContext) => {
    if (ctx.agent || ctx.client || ctx.channel || ctx.flowEvent || ctx.extensionEvent)
      throw unauthorized("only the owner makes tools for other people");
  };
  const homeOf = (id: string | undefined) => {
    if (id === undefined) return undefined;
    const agent = store.agents.get(id);
    if (!agent) throw notFound(`agent ${id}`);
    return agent.project_id;
  };
  return {
    "own_tools.list": ({ agent }) => {
      const home = homeOf(agent);
      const projectOf = (t: ReturnType<typeof own.all>[number]) =>
        t.from.kind === "file" ? t.from.project : store.flows.get(t.from.flow)?.projectId;
      return {
        tools: own
          .all()
          .filter((t) => worksIn(store.projects, home, projectOf(t)))
          .map((t) => ({ ...t, missing: own.now(t) === undefined })),
        flows: store.flows.list().flatMap((f) => {
          if (!f.enabled || !worksIn(store.projects, home, f.projectId)) return [];
          const graph = store.flowGraphs.trigger(f.id) === "webhook" && store.flowGraphs.get(f.id).published;
          if (!graph) return [];
          const { effect, open } = flowEffect(graph);
          return [
            { id: f.id, name: f.name, project: f.projectId, inputs: flowInputs(graph), effect, effect_open: open },
          ];
        }),
      };
    },
    "own_tools.source": ({ slug }) => {
      const made = own.get(slug);
      const text = made && own.now(made)?.text;
      if (text === undefined) throw notFound(`file of ${slug}`);
      return { text };
    },
    "own_tools.set": ({ agent, slug, tool }, ctx) => {
      ownerOnly(ctx);
      if (slug !== undefined && !own.get(slug)) throw notFound(`tool ${slug}`);
      const found = own.now({ ...tool, slug: slug ?? "new" });
      if (!found)
        throw badRequest(
          tool.from.kind === "flow"
            ? "that Flow is off, or does not start from a message sent to it"
            : "there is no such file in the project, or it is too big",
        );
      if (!worksIn(store.projects, homeOf(agent), found.project)) throw badRequest("that belongs to another project");
      return { tool: own.save(tool, slug) };
    },
    "own_tools.remove": ({ slug }, ctx) => {
      ownerOnly(ctx);
      return { removed: own.remove(slug) };
    },
  };
}
