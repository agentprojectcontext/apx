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

/** The hats of a project that can be put on, among the agents that are no longer on a team. */
export const hatsOf = <A extends { project_id?: string | undefined; is_hat?: boolean | undefined }>(
  former: readonly A[],
  project: string | undefined,
): A[] => (project ? former.filter((a) => a.is_hat && a.project_id === project) : []);
