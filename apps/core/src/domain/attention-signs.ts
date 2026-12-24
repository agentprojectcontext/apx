// What a field of a service's answer says of whose it is, compared with who is writing (DECISIONS.md#d-336).
import type { AttentionProof } from "@apx/protocol";
import { phoneKey, record, same } from "./attention-proof.ts";
import { AMOUNTS, MAIL, PHONE, wordsOf } from "./attention-words.ts";

/** They name the person a record is about. */
const PERSON = new Set([
  ...["customer", "cust", "client", "buyer", "shopper", "patient", "member", "guest", "subscriber", "person", "people"],
  ...["passenger", "traveler", "traveller", "attendee", "participant", "companion", "friend", "referral", "student"],
  ...["tenant", "holder", "insured", "debtor", "payer", "cliente", "comprador", "paciente", "socio", "miembro"],
  ...["huesped", "persona", "pasajero", "viajero", "asistente", "participante", "acompanante", "invitado", "amigo"],
  ...["referido", "alumno", "inquilino", "titular", "asegurado", "deudor", "pagador"],
]);
/** They may name them, or someone they share it with: the account, the seller's user. */
const SHARED = new Set([
  ...["account", "user", "username", "owner", "contact", "login", "who", "cuenta", "usuario", "contacto", "quien"],
]);
/** The number a country gives a person. */
const PAPERS = new Set([
  ...["dni", "nie", "nif", "passport", "pasaporte", "cedula", "curp", "rfc", "cpf", "cnpj", "ssn", "cuit", "cuil"],
  ...["rut", "documento"],
]);
/** They say nothing of whose they are: "id" is a person's inside "customer", and an order's inside "order". */
const NUMBERS = new Set([
  ...["id", "uuid", "uid", "guid", "code", "number", "num", "no", "nr", "key", "ref", "reference", "document"],
  ...["identifier", "cod", "codigo", "numero", "nro", "referencia", "clave"],
]);
const NAMES = new Set(["name", "fullname", "firstname", "lastname", "surname", "nombre", "apellido"]);
/** What goes beside a phone or a mail without making it someone else's. */
const PLAIN = new Set(["address", "direccion", "home", "work", "main", "primary", "secondary", "principal", "whole"]);
const MEASURES = new Set([...AMOUNTS, "rating", "score", "since", "puntaje"]);
const VOCABULARY = [PERSON, SHARED, PAPERS, NUMBERS, NAMES, PHONE, MAIL];

