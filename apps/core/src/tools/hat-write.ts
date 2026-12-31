// hat_write: the owner's agents read their hats and write one for them. One the owner asked for is saved at once; any
// other waits on its card for them, since what a hat says is what agents follow (DECISIONS.md#d-349).
import { BASE_PROJECT_ID, HAT_SHAPES, HAT_WORDS_MAX, type HatList, type HatPlan } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import { z } from "zod";
import type { AgentRecord } from "../domain/agents.ts";
import { hatInstructions } from "../domain/hat-options.ts";
import {
  hatBase,
  hatPlaces,
  hatPlans,
  mayUseHats,
  planProjects,
  saveHatPlan,
  writesHats,
} from "../domain/hat-plans.ts";
import { worksForOwner } from "../domain/owner-work.ts";
import { READY_HATS } from "../domain/ready-hats.ts";
import { askedApart } from "../domain/separate-work.ts";
import { newId } from "../domain/sql.ts";
import type { Store } from "../domain/store.ts";
import { ownerRelayed } from "../domain/task-asked.ts";
import { onlyVisible } from "../engine/hidden-text.ts";
import { addedSkills } from "../skills/skills.ts";
import { defineTool, type Tool, type ToolContext } from "./types.ts";

const fold = (s: string) => s.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().trim();

/** By id, short name or name, in any case and without accents. */
const called = <T extends { id: string; name: string; slug?: string | undefined }>(
  list: readonly T[],
  ref: string,
): T | undefined => list.find((x) => x.id === ref || x.slug === ref) ?? list.find((x) => fold(x.name) === fold(ref));

