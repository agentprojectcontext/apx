// The owner hears once, in the app's tray, that a project's files moved from .apc/ to .apx/, or why they did not: again
// only when something changed. See DECISIONS.md#d-275
import type { Store } from "../domain/store.ts";
import type { FolderOutcome } from "./folder.ts";

const REF = (project: string) => `agent-folder:${project}`;
/** What this project's owner was last told: a move that keeps stopping on the same thing is not news at every start. */
const TOLD = (project: string) => `agent_folder_told:${project}`;
/** When APX first moved one of this owner's projects: the news entry is told only to them. */
export const FOLDER_MOVED = "agent_folder_moved";

/** Files named in a notice; the rest are counted. */
const NAMED = 3;

function named(files: string[], en: boolean): string {
  const more = files.length - NAMED;
  return `${files.slice(0, NAMED).join(", ")}${more > 0 ? (en ? ` and ${more} more` : ` y ${more} más`) : ""}`;
}

export function tellFolderMove(store: Store, project: { id: string; name: string }, outcome: FolderOutcome): void {
  if (!store.settings.get(FOLDER_MOVED)) store.settings.set(FOLDER_MOVED, new Date().toISOString());
  const state =
    outcome.state === "conflict"
      ? `conflict:${outcome.print}`
      : outcome.state === "failed"
        ? // The copy made aside has a name of its own each time.
          `failed:${outcome.error.replace(/\.moving-[0-9a-f]+/g, "")}`
        : "";
  if (state && store.settings.get(TOLD(project.id)) === state) return;
  store.settings.set(TOLD(project.id), state);
  const en = store.settings.get("owner_language") === "en";
  const kept =
    outcome.state === "moved" && outcome.kept.length
      ? en
        ? " Its git worktrees stay in .apc/."
        : " Sus worktrees de git quedan en .apc/."
      : "";
  const [title, body] =
    outcome.state === "moved"
      ? en
        ? [
            `${project.name}: agents moved to .apx/`,
            `Its agents and settings are now in .apx/ instead of .apc/. If the folder is in git, the change shows as a diff for you to commit.${kept}`,
          ]
        : [
            `${project.name}: agentes movidos a .apx/`,
            `Sus agentes y su configuración ahora están en .apx/ en vez de .apc/. Si la carpeta está en git, el cambio aparece como diff para que lo commitees.${kept}`,
          ]
      : outcome.state === "conflict"
        ? en
          ? [
              `${project.name}: pick which version stays`,
              `There are two versions of ${named(outcome.conflicts, en)}. Open it to see which is newer and pick one; a copy of the other is kept.`,
            ]
          : [
              `${project.name}: elegí qué versión queda`,
              `Hay dos versiones de ${named(outcome.conflicts, en)}. Abrilo para ver cuál es más nueva y elegir; de la otra se guarda una copia.`,
            ]
        : en
          ? [
              `${project.name}: agents not moved`,
              `Not moved (${outcome.error}). It keeps working from .apc/ and tries again at the next start.`,
            ]
          : [
              `${project.name}: no se movieron los agentes`,
              `No se movió (${outcome.error}). Sigue funcionando desde .apc/ y prueba de nuevo en el próximo inicio.`,
            ];
  store.notifications.add({
    kind: "agent",
    level: outcome.state === "moved" ? "info" : "warn",
    ref: REF(project.id),
    title: title as string,
    body: body as string,
  });
}

/** Nothing is left to move (the owner picked, or fixed it by hand): the notice that asked goes. */
export function folderSettled(store: Store, project: string): void {
  if (!store.settings.get(TOLD(project))) return;
  store.settings.set(TOLD(project), "");
  store.notifications.resolve("agent", REF(project));
}
