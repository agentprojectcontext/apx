// Whether people who are not the owner are answered (DECISIONS.md#d-324).
import type { Store } from "./store.ts";

/**
 * Whether other people are answered where an account, or its rooms, may answer only the owner (`owner_only`): a contact
 * or a room the owner gave an agent of its own (`custom`) still is.
 */
export const answersOthers = (store: Store, owner_only: boolean | undefined, custom: string | undefined): boolean =>
  owner_only !== true || (custom !== undefined && store.agents.active(custom));

const accountOf = (store: Store, channel: string) => store.settings.read("channels").find((c) => c.id === channel);

/** The same for a person's own chat, as the account and the person stand now. */
export function answersPerson(store: Store, channel: string, person: string | undefined): boolean {
  const custom = person ? store.persons.get(person)?.agent_id : undefined;
  return answersOthers(store, accountOf(store, channel)?.owner_only, custom);
}
