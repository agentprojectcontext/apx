import { SUPER_AGENT_ID } from "./constants.ts";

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

/** Home hats belong to the super-agent's chats and runs outside projects and channels. */
export const isHomeHatChat = (chat: Chat, superAgentId = SUPER_AGENT_ID): boolean =>
  !chat.project_id &&
  !chat.channel &&
  chat.agent_ids.length === 1 &&
  chat.agent_ids[0] === superAgentId &&
  (chat.kind === "agent" || chat.kind === "loose" || chat.kind === "routine");

/** Whether an app offers hats in an owner's chat. The core has the last word (threads.hat). */
export const offersHats = (chat: Chat, projects: readonly { id: string; hats?: string | undefined }[]): boolean =>
  chat.kind !== "group" &&
  !chat.engine &&
  !chat.worker &&
  !chat.channel &&
  chat.owner_writes !== false &&
  !chat.no_hats &&
  (isHomeHatChat(chat) ||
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
};
/** Selectable hats in Home, or a project's own hats followed by the owner's hats it uses. */
export const hatsOf = <A extends HatAgent>(former: readonly A[], project: string | undefined): A[] => {
  const hats = former.filter((a) => a.is_hat && !a.hat_duplicate);
  if (!project) return hats.filter((a) => !a.project_id);
  return [
    ...hats.filter((a) => a.project_id === project),
    ...hats.filter((a) => !a.project_id && a.hat_in?.includes(project)),
  ];
};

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
  }>;
  call(method: "projects.hats_pick", params: { project: string; hats: string[] }): Promise<unknown>;
};
/** Lets a project use one of the owner's hats, if it does not yet: what stays is said by picking the others. */
export async function letUseHat(client: HatCalls, project: string, hat: string): Promise<void> {
  const { hats } = await client.call("hats.list", {});
  const uses = (h: (typeof hats)[number]) => h.used_in.some((p) => p.id === project);
  if (hats.some((h) => h.id === hat && (h.project !== undefined || uses(h)))) return;
  const now = hats.filter((h) => h.project === undefined && uses(h)).map((h) => h.id);
  await client.call("projects.hats_pick", { project, hats: [...now, hat] });
}
