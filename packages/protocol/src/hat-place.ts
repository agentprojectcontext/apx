import type { Message } from "./domain-messages.ts";

/** Hat notices carry the worker's name even when its routine has a separate display identity. */
export function displayHatNotice(message: Message, speaker?: { name: string; blob?: string | undefined }): Message {
  if (speaker?.blob !== "base-robot" || !message.parts.some((p) => p.type === "notice" && p.code.startsWith("hat.")))
    return message;
  const parts = message.parts.map((p) => {
    if (p.type !== "notice" || !p.code.startsWith("hat.") || typeof p.vars?.agent !== "string") return p;
    const prefix = `${p.vars.agent} `;
    const text = p.text.startsWith(prefix) ? `${speaker.name} ${p.text.slice(prefix.length)}` : p.text;
    return { ...p, text, vars: { ...p.vars, agent: speaker.name } };
  });
  return { ...message, parts };
}

/** The base project's id wherever a project is named (domain-projects.ts); kept here, where the apps read it cheaply. */
export const BASE_PROJECT_ID = "~default";

type Chat = {
  id: string;
  kind: string;
  agent_ids: readonly string[];
  project_id?: string | undefined;
  engine?: string | undefined;
  worker?: string | undefined;
  channel?: unknown;
  owner_writes?: boolean | undefined;
  no_hats?: boolean | undefined;
};

/** Who answers in a chat. */
type Wearer = { id: string; project_id?: string | undefined; is_hat?: boolean | undefined };

/**
 * Every agent of the base project puts on the owner's hats in its own chats, tasks and runs there, Home included: told
 * by having no project, never by an id or by being the super-agent.
 */
export const isHomeHatChat = (chat: Chat, agent: Wearer | undefined): boolean =>
  !!agent &&
  !agent.project_id &&
  !agent.is_hat &&
  !chat.project_id &&
  !chat.channel &&
  !chat.engine &&
  chat.agent_ids.length === 1 &&
  chat.agent_ids[0] === agent.id &&
  ["home", "agent", "loose", "routine", "task"].includes(chat.kind);

/** Whether an app offers hats in an owner's chat with this agent. The core has the last word (threads.hat). */
export const offersHats = (
  chat: Chat,
  projects: readonly { id: string; hats?: string | undefined }[],
  agent: Wearer | undefined,
): boolean =>
  chat.kind !== "group" &&
  !chat.engine &&
  !chat.worker &&
  !chat.channel &&
  chat.owner_writes !== false &&
  !chat.no_hats &&
  (isHomeHatChat(chat, agent) ||
    projects.some((p) => p.id === chat.project_id && p.hats !== undefined && p.hats === chat.agent_ids[0]));

/** What a hat is called: what it is for, or its agent's name where nothing says that. */
export const hatName = (a: { name: string; hat_name?: string | undefined }): string => a.hat_name ?? a.name;

/** What to write after "@" to name a hat or an agent: its name when it is one word, else its file name or id. */
export const atName = (a: { id: string; name: string; slug?: string | undefined; hat_name?: string | undefined }) =>
  /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(hatName(a)) ? hatName(a) : (a.slug ?? a.id);

type HatAgent = {
  project_id?: string | undefined;
  is_hat?: boolean | undefined;
  hat_duplicate?: boolean | undefined;
  hat_in?: readonly string[] | undefined;
  hat_base?: boolean | undefined;
};
/** Selectable hats of the base project, or a project's own hats followed by the owner's hats it uses. */
export const hatsOf = <A extends HatAgent>(former: readonly A[], project: string | undefined): A[] => {
  const hats = former.filter((a) => a.is_hat && !a.hat_duplicate);
  if (!project) return hats.filter((a) => !a.project_id && a.hat_base !== false);
  return [
    ...hats.filter((a) => a.project_id === project),
    ...hats.filter((a) => !a.project_id && a.hat_in?.includes(project)),
  ];
};

type Face = HatAgent & {
  id: string;
  kind?: string | undefined;
  blob?: string | undefined;
  look?: { shape: string } | undefined;
};

/** An owner's standalone specialty has no identity. Its drawing can outlive it being selectable. */
export const baseFace = (assigned: Face | undefined): boolean =>
  !!assigned &&
  !assigned.project_id &&
  assigned.kind !== "secretary" &&
  !assigned.blob &&
  !!(assigned.is_hat || assigned.look);

/** A routine assigned to a specialty runs under Home's ID. Taking off its hat does not change that assignment. */
export function runBlob(
  chat: Pick<Chat, "kind" | "project_id" | "agent_ids">,
  worker: Face | undefined,
  assigned: Face | undefined,
): string | undefined {
  return chat.kind === "routine" &&
    !chat.project_id &&
    worker?.kind === "secretary" &&
    worker.id === chat.agent_ids[0] &&
    assigned?.id !== worker.id &&
    baseFace(assigned)
    ? "base-robot"
    : worker?.blob;
}

/** Earlier cards put the hat slug on a separate first line. Only match a selectable hat. */
export function offeredHat(
  hats: readonly { id: string; slug?: string | undefined }[],
  brief?: string,
): string | undefined {
  const slug = /^hat:([\w.-]+)\n\n/.exec(brief ?? "")?.[1];
  return slug ? hats.find((h) => h.slug === slug || h.id === slug)?.id : undefined;
}

export function offerText(brief: string | undefined, hat: string | undefined) {
  return hat ? brief?.replace(/^hat:[\w.-]+\n\n/, "") : brief;
}

type HatCalls = {
  call(
    method: "hats.list",
    params: Record<string, never>,
  ): Promise<{
    hats: { id: string; project?: unknown; used_in: { id: string }[] }[];
    projects: { id: string }[];
  }>;
  call(method: "projects.hats_pick", params: { project: string; hats: string[] }): Promise<unknown>;
};
/**
 * Lets a project (the base one without `place`) use one of the owner's hats, if it does not yet: what stays is said by
 * picking the others.
 */
export async function letUseHat(client: HatCalls, place: string | undefined, hat: string): Promise<void> {
  const { hats, projects } = await client.call("hats.list", {});
  const project = place ?? BASE_PROJECT_ID;
  // A core that does not list the base project lets it use them all.
  if (!place && !projects.some((p) => p.id === project)) return;
  const uses = (h: (typeof hats)[number]) => h.used_in.some((p) => p.id === project);
  if (hats.some((h) => h.id === hat && (h.project !== undefined || uses(h)))) return;
  const now = hats.filter((h) => h.project === undefined && uses(h)).map((h) => h.id);
  await client.call("projects.hats_pick", { project, hats: [...now, hat] });
}
