// A project's switch to one agent with hats (DECISIONS.md#d-322): what it would change, the switch itself and its
// undo, and the owner's pick of a chat's hat. All of it is the owner's own hand.
import { randomUUID } from "node:crypto";
import { setImmediate as breathe } from "node:timers/promises";
import {
  type AgentRules,
  AUTONOMY_RULES,
  type Autonomy,
  type Hat,
  type HatsLimit,
  type HatsPreview,
} from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import { projectOrchestrator } from "../domain/agent-directory.ts";
import type { AgentRecord } from "../domain/agents.ts";
import { hatNames } from "../domain/hat-names.ts";
import { hatOptions } from "../domain/hat-options.ts";
import type { Store } from "../domain/store.ts";
import { wearNamed } from "../engine/hats.ts";
import { type AllHats, hatsPick } from "../engine/hats-switch.ts";
import { badRequest, conflict, notFound, unauthorized } from "../errors.ts";
import { hatChoice } from "../models/choice.ts";
import { addedSkills } from "../skills/skills.ts";
import { strictestMode } from "../tools/policy.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";

/** Only the owner's own hand, on a device of theirs. */
export const owner = (ctx: CallContext): void => {
  if (ctx.actor !== "human" || ctx.agent || ctx.client || ctx.channel || ctx.flowEvent)
    throw unauthorized("only the owner does this");
};

/** A hat as the apps show it. */
export const hatShown = (store: Store, a: AgentRecord): Hat => ({
  id: a.id,
  name: hatName(a),
  ...(hatName(a) !== a.name ? { was: a.name } : {}),
  slug: a.slug ?? a.id,
  role: a.role,
  ...(a.description ? { description: a.description } : {}),
  ...(a.blob ? { blob: a.blob } : {}),
  ...(a.look ? { look: a.look } : {}),
  ...(a.prefer_skills ? { prefer_skills: true } : {}),
  ...(addedSkills(a.skills).length ? { skills: addedSkills(a.skills) } : {}),
  ...(a.model_choice?.model ? { model: a.model_choice.model, model_used: Boolean(hatChoice(store, a)) } : {}),
});

