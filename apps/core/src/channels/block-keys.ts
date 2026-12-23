// The ways one person's address may be written on a channel, reduced to keys a block is matched by: the same number
// with or without its prefix, another case, a mail's "+tag", a username instead of an id. See DECISIONS.md#d-323
import { domainToASCII } from "node:url";
import type { CountryCode } from "libphonenumber-js/min";
import { whatsappDigits } from "./phone.ts";
import { normalJid } from "./whatsapp-address.ts";

/** Who wrote, as an adapter knows them: `also` are other ids the platform gives the same person. */
export type Sender = { id: string; handle?: string | undefined; also?: Array<string | null | undefined> | undefined };

/** Kinds that know people by phone number. */
const PHONES: ReadonlySet<string> = new Set(["whatsapp", "signal", "sms", "imessage"]);
/** Kinds whose sender carries a username besides a lasting id: a block by username also takes the id it is seen with. */
const LEARNS: ReadonlySet<string> = new Set(["whatsapp", "signal", "telegram", "discord", "twitch", "mattermost"]);
/** Kinds where a username names one person, so it can be blocked before they write. */
const HANDLES: ReadonlySet<string> = new Set(["telegram", "discord", "twitch", "mattermost", "irc", "nextcloud"]);
/** Kinds with nobody to block: only the owner writes on them. */
const OWNER_ONLY_KINDS: ReadonlySet<string> = new Set(["ntfy"]);

