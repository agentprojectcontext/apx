// Whether people who are not the owner are answered (DECISIONS.md#d-324).
import type { Store } from "./store.ts";

/**
 * Whether other people are answered where an account, or its rooms, may answer only the owner (`owner_only`): a contact
 * or a room the owner gave an agent of its own (`custom`) still is.
 */
export const answersOthers = (store: Store, owner_only: boolean | undefined, custom: string | undefined): boolean =>
  owner_only !== true || (custom !== undefined && store.agents.active(custom));
