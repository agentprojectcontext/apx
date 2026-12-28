// The owner's hats on the phone: read, written and given to projects through the same calls as the panel.
import type { Params, Result } from "../protocol";

export type OwnerHat = Result<"hats.list">["hats"][number];
export type HatPlace = Result<"hats.list">["projects"][number];
export type HatForm = {
  name: string;
  description: string;
  instructions: string;
  skills: string[];
  prefer_skills?: boolean | undefined;
  model?: string | undefined;
  shape: string;
};
/** One read from a file, or a ready one: it may name no drawing. */
export type HatInFile = Omit<HatForm, "shape"> & { shape?: string | undefined };
export type ReadyHat = Result<"hats.ready">["hats"][number];
export type Call = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export const EMPTY_HAT: HatForm = { name: "", description: "", instructions: "", skills: [], shape: "bowler" };

export const listHats = async (call: Call) => (await call("hats.list", {})) as Result<"hats.list">;

export const readyHats = async (call: Call) => ((await call("hats.ready", {})) as Result<"hats.ready">).hats;
/** Adds several of the owner's own at once: all of them or none. */
export const addHats = async (call: Call, hats: readonly HatInFile[]) =>
  ((await call("hats.add", { hats })) as Result<"hats.add">).hats;

/** A hat as it was written, to read it whole or change it. */
export async function readHat(call: Call, hat: OwnerHat): Promise<HatForm> {
  const { prompt } = (await call("agents.get", { agent: hat.id })) as Result<"agents.get">;
  return {
    name: hat.name,
    description: hat.description ?? "",
    instructions: prompt,
    skills: hat.skills ?? [],
    model: hat.model,
    shape: hat.look?.shape ?? EMPTY_HAT.shape,
  };
}

/** Saves one of the owner's, a new one without `hat`, or one a project keeps from an agent it had. */
export async function saveHat(call: Call, form: HatForm, hat?: OwnerHat): Promise<string> {
  const { model, ...rest } = form;
  const words = { ...rest, name: form.name.trim(), description: form.description.trim() };
  if (!hat?.project) {
    const saved = await call("hats.save", {
      ...words,
      ...(model ? { model } : {}),
      ...(hat ? { hat: hat.id } : {}),
    } satisfies Omit<Params<"hats.save">, "shape"> & { shape: string });
    return (saved as Result<"hats.save">).hat.id;
  }
  await call("agents.update", {
    agent: hat.id,
    // It is called after its agent's role when it had one.
    ...(words.name === hat.name ? {} : hat.was ? { role: words.name } : { name: words.name }),
    description: words.description,
    prompt: words.instructions,
  });
  if (words.shape !== hat.look?.shape) await call("hats.look", { hat: hat.id, shape: words.shape });
  return hat.id;
}

/** Lets a project use one of the owner's, or takes it from it: what stays is said by picking the others. */
export async function setHatIn(
  call: Call,
  hats: readonly OwnerHat[],
  project: string,
  hat: string,
  on: boolean,
): Promise<void> {
  const now = hats.flatMap((h) => (!h.project && h.used_in.some((p) => p.id === project) ? [h.id] : []));
  await call("projects.hats_pick", { project, hats: on ? [...now, hat] : now.filter((id) => id !== hat) });
}
