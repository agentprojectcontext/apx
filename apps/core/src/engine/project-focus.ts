// "Do it here" on a card naming a project brings that project's notes and skills into the one Home turn it starts
// (DECISIONS.md#d-322). Notes are the project's own, as a turn in its chat sees them: never another agent's.
import type { Memory } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import type { ProjectRecord } from "../domain/projects.ts";
import type { Store } from "../domain/store.ts";
import { agentSkills, type SkillRoots, skillsFor } from "../skills/skills.ts";
import type { NoteSearch } from "./memory-index.ts";
import { recallFor } from "./recall.ts";

/** Skills named in the block, the rest left to load_skill by name. */
const SKILLS_SHOWN = 8;

/** The turn's project block: its notes (when memory is on) and its own skills; undefined when it has neither. */
export async function projectFocusBlock(
  store: Store,
  opts: {
    search: (o: NoteSearch) => Promise<Memory[]>;
    roots: SkillRoots;
    agent: AgentRecord;
    thread: string;
    project: ProjectRecord;
    text: string;
    remembers: boolean;
  },
): Promise<string | undefined> {
  const { project, agent } = opts;
  // A fresh view, recorded nowhere: the notes come into this turn only, and later turns of Home never count them shown.
  const notes = opts.remembers
    ? (
        await recallFor(
          store,
          opts.search,
          agent.id,
          { id: opts.thread, project_id: project.id },
          opts.text,
          {},
          0,
          "project",
        )
      ).text
    : undefined;
  const skills = agentSkills(agent, skillsFor(store, opts.roots, project.id)).filter(
    (s) => s.scope === "project" && s.project_id === project.id,
  );
  if (!notes && !skills.length) return undefined;
  const listed = skills
    .slice(0, SKILLS_SHOWN)
    .map((s) => `- ${s.name}: ${s.description.split(/(?<=[.!?])\s/)[0] ?? ""}`);
  return [
    `${project.name}: the owner chose to do its work here, in this turn.`,
    notes ? `Its notes:\n${notes}` : "",
    listed.length ? `Its skills (load_skill by name):\n${listed.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
