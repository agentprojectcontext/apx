/** `base`, or with the first number that leaves it unlike the names in use ("Reception 2"). */
export function nextName(base: string, used: readonly string[]): string {
  const taken = new Set(used.map((n) => n.toLowerCase()));
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
  return name;
}

/** Whose a new account is: a business one answers whoever writes, a personal one only who the owner accepts. */
export const CHANNEL_LINES = ["business", "personal"] as const;
export type ChannelLine = (typeof CHANNEL_LINES)[number];

/**
 * How a new account starts, the one place each choice is made (DECISIONS.md#d-338): what each line gives someone new, how
 * much it answers in an hour, to each person and in all (at the second the owner is told), who answers unless the owner
 * picks somebody else, whether it may search the web for people, and what it may do for them: only leave the owner, as a
 * task, what it cannot solve (DECISIONS.md#d-344). Until the owner finishes it, an account is as strict as a personal one.
 */
export const NEW_ACCOUNT = {
  business: { strangers: "answer", limits: { per_contact_hour: 20, per_account_hour: 200 } },
  personal: { strangers: "ask" },
  answers: "new",
  research: "off",
  contacts: { requests: true },
} as const;

/** Whose a new account of an app is until the owner says; "owner" is one only they write on. */
export const newAccountLine = (type: string): ChannelLine | "owner" =>
  type === "ntfy" ? "owner" : type === "email" || type === "imessage" ? "personal" : "business";