export function hatWriteTool(store: Store): Tool {
  const row = (h: AgentRecord) => ({
    id: h.id,
    name: hatName(h),
    ...(h.description ? { for: h.description } : {}),
    ...(store.myHats.isOff(h.id) ? { off: true } : {}),
  });
  /** The hats projects keep of the agents they had, each in the place that is not the owner's own list. */
  const theirs = () => store.agents.hats(store.projects.list().map((p) => p.id));
  const oneOfTheirs = (ref: string | undefined): AgentRecord | undefined =>
    ref === undefined || called(store.agents.mine(), ref) ? undefined : theirs().find((h) => h.id === ref);
  const place = (h: AgentRecord) => store.projects.get(h.project_id ?? "")?.name;
  const args = z.object({
    hat: z.string().max(120).optional().describe("one there is, by id (or name, the owner's own): alone, reads it"),
    name: z.string().trim().min(1).max(60).optional().describe("what it does, in one or two words"),
    description: z.string().trim().max(200).optional().describe("what it is for, in a line"),
    instructions: z.string().trim().min(1).max(HAT_WORDS_MAX).optional().describe("how to work with it on, whole"),
    skills: z.array(z.string().min(1).max(120)).max(50).optional(),
    prefer_skills: z
      .boolean()
      .optional()
      .describe("prefer, not restrict to, the linked skills; keeps an existing list's mode"),
    shape: z.enum(HAT_SHAPES).optional().describe("its drawing"),
    projects: z
      .array(z.string().max(120))
      .max(50)
      .optional()
      .describe("those that will use it, by id or name: one hat for all"),
    asked: z.boolean().optional().describe("the owner asked for this hat or change, or to tidy them all: saves it now"),
    ready: z.array(z.string().max(60)).max(50).optional().describe("ids of ready ones to add as they are"),
    off: z.array(z.string().max(120)).max(200).optional().describe("ids to turn off: kept, offered nowhere"),
    on: z.array(z.string().max(120)).max(200).optional().describe("ids to turn on again"),
    remove: z.array(z.string().max(120)).max(200).optional().describe("ids to delete, or take out of their project"),
  });
  type Args = z.output<typeof args>;
  const writing = (a: Args) => a.name ?? a.instructions ?? a.description ?? a.skills ?? a.shape ?? a.prefer_skills;
  const lists = (a: Args) => !!(a.ready?.length || a.off?.length || a.on?.length || a.remove?.length);
  const changesTheirs = (a: Args) => writing(a) !== undefined && !!oneOfTheirs(a.hat);
  const known = (ids: readonly string[]): AgentRecord[] => {
    const all = [...store.agents.mine(), ...theirs()];
    return ids.map((id) => {
      const hat = all.find((h) => h.id === id);
      if (!hat) throw new Error(`no hat with the id "${id}": call hat_write with no args for them`);
      return hat;
    });
  };
  const said = (hats: readonly AgentRecord[]) =>
    hats.map((h) => (place(h) ? `${hatName(h)} (${place(h)})` : hatName(h))).join(", ");
  /** Adds what was done to the turn's one list: a hat is there once, as it was left. */
  const note = (ctx: ToolContext, did: HatList["items"][number]["did"], hats: readonly AgentRecord[]) => {
    if (!hats.length) return;
    const before = store.messages
      .ofRun(ctx.thread.id, ctx.run.id)
      .flatMap((m) => m.parts)
      .findLast((p) => p.type === "hat_list");
    const ids = new Set(hats.map((h) => h.id));
    const items = hats.map((h) => {
      const project = place(h);
      return {
        id: h.id,
        name: hatName(h),
        did,
        ...(project ? { project } : {}),
        ...(h.look ? { look: { shape: h.look.shape } } : {}),
      };
    });
    const kept = before?.items.filter((i) => !ids.has(i.id)) ?? [];
    ctx.upsertPart((p) => p.type === "hat_list", { type: "hat_list", items: [...kept, ...items] });
  };
  return defineTool({
    name: "hat_write",
    description:
      "Hats (sombreros): ways of working the owner puts on an agent in Home or a project. Load apx-hats before writing one. No args: every hat, the ready ones and the projects that use them. name + instructions: a new one; with hat, a change to it. asked: saved now, else a card asks the owner. ready, off, on, remove: several at once.",
    args,
    when: (thread) => {
      const agent = store.agents.get(thread.agent_ids[0] ?? "");
      return !!agent && writesHats(store, agent) && worksForOwner(store, thread);
    },
    effect: "local",
    // Taking hats away is read first by the owner, all in one card; the rest of what they set up changes at their word.
    confirm: (a) => (a.remove?.length ? "always" : lists(a) || changesTheirs(a) ? "untrusted" : "never"),
    ownerSetting: (a) => lists(a) || changesTheirs(a),
    explain: (a) => (a.remove?.length ? `Remove these hats: ${said(known(a.remove))}` : undefined),
    asksFor: (a) =>
      a.asked !== false && writing(a) !== undefined && !changesTheirs(a)
        ? {
            act: `${a.hat ? "change" : "make"} the hat (a way of working for the assistant) "${a.name ?? store.agents.get(a.hat ?? "")?.name ?? a.hat}"${a.description ? `, for: ${a.description}` : ""}`,
            claimed: a.asked === true,
          }
        : undefined,
    deadlineMs: 15_000,
    title: (a) =>
      a.remove?.length
        ? "Removed hats"
        : a.off?.length || a.on?.length
          ? "Turned hats on or off"
          : a.instructions || a.name || a.ready?.length
            ? "Wrote a hat"
            : "Looked at the hats",
    check: (a) => {
      known([...(a.remove ?? []), ...(a.off ?? []), ...(a.on ?? [])]);
      const missing = (a.ready ?? []).filter((id) => !READY_HATS.some((h) => h.id === id));
      if (missing.length) throw new Error(`no ready hat ${missing.join(", ")}: call hat_write with no args for them`);
      if (lists(a) && (a.hat || writing(a) !== undefined))
        throw new Error("ready, off, on and remove go in a call of their own, without hat or its text");
    },
    async run(a, ctx) {
      const asOwner = ctx.callAsOwner;
      if (lists(a)) {
        if (!asOwner) return "not run: the owner did not approve it";
        const done: string[] = [];
        if (a.ready?.length) {
          const has = new Set(store.agents.mine().map((h) => fold(h.name)));
          const added = READY_HATS.filter((h) => a.ready?.includes(h.id) && !has.has(fold(h.name)));
          const made = store.tx(() =>
            added.map(({ name, description, instructions, shape }) =>
              store.myHats.save(undefined, {
                name,
                description,
                prompt: instructions,
                skills: [],
                model: undefined,
                shape,
              }),
            ),
          );
          note(ctx, "added", made);
          done.push(added.length ? `added: ${added.map((h) => h.name).join(", ")}` : "the owner already had those");
        }
        const [off, on, gone] = [known(a.off ?? []), known(a.on ?? []), known(a.remove ?? [])];
        for (const h of off) store.myHats.setOff(h.id, true);
        for (const h of on) store.myHats.setOff(h.id, false);
        for (const h of gone) {
          if (h.project_id) await asOwner("agents.archive", { agent: h.id });
          else store.myHats.remove(h.id);
        }
        note(ctx, "off", off);
        note(ctx, "on", on);
        note(ctx, "removed", gone);
        if (off.length) done.push(`turned off: ${said(off)}`);
        if (on.length) done.push(`turned on: ${said(on)}`);
        if (gone.length) done.push(`removed: ${said(gone)}`);
        return done.join("\n");
      }
      const mine = store.agents.mine();
      const old = a.hat ? called(mine, a.hat) : undefined;
      const kept = oneOfTheirs(a.hat);
      if (a.hat && !old && !kept)
        throw new Error(`"${a.hat}" is no hat of the owner's: call hat_write with no args for them and their ids`);
      if (kept) {
        if (writing(a) === undefined)
          return JSON.stringify({
            ...row(kept),
            project: place(kept),
            skills: addedSkills(kept.skills),
            prefer_skills: !!kept.prefer_skills,
            instructions: hatInstructions(kept),
          });
        if (a.projects?.length)
          throw new Error("a project's own hat stays in it: write one of the owner's own to use it elsewhere");
        if (!asOwner) return "not run: the owner did not approve it";
        const name = a.name && onlyVisible(a.name).trim();
        await asOwner("agents.update", {
          agent: kept.id,
          // It is called after its agent's role when it had one.
          ...(name && name !== hatName(kept) ? (hatName(kept) === kept.name ? { name } : { role: name }) : {}),
          ...(a.description === undefined ? {} : { description: onlyVisible(a.description).trim() }),
          ...(a.instructions === undefined ? {} : { prompt: onlyVisible(a.instructions).trim() }),
          ...(a.skills === undefined ? {} : { skills: addedSkills(a.skills.map(onlyVisible)) }),
          prefer_skills: a.prefer_skills ?? (a.skills?.length && !kept.skills?.length ? true : undefined),
        });
        if (a.shape) store.myHats.setLook(kept.id, a.shape);
        note(ctx, "changed", [store.agents.get(kept.id) ?? kept]);
        return `saved: ${name ?? hatName(kept)}, of ${place(kept)}`;
      }
      const writes = writing(a) ?? a.projects;
      if (writes === undefined) {
        const read = old && {
          ...row(old),
          skills: addedSkills(old.skills),
          prefer_skills: !!old.prefer_skills,
          shape: store.settings.read("hat_looks")[old.id],
          instructions: old.prompt,
        };
        const projects = hatPlaces(store).filter((p) => mayUseHats(store, p.id));
        return JSON.stringify(
          read ?? {
            hats: mine.map(row),
            projects: projects.map((p) => ({
              id: p.id,
              name: p.name,
              uses: store.myHats.pick(p.id) === "all" ? "all of the owner's" : "the ones chosen",
              own: store.agents.hats([p.id]).map(row),
            })),
            ready: READY_HATS.map((h) => `${h.id}: ${h.description}`),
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
      const asked = (a.projects ?? []).map((ref) => {
        const found = called(hatPlaces(store), ref);
        if (!found) throw new Error(`no project "${ref}": call hat_write with no args for them`);
        if (!mayUseHats(store, found.id))
          throw new Error(
            `${found.name} has several agents, so it uses no hats: leave it out, and tell the owner it can switch to one agent in its Agents tab`,
          );
        return found;
      });
      const inThread = hatPlans.inThread(store, ctx.thread.id);
      // This turn's own card of the same hat: written again, it is still one card, for every project said so far.
      const earlier = inThread.find(
        ({ part: p, message }) =>
          message.run_id === ctx.run.id &&
          p.state !== "closed" &&
          (old ? p.hat === old.id : !p.hat && fold(p.name) === fold(name)),
      )?.part;
      const uses = new Map(
        [...(earlier ? planProjects(earlier) : []), ...(asked.length || !here ? asked : [here])].map((p) => [
          p.id,
          { id: p.id, name: p.name },
        ]),
      );
      // For the base project alone is for no project in particular, which its card says with no name.
      if (uses.size === 1) uses.delete(BASE_PROJECT_ID);
      const projects = [...uses.values()];
      const plan: HatPlan = {
        type: "hat_plan",
        plan_id: newId("plan"),
        state: "offered",
        ...(old ? { hat: old.id, base: hatBase(store, old) } : {}),
        name,
        description: onlyVisible(a.description ?? old?.description ?? "").trim(),
        instructions,
        skills: addedSkills((a.skills ?? old?.skills ?? []).map(onlyVisible)),
        prefer_skills: a.prefer_skills ?? old?.prefer_skills ?? !old?.skills?.length,
        ...(old?.model_choice?.model ? { model: old.model_choice.model } : {}),
        shape: a.shape ?? (old && store.settings.read("hat_looks")[old.id]) ?? "bowler",
        ...(projects[0] ? { project: projects[0] } : {}),
        ...(projects.length > 1 ? { projects } : {}),
      };
      const replaces = (p: HatPlan) =>
        p.state === "offered" && (old ? p.hat === old.id : !p.hat && fold(p.name) === fold(name));
      for (const card of inThread)
        if (replaces(card.part) && card.message.run_id !== ctx.run.id) hatPlans.set(store, card, { state: "closed" });
      // Words this turn read from outside, or work the owner did not ask for, never become a hat by themselves.
      const wanted = (a.asked || ctx.asked === "meant") && ctx.asked !== "denied" && ownerRelayed(store, ctx.run.id);
      const now = wanted && askedApart(store, ctx) && !ctx.readOutside();
      const { base, ...fresh } = now ? saveHatPlan(store, plan) : { ...plan, ...(wanted ? { goes_on: true } : {}) };
      // One made in this same turn is new to the owner however many times it was touched since.
      const isNew = now && earlier?.state === "saved" && !earlier.base;
      const shown: HatPlan = { ...fresh, ...(base && !isNew ? { base } : {}) };
      ctx.upsertPart((p) => p.type === "hat_plan" && (replaces(p) || p.plan_id === earlier?.plan_id), shown);
      if (!now)
        return `on a card in this chat, not saved: the owner reads it and saves it there. Say so in one line, with what you decided for them${wanted ? "; once they save it you get a turn to go on with the rest, so do not ask them to tell you" : ""}. To correct it, send it again whole with the same name.`;
      const slug = store.agents.get(shown.hat ?? "")?.slug;
      return `saved: hat ${shown.hat} (hat:${slug})${projects.length ? `, used by ${projects.map((p) => p.name).join(", ")}` : ""}. Its card is in this chat, with a button to start a session with it on. If they also asked for work with it, go on now: start_session with owner:true, asked:true, the requested project (omit it for none) and agent:"${shown.hat}".`;
    },
  });
}