const PHONE = /^\+?\d{6,16}$/;
const MAIL = /^[^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+$/;

/** One number however it is written: Argentina's mobile 9, Mexico's old 1 and Brazil's ninth digit come and go. */
function phoneKey(number: string): string {
  let d = number.replace(/\D/g, "").replace(/^00/, "");
  if (/^54[1-8]\d{9}$/.test(d)) d = `549${d.slice(2)}`;
  else if (/^521\d{10}$/.test(d)) d = `52${d.slice(3)}`;
  else if (/^55\d{2}[6-9]\d{7}$/.test(d)) d = `${d.slice(0, 4)}9${d.slice(4)}`;
  return `tel:${d}`;
}

/** What companies' domains hang from in many countries ("co.uk", "com.ar"): blocking it would block them all. */
const SHARED =
  /^((ac|co|com|edu|gob|gouv|gov|gub|gv|mil|net|org)\.[a-z]{2}|(ltd|me|nhs|plc|sch)\.uk|(go|ne|or)\.(jp|kr)|(ind|nom)\.br|(int|tur)\.ar|(asn|id)\.au)$/;

/** A domain however it is written: another case, a final dot, or its letters with accents. */
function hostOf(typed: string): string {
  const host = typed.trim().toLowerCase().replace(/\.+$/, "");
  return domainToASCII(host) || host;
}

/** An address's two halves, alone or beside a name as mail apps write it ("Ana <ana@acme.com>"). */
function mailParts(address: string): [box: string, host: string] {
  const alone = (/<([^<>]+)>\s*$/.exec(address)?.[1] ?? address).trim();
  const at = alone.lastIndexOf("@");
  return at < 0 ? [alone.toLowerCase(), ""] : [alone.slice(0, at).toLowerCase(), hostOf(alone.slice(at + 1))];
}

/** A mailbox however it is written: no "+tag", and none of the dots Gmail ignores. */
function mailKeys(address: string): string[] {
  const [box, host] = mailParts(address);
  const domain = host === "googlemail.com" ? "gmail.com" : host;
  const plain = box.split("+")[0] || box;
  return [`mail:${domain === "gmail.com" ? plain.replaceAll(".", "") : plain}@${domain}`];
}

/** A mail's domain and those above it, so blocking "@acme.com" takes "@news.acme.com" too. */
function domainKeys(address: string): string[] {
  const parts = mailParts(address)[1].split(".");
  return parts.slice(0, -1).map((_, i) => `domain:${parts.slice(i).join(".")}`);
}

function idKeys(type: string, id: string): string[] {
  const raw = id.trim();
  if (!raw) return [];
  if (type === "email") return mailKeys(raw);
  if (type === "whatsapp") {
    const jid = normalJid(raw);
    return jid.endsWith("@s.whatsapp.net") ? [phoneKey(jid)] : jid ? [`id:${jid}`] : [];
  }
  if (PHONES.has(type)) {
    const compact = raw.replace(/[\s().-]/g, "");
    if (PHONE.test(compact)) return [phoneKey(compact)];
    if (MAIL.test(raw)) return mailKeys(raw);
  }
  const lower = raw.toLowerCase();
  // Without a lasting id behind them, a nick or a user name is the person's own id too.
  const user =
    type === "irc" ? /^nick:(.+)$/.exec(lower)?.[1] : type === "nextcloud" && !/^guest:/.test(lower) ? lower : "";
  return [`id:${lower}`, ...(user ? [`user:${user}`] : [])];
}

/** Every key someone who writes may be blocked by. */
export function senderKeys(type: string, who: Sender): string[] {
  const ids = [who.id, ...(who.also ?? [])].flatMap((x) => (x ? idKeys(type, x) : []));
  const handle = who.handle?.replace(/^@/, "").toLowerCase();
  return [
    ...new Set([
      ...ids,
      ...(handle && HANDLES.has(type) ? [`user:${handle}`] : []),
      ...(type === "email" ? domainKeys(who.id) : []),
    ]),
  ];
}

/**
 * The lasting ids a block takes once its person is seen, so another username or a hidden number does not get through.
 * On IRC only a signed-in account lasts: a nick is whoever takes it next.
 */
export function learnedKeys(type: string, who: Sender): string[] {
  const ids = [who.id, ...(who.also ?? [])].filter((x) => typeof x === "string");
  if (type === "irc") return ids.filter((x) => /^account:/i.test(x)).flatMap((x) => idKeys(type, x));
  return LEARNS.has(type) ? ids.flatMap((x) => idKeys(type, x)) : [];
}

/** What the owner typed to block, as it is shown and its keys, or why it cannot be read. */
export function typedBlock(
  type: string,
  typed: string,
  country?: CountryCode | undefined,
): { address: string; keys: string[] } | { problem: string } {
  const text = typed.trim();
  if (OWNER_ONLY_KINDS.has(type)) return { problem: "only you write on this channel" };
  if (type === "email") {
    if (/^@[^\s@]+\.[^\s@]*$/.test(text)) {
      const domain = hostOf(text.slice(1));
      return SHARED.test(domain) || !domain.includes(".")
        ? { problem: `"@${domain}" is not one company's domain: many share it` }
        : { address: `@${domain}`, keys: [`domain:${domain}`] };
    }
    const plain = mailParts(text).join("@");
    return MAIL.test(plain)
      ? { address: plain, keys: mailKeys(plain) }
      : { problem: `"${text}" is not an email address or an @domain` };
  }
  if (PHONES.has(type)) {
    const jid = type === "whatsapp" && text.includes("@") ? normalJid(text) : "";
    if (jid && !jid.endsWith("@s.whatsapp.net"))
      return jid.endsWith("@lid")
        ? { address: jid, keys: idKeys(type, jid) }
        : { problem: `"${text}" is not a person's address` };
    if (type === "imessage" && MAIL.test(text)) return { address: text.toLowerCase(), keys: mailKeys(text) };
    // A Signal account that hides its number is known by its id; a text's sender may be a short code or a name.
    if (type === "signal" && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(text))
      return { address: text.toLowerCase(), keys: idKeys(type, text) };
    if (type === "sms" && (/^\d{3,6}$/.test(text) || /^(?=.*[a-z])[\w .-]{3,11}$/i.test(text)))
      return { address: text, keys: idKeys(type, text) };
    const n = whatsappDigits(jid ? (jid.split("@")[0] ?? "") : text, { country, stored: Boolean(jid) });
    return "problem" in n ? n : { address: `+${n.digits}`, keys: [phoneKey(n.digits)] };
  }
  return typedUser(type, text);
}

function typedUser(type: string, text: string): { address: string; keys: string[] } | { problem: string } {
  const user = text.replace(/^https?:\/\/(t\.me|(www\.)?twitch\.tv)\//i, "").replace(/^@/, "");
  const byId = (address: string) => ({ address, keys: idKeys(type, address) });
  const byUser = () => ({ address: `@${user.toLowerCase()}`, keys: [`user:${user.toLowerCase()}`] });
  const bad = (what: string) => ({ problem: `"${text}" is not ${what}` });
  switch (type) {
    case "telegram":
      if (/^\d{3,20}$/.test(user)) return byId(user);
      return /^[a-z]\w{3,31}$/i.test(user) ? byUser() : bad("a Telegram @username or numeric id");
    case "discord":
      if (/^\d{15,22}$/.test(user)) return byId(user);
      return /^[a-z0-9._]{2,32}$/i.test(user) ? byUser() : bad("a Discord username or numeric id");
    case "twitch":
      // Digits alone are a username too, never somebody else's numeric id.
      return /^\w{3,25}$/.test(user) ? byUser() : bad("a Twitch username");
    case "mattermost":
      if (/^[a-z0-9]{26}$/.test(user) && !text.startsWith("@")) return byId(user);
      return /^[a-z0-9._-]{1,64}$/i.test(user) ? byUser() : bad("a Mattermost @username or id");
    case "irc":
      if (/^(account|nick):\S+$/i.test(user)) return byId(user.toLowerCase());
      return /^\S{1,64}$/.test(user) ? byUser() : bad("a nick");
    case "nextcloud":
      if (/^guest:\S+$/i.test(user)) return byId(user);
      return /^\S.{0,63}$/.test(user) ? byUser() : bad("a Nextcloud user");
    case "slack":
      return /^[UW][A-Z0-9]{6,}$/i.test(text)
        ? byId(text.toUpperCase())
        : bad("a Slack member id: in Slack, open their profile › Copy member ID (like U012AB3CD)");
    case "matrix":
      return /^@[^\s:]+:\S+$/.test(text) ? byId(text.toLowerCase()) : bad("a Matrix user, like @ana:example.org");
    case "googlechat": {
      const id = text.replace(/^users\//, "");
      return /^\d{5,30}$/.test(id) ? byId(`users/${id}`) : bad("a Google Chat id, like users/1234567890");
    }
    default:
      return /^\S{3,254}$/.test(text) ? byId(text) : bad("an address here");
  }
}
