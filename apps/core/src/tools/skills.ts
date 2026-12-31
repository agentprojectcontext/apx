// load_skill: an agent reads the know-how a skill brings, when a task matches its one-line description.
import { z } from "zod";
import type { Store } from "../domain/store.ts";
import { projectFocus } from "../domain/work-offers.ts";
import { HAT_OFF, hatAsked, hatLine, hatOn, hatText, wearNamed } from "../engine/hats.ts";
import { notFound } from "../errors.ts";
import {
  agentSkills,
  canonicalSkillName,
  hatSkills,
  readSkillFile,
  type SkillRoots,
  skillFiles,
  skillsFor,
} from "../skills/skills.ts";
import { artifactSources } from "./folders.ts";
import { cap } from "./result.ts";
import { defineTool, type Tool } from "./types.ts";

export function skillTools(store: Store, roots: SkillRoots): Tool[] {
  return [
    defineTool({
      name: "load_skill",
      description:
        "Load a skill's instructions (SKILL.md) by name, or another file it lists (file: relative path). Use it before a task that matches a skill in your catalog.",
      args: z.object({ name: z.string().min(1).max(64), file: z.string().max(300).optional() }),
      effect: "none",
      deadlineMs: 5_000,
      asksFor: (a, ctx) =>
        a.name.startsWith("hat:") && ctx.run
          ? hatAsked(store, ctx.thread.id, ctx.run.id, a.name.slice(4).trim())
          : undefined,
      title: (a) =>
        a.file
          ? `Read ${String(a.file).split(/[\\/]/).at(-1)} from the skill ${a.name}`
          : `Loaded the skill ${String(a.name)}`,
      async run(a, ctx) {
        // The one agent of a project puts on what its other ones were (DECISIONS.md#d-322).
        const agent = store.agents.get(ctx.agent.id) ?? ctx.agent;
        const available = (project: string | undefined) => agentSkills(agent, skillsFor(store, roots, project));
        if (a.name.startsWith("hat:")) {
          const ref = a.name.slice(4).trim();
          const thread = store.threads.get(ctx.thread.id);
          if (!thread) throw notFound(`thread ${ctx.thread.id}`);
          const hat = wearNamed(store, thread, ref === "none" ? null : ref, {
            agent: ctx.agent.id,
            run: ctx.run,
            asked: ctx.asked,
          });
          const line = hatLine(store, thread, store.agents.get(ctx.agent.id) ?? ctx.agent, ctx.callId);
          if (line)
            ctx.upsertPart(
              (p) => p.type === "notice" && p.code.startsWith("hat.") && p.vars?.call === ctx.callId,
              line,
            );
          return hat ? hatText(store, hat, hatSkills(hat, available(thread.project_id)).linked) : HAT_OFF;
        }
        // In Home, the turn "Do it here" started on a project's card reads that project's skills too (DECISIONS.md#d-322).
        const project = ctx.thread.project_id ?? projectFocus(store, ctx.thread, ctx.run.input)?.id;
        const { offered } = hatSkills(hatOn(store, ctx.thread, agent), available(project));
        const skill = offered.find((s) => s.name.toLowerCase() === canonicalSkillName(a.name));
        if (!skill) return `no skill named ${a.name}`;
        // Paths a skill names by placeholder: where this chat's artifact sources live, and the skill's own folder.
        const text = readSkillFile(skill, a.file)
          .replaceAll("{{artifact_sources}}", artifactSources(roots.home, ctx.thread.project_id))
          .replaceAll("{{skill_dir}}", skill.dir);
        const files = a.file ? [] : skillFiles(skill);
        return `${cap(text, 30_000)}${files.length ? `\n\n[files in this skill: ${files.join(", ")}; read one with load_skill file=…]` : ""}`;
      },
    }),
  ];
}
