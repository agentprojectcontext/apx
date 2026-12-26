// What a contact's card changes before it is saved.
import type { Person } from "@apx/protocol";

/** Whether they are answered on their own, after the owner sees it, or not at all. */
export type How = "alone" | "show" | "none";
export const HOW: Record<How, { muted: boolean; supervised: boolean }> = {
  alone: { muted: false, supervised: false },
  show: { muted: false, supervised: true },
  none: { muted: true, supervised: false },
};
export const howOf = (p: Pick<Person, "muted" | "supervised">): How =>
  p.muted ? "none" : p.supervised ? "show" : "alone";

/** What a contact's card changes. Of the rights, only those touched: a value sets one, null gives it back to the account. */
export type Edits = {
  name?: string;
  nickname?: string;
  relation?: Person["relation"] | null;
  note?: string;
  rules?: string;
  agent_id?: string | null;
  how?: How;
  perms?: { [K in keyof Person["perms"]]?: Person["perms"][K] | null };
};

/**
 * Without what is back to how it is saved: kept as an edit, it would put back a right, or an answer, that was taken
 * away somewhere else while the card was open.
 */
export function settled(edits: Edits, saved: Pick<Person, "perms" | "muted" | "supervised">): Edits {
  const { how, perms, ...rest } = edits;
  const left = Object.entries(perms ?? {}).filter(
    ([k, v]) => (v ?? undefined) !== saved.perms[k as keyof Person["perms"]],
  );
  return {
    ...rest,
    ...(how && how !== howOf(saved) ? { how } : {}),
    ...(left.length ? { perms: Object.fromEntries(left) } : {}),
  };
}
