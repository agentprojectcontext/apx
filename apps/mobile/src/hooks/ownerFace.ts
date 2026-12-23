import type { Workspace } from "./useWorkspace";

/** How the app shows its owner: the account signed in on the computer, else the name set in APX ("" when unset). */
export function ownerFace({ owner, account }: Pick<Workspace, "owner" | "account">) {
  return {
    name: account?.name.trim() || owner,
    photo: account?.photo ?? "",
    handle: account?.handle ? `@${account.handle}` : "",
  };
}
