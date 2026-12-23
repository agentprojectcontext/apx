// A project's switch to one agent with hats (DECISIONS.md#d-322): what it would change, the switch itself and its
// undo, and the owner's pick of a chat's hat. All of it is the owner's own hand.
import { randomUUID } from "node:crypto";
import {
  type AgentRules,
  AUTONOMY_RULES,
  type Autonomy,
  type Hat,
  type HatsBlocker,
  type HatsLimit,
  type HatsPreview,
} from "@apx/protocol";
import { contactAgentOf } from "../channels/types.ts";
import { projectOrchestrator } from "../domain/agent-directory.ts";
import type { AgentRecord } from "../domain/agents.ts";
import type { HatsPick } from "../domain/project-hats-plan.ts";
import type { Store } from "../domain/store.ts";
import { wearNamed } from "../engine/hats.ts";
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
    ...(a.look ? { look: a.look } : {}),
    ...(a.skills?.length ? { skills: a.skills } : {}),
    ...(a.model_choice?.model ? { model: a.model_choice.model, model_used: Boolean(hatChoice(store, a)) } : {}),
  });
  /**
   * The channels one of the project's agents answers, the one that stays aside: a hat answers nobody, so the owner
   * picks who does first. One archived or with its file gone still answers, so it counts too.
   */
  const answering = (project: string, stays: string | undefined): string[] => {
    const ids = new Set([...teamOf(project).map((a) => a.id), ...store.projectHats.former(project)]);
    ids.delete(stays ?? "");
    return store.settings
      .read("channels")
      .filter((c) =>
        [c.agent_id, contactAgentOf(c), ...(c.rooms?.rooms ?? []).map((r) => r.agent_id)].some(
          (id) => id !== undefined && ids.has(id),
        ),
      )
      .map((c) => c.label);
  };

  const teamOf = (project: string) => store.agents.list().filter((a) => a.project_id === project && a.kind === "agent");
  /** The mode an agent works in here. In APX "accept edits" does what "auto" does: only another app tells them apart. */
  const modeIn = (a: AgentRecord): Autonomy => {
    const mode = modeOf(withProjectAutonomy(store, a));
    return mode === "accept_edits" ? "auto" : mode;
  };
  const pickOf = (agent: string | undefined): HatsPick => ({
    agent,
    mode: (id) => {
      const a = store.agents.get(id);
      if (!a) throw notFound(`agent ${id}`);
      return modeIn(a);
    },
  });
  /** Who stays, unless the owner picks another: the project's head, else who has worked most in it. */
  function proposed(project: string, team: AgentRecord[]): string | undefined {
    const head = projectOrchestrator(team)?.agent.id;
    if (head) return head;
    const work = new Map(team.map((a) => [a.id, 0]));
    for (const t of store.threads.list({ project_id: project, include_archived: true, limit: null }))
      for (const id of t.agent_ids) if (work.has(id)) work.set(id, (work.get(id) ?? 0) + 1);
    return [...work].sort((a, b) => b[1] - a[1])[0]?.[0];
  }
  const RISKS = ["read", "write", "outside", "irreversible"] as const;
  const HOLDS = { auto: 0, ask: 1, off: 2 } as const;
  /** What held this agent back and will not hold the one that wears it as a hat. */
  function lost(hat: AgentRecord, agent: AgentRecord): HatsLimit[] {
    const [mine, its] = [modeIn(agent), modeIn(hat)];
    const rules = (r: AgentRules | undefined, k: (typeof RISKS)[number]) =>
      HOLDS[r?.[k] ?? AUTONOMY_RULES[mine][k] ?? "auto"];
    const listed = new Set(agent.tools);
    return [
      ...(strictestMode(mine, its) === mine ? [] : [its === "plan" ? ("reads" as const) : ("asks" as const)]),
      ...(hat.tools?.length && !(listed.size && [...listed].every((t) => hat.tools?.includes(t)))
        ? (["tools"] as const)
        : []),
      ...(hat.rules && RISKS.some((k) => hat.rules?.[k] && rules(hat.rules, k) > rules(agent.rules, k))
        ? (["rules"] as const)
        : []),
    ];
  }

  function preview(project: string, asked?: string): HatsPreview {
    if (store.projectHats.on(project)) throw conflict("the project already works with one agent");
    const team = teamOf(project);
    if (asked && !team.some((a) => a.id === asked)) throw notFound(`agent ${asked} in this project`);
    const plan = store.projectHats.plan(project, pickOf(asked ?? proposed(project, team)));
    const self = team.find((a) => a.id === plan.agent?.id);
    const looks = store.agents.looks(project);
    const agents = plan.hats.flatMap((h) => {
      const a = store.agents.get(h.id);
      const look = looks.get(h.id);
      return a ? [{ ...a, ...(look ? { look } : {}) }] : [];
    });
    const byId = new Map(agents.map((a) => [a.id, a]));
    const channels = answering(project, plan.agent?.id);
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
      ...(plan.agent ? { agent: plan.agent } : {}),
      agents: team.map((a) => ({ id: a.id, name: a.name })),
      hats: agents.map(hatOf),
      limits: agents.flatMap((a) => {
        const gone = self ? lost(a, self) : [];
        return gone.length ? [{ hat: a.id, lost: gone }] : [];
      }),
      notes: plan.memories.length,
      notes_apart: plan.apart,
      tasks: plan.tasks.length,
      chats: plan.threads.length,
      chats_read_only: plan.records.length,
      routines: plan.routines.map((r) => {
        const hat = byId.get(r.hat);
        const keeps = r.autonomy ? undefined : plan.keeps[r.hat];
        const before = hat && modeIn(hat);
        const after = self && modeIn(self);
        const asks_more = !r.autonomy && !keeps && !!before && !!after && strictestMode(before, after) !== before;
        return { id: r.id, name: r.name, hat: r.hat, asks_more, ...(keeps ? { keeps } : {}) };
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
      const on = store.projectHats.on(project);
      const agent = store.agents.get(store.projects.get(project)?.hats ?? "");
      return {
        on,
        ...(agent ? { agent: { id: agent.id, name: agent.name } } : {}),
        hats: store.agents.hats([project]).map(hatOf),
        ...(move ? { move } : {}),
      };
    },
    "projects.hats_preview": ({ project, agent }, ctx) => {
      owner(ctx);
      return preview(project, agent);
    },
    "projects.hats_apply": ({ project, agent, id, revision }, ctx) => {
      owner(ctx);
      return store.tx(() => {
        const channels = store.projectHats.on(project) ? [] : answering(project, agent);
        if (channels.length) throw conflict(`its agents answer ${channels.join(", ")}: choose who answers there first`);
        return store.projectHats.apply(project, pickOf(agent), id, revision);
      });
    },
    "projects.hats_restore": ({ project }, ctx) => {
      owner(ctx);
      return store.projectHats.restore(project);
    },
    "threads.hat": ({ thread, hat }, ctx) => {
      owner(ctx);
      const t = store.threads.get(thread);
      if (!t) throw notFound(`thread ${thread}`);
      const on = wearNamed(store, t, hat);
      return on ? { hat: { id: on.id, name: on.name } } : {};
    },
  } satisfies Pick<
    Handlers,
    "projects.hats" | "projects.hats_apply" | "projects.hats_preview" | "projects.hats_restore" | "threads.hat"
  >;
}
