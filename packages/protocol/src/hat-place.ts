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

/**
 * Whether an app offers hats in a chat: it is the owner's own with the one agent of a project (DECISIONS.md#d-322).
 * The core has the last word (threads.hat).
 */
export const offersHats = (chat: Chat, projects: readonly { id: string; hats?: string | undefined }[]): boolean =>
  Boolean(chat.project_id) &&
  chat.kind !== "group" &&
  !chat.engine &&
  !chat.worker &&
  !chat.channel &&
  chat.owner_writes !== false &&
  !chat.no_hats &&
  projects.some((p) => p.id === chat.project_id && p.hats !== undefined && p.hats === chat.agent_ids[0]);

/** What a hat is called: what it is for, or its agent's name where nothing says that. */
export const hatName = (a: { name: string; hat_name?: string | undefined }): string => a.hat_name ?? a.name;

/** What to write after "@" to name a hat or an agent: its name when it is one word, else its file name or id. */
export const atName = (a: { id: string; name: string; slug?: string | undefined; hat_name?: string | undefined }) =>
  /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(hatName(a)) ? hatName(a) : (a.slug ?? a.id);

type HatAgent = {
  project_id?: string | undefined;
  is_hat?: boolean | undefined;
  hat_in?: readonly string[] | undefined;
};
/** The hats that can be put on in a project, among the agents on no team: its own, then the owner's it uses. */
export const hatsOf = <A extends HatAgent>(former: readonly A[], project: string | undefined): A[] => {
  if (!project) return [];
  const hats = former.filter((a) => a.is_hat);
  return [
    ...hats.filter((a) => a.project_id === project),
    ...hats.filter((a) => !a.project_id && a.hat_in?.includes(project)),
  ];
};