export function projectHatsHandlers(store: Store, allHats: Pick<AllHats, "start" | "due">) {
  const hatOf = (a: AgentRecord) => hatShown(store, a);
  const teamOf = (project: string) => store.agents.list().filter((a) => a.project_id === project && a.kind === "agent");
  const modeIn = (a: AgentRecord): Autonomy => hatsPick(store, undefined).mode(a.id);
  /** The projects on this list are the ones with someone to turn into a hat. */
  const switchable = () => store.projects.list().filter((p) => !p.hats && teamOf(p.id).length > 1);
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

  /** A hat, or the one agent of a project that has them. */
  function oneOf(id: string): AgentRecord {
    const a = store.agents.get(id);
    if (!a || !(store.agents.isHat(id) || (a.project_id && store.projects.get(a.project_id)?.hats === id)))
      throw notFound(`hat ${id}`);
    return a;
  }

  function preview(project: string, asked?: string): HatsPreview {
    if (store.projectHats.on(project)) throw conflict("the project already works with one agent");
    const team = teamOf(project);
    if (asked && !team.some((a) => a.id === asked)) throw notFound(`agent ${asked} in this project`);
    const plan = store.projectHats.plan(project, hatsPick(store, asked ?? proposed(project, team)));
    const self = team.find((a) => a.id === plan.agent?.id);
    const looks = store.agents.looks(project);
    const going = plan.hats.flatMap((h) => store.agents.get(h.id) ?? []);
    const names = hatNames(going);
    const agents = going.map((a) => {
      const look = looks.get(a.id);
      return { ...a, hat_name: names.get(a.id) ?? a.name, ...(look ? { look } : {}) };
    });
    const byId = new Map(agents.map((a) => [a.id, a]));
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
      answers: agents.flatMap((a) => (plan.answers.includes(a.id) ? [{ id: a.id, name: a.name }] : [])),
      blockers: plan.blockers,
      revision: plan.revision,
    };
  }

  /** Reads each of these projects; the core answers others between one and the next. */
  async function eachOf<P, T>(projects: readonly P[], read: (p: P) => T): Promise<T[]> {
    const out: T[] = [];
    for (const p of projects) {
      out.push(read(p));
      await breathe();
    }
    return out;
  }

  return {
    "projects.hats": ({ project }, ctx) => {
      owner(ctx);
      if (!store.projects.get(project)) throw notFound(`project ${project}`);
      const move = store.projectHats.receipt(project);
      const on = store.projectHats.on(project);
      const agent = store.agents.get(store.projects.get(project)?.hats ?? "");
      const options = hatOptions(store, store.agents.hats([project]), store.myHats.usedIn(project));
      const hats = options.filter((h) => h.project_id);
      const trimmed = [...(agent ? [agent] : []), ...hats].filter((a) =>
        store.hatWords.shown(a.id, a.prompt).parts.some((p) => p.cut),
      );
      return {
        on,
        ...(agent ? { agent: { id: agent.id, name: agent.name } } : {}),
        hats: hats.map(hatOf),
        mine: options.filter((h) => !h.project_id).map(hatOf),
        uses: store.myHats.pick(project) === "all" ? ("all" as const) : ("chosen" as const),
        ...(move ? { move } : {}),
        trimmed: trimmed.map((a) => a.id),
      };
    },
    "projects.hat_words": ({ agent }, ctx) => {
      owner(ctx);
      const a = oneOf(agent);
      return store.hatWords.shown(a.id, a.prompt);
    },
    "projects.hat_words_set": ({ agent, original }, ctx) => {
      owner(ctx);
      store.hatWords.useOriginal(oneOf(agent).id, original);
      return {};
    },
    "projects.hats_preview": ({ project, agent }, ctx) => {
      owner(ctx);
      return preview(project, agent);
    },
    "projects.hats_apply": ({ project, agent, id, revision }, ctx) => {
      owner(ctx);
      return store.projectHats.apply(project, hatsPick(store, agent), id, revision);
    },
    "projects.hats_all": async (_, ctx) => {
      owner(ctx);
      // One switched, or left without a team, while the others were read is not on the list any more.
      const projects = await eachOf(switchable(), ({ id }) => (store.projects.get(id)?.hats ? [] : [preview(id)]));
      const going = store.hatsSwitch.read();
      return { projects: projects.flat(), ...(going ? { switch: going } : {}) };
    },
    "projects.hats_switch": (_, ctx) => {
      owner(ctx);
      const last = store.hatsSwitch.read();
      return { due: allHats.due(), ...(last ? { switch: last } : {}) };
    },
    "projects.hats_seen": ({ id }, ctx) => {
      owner(ctx);
      if (store.hatsSwitch.read()?.id === id) store.hatsSwitch.set({ seen: true });
      return {};
    },
    "projects.hats_start": async ({ id, projects }, ctx) => {
      owner(ctx);
      const can = new Map(switchable().map((p) => [p.id, teamOf(p.id)]));
      const started = store.hatsSwitch.read()?.id === id;
      for (const { project, agent } of started ? [] : projects)
        if (!can.get(project)?.some((a) => a.id === agent)) throw notFound(`agent ${agent} in project ${project}`);
      if (new Set(projects.map((p) => p.project)).size !== projects.length)
        throw badRequest("a project is named twice");
      return allHats.start(
        id,
        started
          ? []
          : await eachOf(projects, (p) => {
              const seen = preview(p.project, p.agent);
              const asks = seen.routines.filter((r) => r.asks_more).map((r) => r.name);
              const answers = seen.answers.map((a) => a.name);
              return { ...p, ...(asks.length ? { asks_more: asks } : {}), ...(answers.length ? { answers } : {}) };
            }),
      );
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
    | "projects.hat_words"
    | "projects.hat_words_set"
    | "projects.hats"
    | "projects.hats_all"
    | "projects.hats_apply"
    | "projects.hats_preview"
    | "projects.hats_restore"
    | "projects.hats_seen"
    | "projects.hats_start"
    | "projects.hats_switch"
    | "threads.hat"
  >;
}