/** A longer one is text used as a name: nobody can tell what it says, and reading it costs. */
const KEY_CHARS = 80;
const STUCK_CHARS = 24;
const PAPER_NUMBER = /^\d[\d.-]{5,14}$/;
const DATE = /^\d{4}-\d{2}-\d{2}/;
const PICTURE = /\.(?:png|jpe?g|gif|webp|svg|avif)$/i;
const DOMAIN = /\.\p{L}[^.]*$/u;
// Every length is bounded: a service's answer is text of anybody's, up to megabytes of it.
const MAILS =
  /(?<![^\s<>,;:"'()/])[^\s@<>,;:"'()/]{1,64}@[^\s@<>,;:"'()/.!?]{1,63}(?:\.[^\s@<>,;:"'()/.!?]{1,63}){1,8}/g;
/** With its country, a phone is one wherever it is written. */
const PHONES = /\+\d[\d\s().-]{6,24}\d/g;
/** In a field that says it is one, also without it. */
const IN_PHONE = /\+?\d(?:[\s()._-]{0,3}\d){6,14}/g;
/** Long enough to be a phone; a date is not one. */
export const LONG_NUMBER = /^(?!\d{4}-\d{2}-\d{2})(?:[\s().-]*\d){10,15}$/;

const isMail = (x: string) => DOMAIN.test(x) && !PICTURE.test(x);
const mailsIn = (text: string): string[] => (text.includes("@") ? (text.match(MAILS) ?? []).filter(isMail) : []);
const phonesIn = (text: string): string[] => (text.includes("+") ? (text.match(PHONES) ?? []) : []);
const digits = (v: unknown) => String(v).replace(/\D/g, "").replace(/^0+/, "");
/** The same text without the ways of writing it that look alike: wide letters, other dashes, characters that hide. */
const asRead = (v: unknown) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: only plain text is left as it is.
  /^[\x00-\x7f]*$/.test(String(v))
    ? String(v).trim()
    : String(v)
        .normalize("NFKC")
        .replace(/\p{Cf}/gu, "")
        .replace(/\p{Pd}/gu, "-")
        .trim();
/** A number too big to be held exactly reads the same as another one. */
const exact = (v: unknown) => (typeof v === "number" && !Number.isSafeInteger(v) ? undefined : asRead(v));
const paperOf = (v: unknown): string | undefined => {
  const text = asRead(v)
    .toUpperCase()
    .replace(/[^\p{L}\d]/gu, "")
    .replace(/^0+/, "");
  return text.length >= 5 && /[1-9]/.test(text) ? text : undefined;
};
const wordsIn = (text: string) => wordsOf(asRead(text));

export type Key = {
  person: boolean;
  shared: boolean;
  phone: boolean;
  mail: boolean;
  paper: boolean;
  /** A paper of theirs, or of a sale: its value tells. */
  document: boolean;
  number: boolean;
  name: boolean;
  measure: boolean;
  /** Said in the plural: how many, when it is one amount. */
  many: boolean;
  /** Nothing in it that is not known here. */
  direct: boolean;
  /** Only the person, with no word of what about them. */
  whole: boolean;
  /** Whose number, and which of theirs: "customer_id" and "clientId" are one. */
  whose: string;
  which: string;
  long: boolean;
};

const known = (w: string): string | undefined =>
  VOCABULARY.some((set) => set.has(w))
    ? w
    : w.endsWith("s") && VOCABULARY.some((set) => set.has(w.slice(0, -1)))
      ? w.slice(0, -1)
      : undefined;
/** The word, or the known ones it is made of: "customerphonenumber". */
function apart(word: string): string[] {
  const whole = known(word);
  if (whole || word.length > STUCK_CHARS) return [whole ?? word];
  const ways: (string[] | undefined)[] = [[]];
  for (let end = 2; end <= word.length; end++)
    for (let start = 0; start <= end - 2 && !ways[end]; start++) {
      const before = ways[start];
      const last = before && known(word.slice(start, end));
      if (last) ways[end] = [...before, last];
    }
  return ways[word.length] ?? [word];
}

function readKey(key: string): Key {
  const long = key.length > KEY_CHARS;
  const said = long ? [] : wordsIn(key.replace(/whats[\s_-]?app/gi, "whatsapp"));
  const words = said.flatMap((w) => apart(w.replace(/(\p{L})\d+$/u, "$1"))).filter((w) => !/^\d+$/.test(w));
  const some = (set: ReadonlySet<string>) => words.some((w) => set.has(w));
  const person = some(PERSON);
  const numbers = words.filter((w) => NUMBERS.has(w));
  return {
    person,
    shared: some(SHARED),
    phone: some(PHONE),
    mail: some(MAIL),
    paper: some(PAPERS),
    document: words.includes("document"),
    number: numbers.length > 0,
    name: some(NAMES),
    measure: words.some((w) => MEASURES.has(w) || MEASURES.has(w.replace(/s$/, ""))),
    many: /s$/i.test(key) || words.includes("people"),
    direct: words.length > 0 && words.every((w) => known(w) !== undefined || PLAIN.has(w)),
    whole: words.length > 0 && words.every((w) => PERSON.has(w)),
    whose: person ? "@" : words.filter((w) => SHARED.has(w)).join(" "),
    which: numbers.join(" "),
    long,
  };
}

/**
 * - `theirs`: it names who is writing, and nobody else could be meant.
 * - `linked`: it is their phone or mail, in a field others may share.
 * - `other`: it names somebody else. `strange`: it names somebody, and nothing says it is them.
 * - `maybe`: it agrees with them, or may not be about anyone. `aside`: somebody else's, beside whoever it is about.
 * - `mention`: somebody else's number or mail among other words.
 */
export type Sign = "theirs" | "linked" | "other" | "strange" | "maybe" | "aside" | "mention" | undefined;

type Numbers = Map<string, Set<string>>;
const put = (into: Numbers, key: Key, holder: Key, value: string) => {
  const kind = `${key.whose || holder.whose}:${key.which}`;
  into.set(kind, (into.get(kind) ?? new Set()).add(value));
};

/** Who is writing, as the answer itself knows them: what proved it, and what their own record says beside it. */
export function signsOf(answer: unknown, proof: AttentionProof, who: string) {
  const keys = new Map<string, Key>();
  const keyOf = (key: string): Key => {
    const read = keys.get(key) ?? readKey(key);
    keys.set(key, read);
    return read;
  };
  const byPhone = proof.from === "phone" || proof.from === "phone_digits";
  const last = proof.path.at(-1) ?? "";
  const above = proof.path.at(-2) ?? "";
  const is = (v: unknown) => same(v, who, proof.from, proof.country);
  const phoneOf = (v: unknown) => phoneKey(String(v), proof.country) ?? digits(v);
  const phones = new Set<string>(byPhone ? [phoneOf(who.startsWith("+") ? who : `+${who}`)] : []);
  const mails = new Set<string>(proof.from === "email" ? [who.toLowerCase()] : []);
  const papers = new Set<string>();
  const ids: Numbers = new Map();
  /** Said in their record, and not theirs alone: the seller's mail, the account. It is no news, and vouches for nothing. */
  const beside = { phones: new Set<string>(), mails: new Set<string>(), ids: new Map() as Numbers };
  const names = new Set<string>();

  const learnField = (key: Key, holder: Key, v: string | number) => {
    const text = asRead(v);
    // A bare "email" is the person's inside a person; a word that is not known here says it may be anybody's.
    const own = key.direct && !key.shared && (key.person || holder.person || holder.shared);
    if (key.phone || key.mail) {
      if (!key.direct) return;
      for (const mail of mailsIn(text)) (own ? mails : beside.mails).add(mail.toLowerCase());
      if (key.phone && !DATE.test(text))
        for (const phone of text.slice(0, 200).match(IN_PHONE) ?? [])
          if (digits(phone).length >= 7) (own ? phones : beside.phones).add(phoneOf(phone));
    } else if (key.paper || (key.document && PAPER_NUMBER.test(text) && !DATE.test(text))) {
      const paper = paperOf(v);
      if (paper && key.direct) papers.add(paper);
    } else if (key.number && key.direct && /[1-9\p{L}]/u.test(text)) {
      if (exact(v)) put(own ? ids : beside.ids, key, holder, text);
    } else if (key.name && (key.person || !key.whose)) for (const w of wordsIn(text.slice(0, 200))) names.add(w);
  };
  const learn = (v: unknown, path: readonly string[]): void => {
    if (Array.isArray(v)) for (const x of v) learn(x, path);
    else if (!record(v)) return;
    else if (path.length > 1) learn(v[path[0] ?? ""], path.slice(1));
    else
      for (const [k, x] of Object.entries(v))
        if (typeof x === "string" || typeof x === "number") learnField(keyOf(k), keyOf(above), x);
  };
  learn(answer, proof.path);
  const endings = new Set([...phones].filter((p) => p.length >= 8).map((p) => p.slice(-8)));

  const isPhone = (x: string) => (byPhone && is(x)) || phones.has(phoneOf(x));
  const isMine = (x: string) => mails.has(x.toLowerCase());
  const noPhoneNews = (x: string) => isPhone(x) || beside.phones.has(phoneOf(x));
  const noMailNews = (x: string) => isMine(x) || beside.mails.has(x.toLowerCase());
  /** Written the way it is dialled there: it may be theirs, or the same one somewhere else. */
  const perhaps = (x: string) => !/^(\+|00)/.test(x) && digits(x).length >= 8 && endings.has(digits(x).slice(-8));
  const anyId = (text: string) => [ids, beside.ids].some((all) => [...all.values()].some((set) => set.has(text)));
  const foreign = (text: string): boolean =>
    mailsIn(text).some((x) => !noMailNews(x)) || phonesIn(text).some((x) => !noPhoneNews(x));

  /** A phone or a mail in a field that says it is one. */
  const reached = (key: Key, found: string[], mine: (x: string) => boolean, noNews: (x: string) => boolean): Sign => {
    if (found.every(mine)) return !key.direct ? "maybe" : key.shared ? "linked" : "theirs";
    if (found.every(noNews)) return "maybe";
    return key.person || key.direct ? "other" : "aside";
  };
  const numbered = (key: Key, holder: Key, v: unknown): Sign => {
    const text = exact(v);
    const kind = `${key.whose || holder.whose}:${key.which}`;
    const person = key.person || (!key.whose && holder.person);
    if (text === undefined) return person ? "other" : "maybe";
    if (ids.has(kind)) return ids.get(kind)?.has(text) ? "theirs" : "other";
    if (beside.ids.has(kind)) return beside.ids.get(kind)?.has(text) ? "maybe" : "other";
    return !person || anyId(text) ? "maybe" : "strange";
  };
  const named = (text: string): boolean => {
    const words = wordsIn(text.slice(0, 200));
    return (
      names.size > 0 &&
      words.length > 0 &&
      (words.every((w) => names.has(w)) || [...names].every((w) => words.includes(w)))
    );
  };

  /** What a value says, by the name of its field and of the record it is in. */
  const sign = (v: unknown, name: string, inside: string, listed = false): Sign => {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return undefined;
    const key = keyOf(name);
    const holder = keyOf(inside);
    const text = asRead(v);
    if (key.phone) {
      const found = (text.slice(0, 200).match(IN_PHONE) ?? []).filter((x) => !DATE.test(x) && digits(x).length >= 7);
      if (found.length)
        return found.every((x) => noPhoneNews(x) || perhaps(x)) && !found.every(noPhoneNews)
          ? "maybe"
          : reached(key, found, isPhone, noPhoneNews);
      if (key.direct && digits(text).length >= 3) return "strange";
    }
    if (key.mail) {
      const found = mailsIn(text);
      if (found.length) return reached(key, found, isMine, noMailNews);
      if (key.direct && text.includes("@")) return "other";
    }
    const generic = !key.person && !key.shared && (key.number || key.name || name.toLowerCase() === "value");
    if (name === last && (!generic || keyOf(inside).whose === keyOf(above).whose) && (!generic || inside === above))
      return is(v) ? "theirs" : "other";
    if (key.paper || (key.document && PAPER_NUMBER.test(text) && !DATE.test(text))) {
      const paper = paperOf(v);
      if (!paper || !key.direct) return undefined;
      return papers.has(paper) ? "theirs" : papers.size ? "other" : "strange";
    }
    if (foreign(text)) return "mention";
    if (key.phone || key.mail) return undefined;
    if (key.number && (key.whose || (key.direct && holder.whose))) return numbered(key, holder, v);
    const count = !listed && /^\d{1,3}$/.test(text) && key.many;
    if (count || (key.measure && typeof v === "number")) return undefined;
    if (key.name && (key.person || (holder.person && !key.shared))) return named(text) ? "maybe" : "strange";
    if (key.whole) return named(text) || (exact(v) !== undefined && anyId(text)) ? "maybe" : "strange";
    return key.person || key.shared ? "maybe" : undefined;
  };

  const LEFT_OUT = "(left out)";
  /** Someone else's number or mail among other words goes, and the words stay. */
  const cleaned = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(cleaned);
    if (typeof v !== "string" || !foreign(asRead(v))) return v;
    const left = v
      .replace(MAILS, (x) => (!isMail(x) || noMailNews(x) ? x : LEFT_OUT))
      .replace(PHONES, (x) => (noPhoneNews(x) ? x : LEFT_OUT));
    return foreign(asRead(left)) ? LEFT_OUT : left;
  };
  /** Whether a field is called by who is writing, as in "balances": { "+54…": 3000 }. */
  const calledThem = (key: string, numbersToo: boolean): boolean =>
    is(key) ||
    (key.startsWith("+") && isPhone(key)) ||
    isMine(key) ||
    ((numbersToo || /\D/.test(key)) && [...ids.values()].some((set) => set.has(key)));
  return { sign, keyOf, cleaned, foreign: (text: string) => foreign(asRead(text)), calledThem };
}
