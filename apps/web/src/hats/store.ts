// Every hat there is and the projects one may be used in, read when a screen that shows them opens and again when the
// team changes.
import type { HatPlace, OwnerHat, Params } from "@apx/protocol";
import { useEffect } from "react";
import { client } from "../data/client.ts";
import { createStore, useSlice } from "../data/createStore.ts";
import { notify } from "../data/notices.ts";
import { useData } from "../data/state.ts";
import { t } from "../i18n/index.ts";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type State = { hats: OwnerHat[]; projects: HatPlace[]; ready: boolean };
const store = createStore<State>({ hats: [], projects: [], ready: false });

export async function loadHats(): Promise<void> {
  try {
    store.set({ ...(await client.call("hats.list", {})), ready: true });
  } catch {
    // What is shown stays; the next change of the team reads it again.
  }
}

export function useHats(): State {
  const former = useData((s) => s.former);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `former` is the signal that a hat changed
  useEffect(() => void loadHats(), [former]);
  return useSlice(store, (s) => s);
}

/** What is said of one saved, whichever kind: a project's own is kept in its agent's record. */
export type HatForm = {
  name: string;
  description: string;
  instructions: string;
  skills: string[];
  prefer_skills?: boolean | undefined;
  model?: string | undefined;
  shape?: string | undefined;
};

/** How a hat works, as it was written. */
export async function hatForm(hat: OwnerHat): Promise<HatForm | undefined> {
  try {
    const { prompt } = await client.call("agents.get", { agent: hat.id });
    return {
      name: hat.name,
      description: hat.description ?? "",
      instructions:
        hat.project && hat.description && prompt.startsWith(`${hat.description}\n\n`)
          ? prompt.slice(hat.description.length + 2)
          : prompt,
      prefer_skills: hat.prefer_skills ?? !hat.skills?.length,
      skills: hat.skills ?? [],
      model: hat.model,
      shape: hat.look?.shape,
    };
  } catch (e) {
    notify(t("hats.error", { error: errText(e) }));
    return undefined;
  }
}

/** Saves one of the owner's, a new one without `hat`, or one a project keeps from an agent it had. */
export const saveForm = (form: HatForm, hat?: OwnerHat): Promise<string | undefined> =>
  change(async () => {
    const shape = form.shape as Params<"hats.look">["shape"] | undefined;
    if (!hat?.project)
      return (await client.call("hats.save", { ...form, shape, ...(hat ? { hat: hat.id } : {}) })).hat.id;
    const { name, description, instructions, skills, model } = form;
    await client.call("agents.update", {
      agent: hat.id,
      // It is called after its agent's role when it had one.
      ...(name === hat.name ? {} : hat.was ? { role: name } : { name }),
      description,
      prompt: instructions,
      prefer_skills: skills.length ? form.prefer_skills : undefined,
      skills,
      ...(model === hat.model ? {} : { model_choice: model ? { model, router: true } : null }),
    });
    if (shape && shape !== hat.look?.shape) await client.call("hats.look", { hat: hat.id, shape });
    return hat.id;
  });

/** Takes a project's own hat out of it, or brings it back. */
export const keepHat = (agent: string, keep: boolean) =>
  change(async () => {
    await client.call(keep ? "agents.restore" : "agents.archive", { agent });
    return true;
  });

/** Runs a change and reads the hats again; says why when it did not go through. */
async function change<R>(run: () => Promise<R>): Promise<R | undefined> {
  try {
    const out = await run();
    await loadHats();
    return out;
  } catch (e) {
    notify(t("hats.error", { error: errText(e) }));
    return undefined;
  }
}

/** Adds several of the owner's own at once: all of them or none. */
export const addHats = (forms: readonly HatForm[]) =>
  change(async () => {
    const hats = forms.map((f) => ({ ...f, shape: f.shape as Params<"hats.look">["shape"] | undefined }));
    return (await client.call("hats.add", { hats })).hats;
  });

/** Off, a hat is kept and nothing offers it. */
export const turnHat = (hat: string, off: boolean) =>
  change(async () => {
    await client.call("hats.off", { hats: [hat], off });
    return true;
  });

export const deleteHat = (hat: string) => change(() => client.call("hats.delete", { hat }));
export const pickHats = (project: string, hats: "all" | string[]) =>
  change(() => client.call("projects.hats_pick", { project, hats }));

/** What the owner keeps out of a project that uses all of theirs is said by picking the others. */
export function setHatIn(project: HatPlace, hat: string, on: boolean) {
  const { hats } = store.get();
  const now = hats.flatMap((h) => (!h.project && h.used_in.some((p) => p.id === project.id) ? [h.id] : []));
  return pickHats(project.id, on ? [...now, hat] : now.filter((id) => id !== hat));
}
