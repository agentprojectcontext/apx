// hat_write: the owner's agents read their hats and write one for them. One the owner asked for is saved at once; any
// other waits on its card for them, since what a hat says is what agents follow (DECISIONS.md#d-349).
import { HAT_SHAPES, HAT_WORDS_MAX, type HatPlan } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import { z } from "zod";
import type { AgentRecord } from "../domain/agents.ts";
import { hatBase, hatPlans, mayUseHats, saveHatPlan } from "../domain/hat-plans.ts";
import { worksForOwner } from "../domain/owner-work.ts";
import { newId } from "../domain/sql.ts";
import type { Store } from "../domain/store.ts";
import { askedForHat } from "../engine/hats.ts";
import { onlyVisible } from "../engine/hidden-text.ts";
import { defineTool, type Tool } from "./types.ts";

const fold = (s: string) => s.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().trim();

/** By id, short name or name, in any case and without accents. */
const called = <T extends { id: string; name: string; slug?: string | undefined }>(
  list: readonly T[],
  ref: string,
): T | undefined => list.find((x) => x.id === ref || x.slug === ref) ?? list.find((x) => fold(x.name) === fold(ref));

export function hatWriteTool(store: Store): Tool {
  const row = (h: AgentRecord) => ({ id: h.id, name: hatName(h), ...(h.description ? { for: h.description } : {}) });
  const args = z.object({
    hat: z.string().max(120).optional().describe("one of the owner's, by id or name: alone, reads it"),
    name: z.string().trim().min(1).max(60).optional().describe("what it does, in one or two words"),
    description: z.string().trim().max(200).optional().describe("what it is for, in a line"),
    instructions: z.string().trim().min(1).max(HAT_WORDS_MAX).optional().describe("how to work with it on, whole"),
    skills: z.array(z.string().min(1).max(120)).max(50).optional(),
    shape: z.enum(HAT_SHAPES).optional().describe("its drawing"),
    project: z.string().max(120).optional().describe("the project that will use it, by id or name"),
    asked: z.boolean().optional().describe("the owner asked for this hat or this change: saves it now"),
  });
  return defineTool({
    name: "hat_write",
    description:
      "Hats (sombreros): ways of working the owner puts on a project's agent. Load apx-hats before writing one. No args: the owner's hats and the projects that use them. name + instructions: a new one; with hat, a change to it. asked: saved now, else a card asks the owner. It shows as a card either way.",
    args,
    // The super-agent, and the one agent of a project, which is who wears them.
    when: (thread) => {
      const agent = store.agents.get(thread.agent_ids[0] ?? "");
      const wears = agent?.project_id && store.projects.get(agent.project_id)?.hats === agent.id;
      return (agent?.kind === "secretary" || Boolean(wears)) && worksForOwner(store, thread);
    },
    effect: "local",
    deadlineMs: 15_000,
    title: (a) => (a.instructions || a.name ? "Wrote a hat" : "Looked at the hats"),
    async run(a, ctx) {
      const mine = store.agents.mine();
      const old = a.hat ? called(mine, a.hat) : undefined;
      if (a.hat && !old)
        throw new Error(`"${a.hat}" is not one of the owner's own hats: call hat_write with no args for them`);
      const writes = a.name ?? a.instructions ?? a.description ?? a.skills ?? a.shape ?? a.project;
      if (writes === undefined) {
        const read = old && {
          ...row(old),
          skills: old.skills ?? [],
          shape: store.settings.read("hat_looks")[old.id],
          instructions: old.prompt,
        };
        const projects = store.projects.list().filter((p) => mayUseHats(store, p.id));
        return JSON.stringify(
          read ?? {
            hats: mine.map(row),
            projects: projects.map((p) => ({
              id: p.id,
              name: p.name,
              uses: store.myHats.pick(p.id) === "all" ? "all of the owner's" : "the ones chosen",
              own: store.agents.hats([p.id]).map(hatName),
            })),
          },
        );
      }
      const name = onlyVisible(a.name ?? old?.name ?? "").trim();
      const instructions = onlyVisible(a.instructions ?? old?.prompt ?? "").trim();
      if (!name || !instructions) throw new Error("a hat needs a name and its instructions");
      const same = mine.find((h) => h.id !== old?.id && fold(h.name) === fold(name));
      if (same)
        throw new Error(
          old
            ? `the owner has another hat called "${same.name}": give this one a different name`
            : `the owner already has the hat "${same.name}" (${same.id}): send hat to change it, or give this one another name`,
        );
      // Its own project, when the one agent of it writes one.
      const here = ctx.agent.project_id && !old ? store.projects.get(ctx.agent.project_id) : undefined;
      const project = !a.project ? here : called(store.projects.list(), a.project);
      if (a.project && !project) throw new Error(`no project "${a.project}": call hat_write with no args for them`);
      if (project && !mayUseHats(store, project.id))
        throw new Error(
          `${project.name} has several agents, so it uses no hats: leave project out, and tell the owner it can switch to one agent in its Agents tab`,
        );
      const plan: HatPlan = {
        type: "hat_plan",
        plan_id: newId("plan"),
        state: "offered",
        ...(old ? { hat: old.id, base: hatBase(store, old) } : {}),
        name,
        description: onlyVisible(a.description ?? old?.description ?? "").trim(),
        instructions,
        skills: (a.skills ?? old?.skills ?? []).map(onlyVisible),
        ...(old?.model_choice?.model ? { model: old.model_choice.model } : {}),
        shape: a.shape ?? (old && store.settings.read("hat_looks")[old.id]) ?? "bowler",
        ...(project ? { project: { id: project.id, name: project.name } } : {}),
      };
      const replaces = (p: HatPlan) =>
        p.state === "offered" && (old ? p.hat === old.id : !p.hat && fold(p.name) === fold(name));
      for (const card of hatPlans.inThread(store, ctx.thread.id))
        if (replaces(card.part) && card.message.run_id !== ctx.run.id) hatPlans.set(store, card, { state: "closed" });
      // Words from outside, or work the owner did not ask for, never become a hat by themselves.
      const now = a.asked === true && !ctx.untrusted() && askedForHat(store, ctx.run);
      const shown = now ? saveHatPlan(store, plan) : plan;
      ctx.upsertPart((p) => p.type === "hat_plan" && replaces(p), shown);
      if (!now)
        return "on a card in this chat, not saved: the owner reads it and saves it there. Say so in one line, with what you decided for them. To correct it, send it again whole with the same name.";
      const slug = store.agents.get(shown.hat ?? "")?.slug;
      return `saved: hat ${shown.hat} (hat:${slug})${project ? `, used by ${project.name}` : ""}. Its card is in this chat, with a button to start a session with it on. If they also asked for work with it, go on now: start_session with owner:true, that project and agent:"${slug}".`;
    },
  });
}
