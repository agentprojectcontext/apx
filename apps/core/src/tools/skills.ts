// load_skill: an agent reads the know-how a skill brings, when a task matches its one-line description.
import { z } from "zod";
import type { Store } from "../domain/store.ts";
import { projectFocus } from "../domain/work-offers.ts";
import { HAT_OFF, hatText, wearNamed } from "../engine/hats.ts";
import { notFound } from "../errors.ts";
import { canonicalSkillName, readSkillFile, type SkillRoots, skillFiles, skillsFor } from "../skills/skills.ts";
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
      title: (a) =>
        a.file
          ? `Read ${String(a.file).split(/[\\/]/).at(-1)} from the skill ${a.name}`
          : `Loaded the skill ${String(a.name)}`,
      async run(a, ctx) {
        // The one agent of a project puts on what its other ones were (DECISIONS.md#d-322).
        if (a.name.startsWith("hat:")) {
          const ref = a.name.slice(4).trim();
          const thread = store.threads.get(ctx.thread.id);
          if (!thread) throw notFound(`thread ${ctx.thread.id}`);
          const before = store.threads.context(thread.id).hat;
          const hat = wearNamed(store, thread, ref === "none" ? null : ref, ctx.agent.id);
          if (before !== hat?.id) {
            const code = !hat ? "hat.off" : before ? "hat.changed" : "hat.on";
            const agent = ctx.agent.name;
            ctx.upsertPart((p) => p.type === "notice" && p.code.startsWith("hat.") && p.vars?.call === ctx.callId, {
              type: "notice",
              level: "info",
              code,
              text: hat ? `${agent} put on ${hat.name}` : `${agent} took the hat off`,
              vars: {
                agent,
                ...(hat ? { hat: hat.name, ...hat.look } : {}),
                ...(ctx.callId ? { call: ctx.callId } : {}),
              },
            });
          }
          return hat ? hatText(hat) : HAT_OFF;
        }
        // In Home, the turn "Do it here" started on a project's card reads that project's skills too (DECISIONS.md#d-322).
        const project = ctx.thread.project_id ?? projectFocus(store, ctx.thread, ctx.run.input)?.id;
        const skill = skillsFor(store, roots, project).find((s) => s.name.toLowerCase() === canonicalSkillName(a.name));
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
