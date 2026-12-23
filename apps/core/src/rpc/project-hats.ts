// A project's switch to one agent with hats (DECISIONS.md#d-322): what it would change, the switch itself and its
// undo, and which hat a chat has on. All of it is the owner's own hand.
import { randomUUID } from "node:crypto";
import { DEFAULT_AUTONOMY, type Hat, type HatsBlocker, type HatsPreview, SUPER_AGENT_ID } from "@apx/protocol";
import { contactAgentOf } from "../channels/types.ts";
import type { AgentRecord } from "../domain/agents.ts";
import type { Store } from "../domain/store.ts";
import { hatsIn, ownerWears } from "../engine/hats.ts";
import { conflict, notFound, unauthorized } from "../errors.ts";
import { hatChoice } from "../models/choice.ts";
import { modeOf, strictestMode, withProjectAutonomy } from "../tools/policy.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";

export function projectHatsHandlers(store: Store) {
  const owner = (ctx: CallContext): void => {
    if (ctx.actor !== "human" || ctx.agent || ctx.client || ctx.channel || ctx.flowEvent)
      throw unauthorized("only the owner does this");
  };
  const hatOf = (a: AgentRecord): Hat => ({
    id: a.id,
    name: a.name,
    slug: a.slug ?? a.id,
    role: a.role,
    ...(a.blob ? { blob: a.blob } : {}),
    ...(a.autonomy ? { mode: a.autonomy } : {}),
    ...(a.tools?.length ? { tools: a.tools } : {}),
    ...(a.skills?.length ? { skills: a.skills } : {}),
    ...(a.model_choice?.model ? { model: a.model_choice.model, model_used: Boolean(hatChoice(store, a)) } : {}),
  });
  /** The channels one of these agents answers: a hat answers nobody outside, so the owner picks who does first. */
  const answering = (ids: ReadonlySet<string>): string[] =>
    store.settings
      .read("channels")
      .filter((c) =>
        [c.agent_id, contactAgentOf(c), ...(c.rooms?.rooms ?? []).map((r) => r.agent_id)].some(
          (id) => id !== undefined && ids.has(id),
        ),
      )
      .map((c) => c.label);

  function preview(project: string): HatsPreview {
    if (store.projectHats.on(project)) throw conflict("the project already works with one agent");
    const plan = store.projectHats.plan(project);
    const self = store.agents.get(SUPER_AGENT_ID);
    const agents = plan.hats.flatMap((h) => store.agents.get(h.id) ?? []);
    const byId = new Map(agents.map((a) => [a.id, a]));
    const modeIn = (a: AgentRecord | undefined) => (a ? modeOf(withProjectAutonomy(store, a)) : DEFAULT_AUTONOMY);
    const channels = answering(new Set(byId.keys()));
    const people = plan.blockers.find((b) => b.code === "answers_channel");
    const blockers: Array<{ code: HatsBlocker; names: string[] }> = [
      ...plan.blockers.filter((b) => b !== people),
      ...(people || channels.length
        ? [{ code: "answers_channel" as const, names: [...channels, ...(people?.names ?? [])] }]
        : []),
    ];
    return {
      id: randomUUID(),
      project: plan.project.id,
      project_name: plan.project.name,
      ...(self ? { agent: { id: self.id, name: self.name } } : {}),
      hats: agents.map(hatOf),
      notes: plan.memories.length,
      notes_apart: plan.apart,
      tasks: plan.tasks.length,
      chats: plan.threads.length,
      chats_read_only: plan.records.length,
      routines: plan.routines.map((r) => {
        const hat = byId.get(r.hat);
        const own = store.routines.get(r.id)?.autonomy;
        const before = own ?? modeIn(hat);
        return {
          id: r.id,
          name: r.name,
          hat: r.hat,
          asks_more: strictestMode(own ?? modeIn(self), modeIn(hat)) !== before,
        };
      }),
      blockers,
      revision: plan.revision,
    };
  }

  return {
    "projects.hats": ({ project }, ctx) => {
      owner(ctx);
      if (!store.projects.get(project)) throw notFound(`project ${project}`);
      const move = store.projectHats.receipt(project);
      return { on: store.projectHats.on(project), hats: hatsIn(store, project).map(hatOf), ...(move ? { move } : {}) };
    },
    "projects.hats_preview": ({ project }, ctx) => {
      owner(ctx);
      return preview(project);
    },
    "projects.hats_apply": ({ project, id, revision }, ctx) => {
      owner(ctx);
      return store.tx(() => {
        const agents = store.agents.list().filter((a) => a.project_id === project);
        const channels = store.projectHats.on(project) ? [] : answering(new Set(agents.map((a) => a.id)));
        if (channels.length) throw conflict(`its agents answer ${channels.join(", ")}: choose who answers there first`);
        return store.projectHats.apply(project, id, revision);
      });
    },
    "projects.hats_restore": ({ project }, ctx) => {
      owner(ctx);
      return store.projectHats.restore(project);
    },
    "threads.hat": ({ thread, hat }, ctx) => {
      owner(ctx);
      const on = ownerWears(store, thread, hat);
      return on ? { hat: { id: on.id, name: on.name } } : {};
    },
  } satisfies Pick<
    Handlers,
    "projects.hats" | "projects.hats_apply" | "projects.hats_preview" | "projects.hats_restore" | "threads.hat"
  >;
}
