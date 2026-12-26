import type { ChannelDraft } from "../../data/channels.ts";

/** The edits still unsaved once `sent` is saved: those changed after it went out. */
export function keptAfter(now: Partial<ChannelDraft>, sent: Partial<ChannelDraft>): Partial<ChannelDraft> {
  return Object.fromEntries(
    Object.entries(now).filter(([k, v]) => v !== sent[k as keyof ChannelDraft]),
  ) as Partial<ChannelDraft>;
}

type Contacts = NonNullable<ChannelDraft["contacts"]>;

/**
 * The edits with one more. Of what everyone may do only what the owner touched is kept, one thing at a time: a right
 * taken away somewhere else while the settings are open is not given back by saving another.
 */
export function withEdit(
  edits: Partial<ChannelDraft>,
  patch: Partial<ChannelDraft>,
  base: ChannelDraft,
): Partial<ChannelDraft> {
  if (!("contacts" in patch)) return { ...edits, ...patch };
  const { contacts: before, ...rest } = { ...edits, ...patch, contacts: edits.contacts };
  const [now, next] = [drafted(base, edits).contacts ?? {}, patch.contacts ?? {}];
  const touched: Record<string, unknown> = { ...before };
  for (const k of new Set([...Object.keys(now), ...Object.keys(next)]) as Set<keyof Contacts>)
    if (now[k] !== next[k]) touched[k] = next[k];
  const left = Object.entries(touched).filter(([k, v]) => v !== base.contacts?.[k as keyof Contacts]);
  return left.length ? { ...rest, contacts: Object.fromEntries(left) as Contacts } : rest;
}

/** The account with the edits on it. */
export function drafted(base: ChannelDraft, edits: Partial<ChannelDraft>): ChannelDraft {
  if (!edits.contacts) return { ...base, ...edits };
  const contacts = Object.entries({ ...base.contacts, ...edits.contacts }).filter(([, v]) => v !== undefined);
  return { ...base, ...edits, contacts: Object.fromEntries(contacts) as Contacts };
}
