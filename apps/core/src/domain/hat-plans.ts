// The hats an agent wrote and the owner has yet to save, on their cards (DECISIONS.md#d-349).
import { BASE_PROJECT_ID, type HatPlan } from "@apx/protocol";
import { conflict } from "../errors.ts";
import type { AgentRecord } from "./agents.ts";
import { digest } from "./own-tools.ts";
import { planCards } from "./plan-cards.ts";
import type { Store } from "./store.ts";

export const hatPlans = planCards<HatPlan>("hat_plan");

/** A hat as it stands: a change written on something else would undo what the owner did since. */
export const hatBase = (store: Store, hat: AgentRecord): string =>
  digest([
    hat.name,
    hat.description ?? "",
    hat.prompt,
    hat.skills ?? [],
    ...(hat.prefer_skills ? [true] : []),
    hat.model_choice?.model ?? null,
    store.settings.read("hat_looks")[hat.id] ?? null,
  ]);

/** The base project as the owner calls it. */
export const baseName = (store: Store): string => store.settings.read("base_project").name;

/** The places a hat can be given to, by id and name: the base project and the registered ones. */
export const hatPlaces = (store: Store): { id: string; name: string }[] => [
  { id: BASE_PROJECT_ID, name: baseName(store) },
  ...store.projects.list(),
];

/** Whether a project puts hats on: the base one always, another when it works with one agent or never had more. */
export function mayUseHats(store: Store, project: string): boolean {
  if (project === BASE_PROJECT_ID) return true;
  if (store.projects.get(project)?.hats) return true;
  if (store.projectHats.receipt(project)) return false;
  return store.agents.list().filter((a) => a.project_id === project && a.kind === "agent").length === 1;
}

/** Whether an agent writes hats for the owner: the ones that wear them, of the base project or a project's one agent. */
export const writesHats = (store: Store, agent: AgentRecord): boolean =>
  agent.project_id ? store.projects.get(agent.project_id)?.hats === agent.id : !agent.is_hat;

/** The projects a plan is for. */
export const planProjects = (p: HatPlan) => p.projects ?? (p.project ? [p.project] : []);

/** Makes a plan one of the owner's hats and lets its project use it. */
export function saveHatPlan(store: Store, p: HatPlan): HatPlan {
  const old = p.hat ? store.agents.mine().find((h) => h.id === p.hat) : undefined;
  if (p.hat && (!old || hatBase(store, old) !== p.base))
    throw conflict("the hat changed since this was written: ask for it again");
  const hat = store.myHats.save(p.hat, {
    name: p.name,
    description: p.description,
    prompt: p.instructions,
    skills: p.skills,
    prefer_skills: p.prefer_skills,
    model: p.model,
    shape: p.shape,
  });
  // One that stopped using hats since keeps the hat out of it; the hat is saved all the same. For no project in
  // particular, it is the base project's.
  const places = planProjects(p).map((x) => x.id);
  for (const id of places.length ? places : p.hat ? [] : [BASE_PROJECT_ID]) {
    if (!mayUseHats(store, id)) continue;
    const uses = store.myHats.pick(id);
    // One with a single agent starts using hats here, as when the owner picks them (`projects.hats_pick`).
    if (uses !== "all" || (id !== BASE_PROJECT_ID && !store.projects.get(id)?.hats))
      store.myHats.setPick(
        id,
        uses === "all" ? uses : [...uses, hat.id],
        store.agents.list().flatMap((a) => (a.project_id === id && a.kind === "agent" ? [a.id] : [])),
      );
  }
  return { ...p, state: "saved", hat: hat.id };
}
