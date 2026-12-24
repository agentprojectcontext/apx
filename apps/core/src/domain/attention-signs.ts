// What a field of a service's answer says of whose it is, compared with who is writing (DECISIONS.md#d-336).
import { phoneKey, record, same, type Whose } from "./attention-proof.ts";
import { AMOUNTS, MAIL, PHONE, wordsOf } from "./attention-words.ts";

/** Whoever a record is about, called one way or another. */
const SERVED = new Set([
  ...["customer", "cust", "client", "buyer", "shopper", "patient", "member", "subscriber", "person", "student"],
  ...["insured", "debtor", "cliente", "comprador", "paciente", "socio", "miembro", "persona", "alumno", "asegurado"],
  ...["inquilino", "titular", "deudor"],
]);
/** Somebody else in it, as often as not. */
const BESIDE = [
  ...["people", "guest", "passenger", "traveler", "traveller", "attendee", "participant", "companion", "friend"],
  ...["referral", "holder", "payer", "huesped", "pasajero", "viajero", "asistente", "participante", "acompanante"],
  ...["invitado", "amigo", "referido", "pagador", "spouse", "conyuge", "esposo", "esposa", "hijo", "hija"],
  ...["beneficiary", "beneficiaries", "beneficiario", "relative", "familiar"],
];
const PERSON = new Set([...SERVED, ...BESIDE]);
/** They may name them, or someone they share it with: the account, the seller's user. */
const SHARED = new Set([
  "tenant",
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
/** They go before a name and are not part of it. */
const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "dra", "sr", "sra", "srta", "don", "dona", "lic", "ing"]);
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
/** Also a "document" with a number in it, which is as often a sale's. */
const isPaper = (key: Key, text: string) =>
  !DATE.test(text) && (key.paper || (key.document && PAPER_NUMBER.test(text)));
const wordsIn = (text: string) =>
  asRead(text)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\d]+/u)
    .filter(Boolean);

export type Key = {
  person: boolean;
  /** It names the person as the proof does. */
  theirs: boolean;
  /** Or as whoever the business serves; not another one there: a guest, whoever pays. */
  main: boolean;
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
  /** Nor what goes beside a phone: a "customer_address_id" is an address's. */
  strict: boolean;
  /** Only the person, with no word of what about them. */
  whole: boolean;
  /** Whose number, and which of theirs. */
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

function readKey(key: string, proof: ReadonlySet<string>): Key {
  const long = key.length > KEY_CHARS;
  const said = long
    ? []
    : wordsOf(
        asRead(key)
          .replace(/whats[\s_-]?app/gi, "whatsapp")
          .replace(/e[\s_-]mail/gi, "email"),
      );
  const words = said.flatMap((w) => apart(w.replace(/(\p{L})\d+$/u, "$1"))).filter((w) => !/^\d+$/.test(w));
  const some = (set: ReadonlySet<string>) => words.some((w) => set.has(w));
  const person = some(PERSON);
  const numbers = words.filter((w) => NUMBERS.has(w));
  const who = words.filter((w) => PERSON.has(w) || SHARED.has(w));
  return {
    person,
    theirs: who.length > 0 && who.every((w) => proof.has(w)),
    main: who.length > 0 && who.every((w) => proof.has(w) || SERVED.has(w)),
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
    strict: words.length > 0 && words.every((w) => known(w) !== undefined),
    whose: who.join(" "),
    which: numbers.join(" "),
    long,
  };
}

/**
 * - `theirs`: it names who is writing, and nobody else could be meant.
 * - `linked`: it is their phone or mail, in a field about somebody else: a guest, a contact.
 * - `other`: it names somebody else. `strange`: it names somebody, and nothing says it is them.
 * - `maybe`: it agrees with them, or may not be about anyone. `aside`: somebody else's, beside whoever it is about.
 * - `mention`: somebody else's number or mail among other words.
 */
export type Sign = "theirs" | "linked" | "other" | "strange" | "maybe" | "aside" | "mention" | undefined;

type Numbers = Map<string, Set<string>>;
const THEM = "@";
const kindOf = (key: Key, holder: Key): string => {
  const about = key.whose ? key : holder;
  return `${about.theirs ? THEM : about.whose}:${key.which}`;
};

/** Who is writing, as the answer itself knows them: what proved it, and what their own record says beside it. */
export function signsOf(answer: unknown, proof: Whose, who: string) {
  const proofWords = new Set(
    proof.path
      .slice(-2)
      .flatMap((k) => readKey(k, new Set()).whose.split(" "))
      .filter(Boolean),
  );
  const keys = new Map<string, Key>();
  const keyOf = (key: string): Key => {
    const read = keys.get(key) ?? readKey(key, proofWords);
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

  const put = (into: Numbers, kind: string, value: string) => into.set(kind, (into.get(kind) ?? new Set()).add(value));
  const learnField = (key: Key, holder: Key, v: string | number) => {
    const text = asRead(v);
    const own = (key.whose ? key : holder).theirs;
    if (key.phone || key.mail) {
      if (!key.direct) return;
      for (const mail of mailsIn(text)) (own ? mails : beside.mails).add(mail.toLowerCase());
      if (key.phone && !DATE.test(text))
        for (const phone of text.slice(0, 200).match(IN_PHONE) ?? [])
          if (digits(phone).length >= 7) (own ? phones : beside.phones).add(phoneOf(phone));
    } else if (isPaper(key, text)) {
      const paper = paperOf(v);
      if (paper && key.direct && (own || !key.whose)) papers.add(paper);
    } else if (key.number && key.strict && /[1-9\p{L}]/u.test(text)) {
      if (exact(v)) put(own ? ids : beside.ids, kindOf(key, holder), text);
    } else if (key.name && (own || !key.whose)) for (const w of wordsIn(text.slice(0, 200))) names.add(w);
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
  const mine = new Set([...ids].flatMap(([kind, set]) => (kind.startsWith(THEM) ? [...set] : [])));
  const foreign = (text: string): boolean =>
    mailsIn(text).some((x) => !noMailNews(x)) || phonesIn(text).some((x) => !noPhoneNews(x));

  /** A phone or a mail in a field that says it is one. */
  const reached = (key: Key, found: string[], isIt: (x: string) => boolean, noNews: (x: string) => boolean): Sign => {
    const about = !key.whose || key.main;
    // In a field that calls whoever it is about something else, it is theirs and the rest may not be.
    if (found.every(isIt)) return !key.direct ? "maybe" : !key.whose || key.theirs ? "theirs" : "linked";
    if (found.every(noNews)) return "maybe";
    return key.main || (key.direct && about) ? "other" : "aside";
  };
  const numbered = (key: Key, holder: Key, v: unknown): Sign => {
    const about = key.whose ? key : holder;
    // Another person's number says nothing of theirs, also when it is the same one.
    if (!key.strict || !about.main) return !key.whose ? undefined : key.person && key.strict ? "aside" : "maybe";
    const text = exact(v);
    if (text === undefined) return "other";
    const kind = kindOf(key, holder);
    const same = ids.get(kind) ?? beside.ids.get(kind);
    if (same) return !same.has(text) ? "other" : ids.has(kind) ? "theirs" : "maybe";
    return mine.has(text) || beside.ids.get(`:${key.which}`)?.has(text) ? "maybe" : "strange";
  };
  /** Their name, whole or in part: "Sra. Ana M. Perez". */
  const named = (text: string): boolean => {
    const words = wordsIn(text.slice(0, 200)).filter((w) => !TITLES.has(w));
    const initial = (w: string) => w.length === 1 && [...names].some((n) => n.startsWith(w));
    return words.some((w) => names.has(w)) && words.every((w) => names.has(w) || initial(w));
  };
  /** Somebody by another name, called as nobody is where they are known: it is not them. */
  const notThem = (about: Key): Sign => (names.size > 0 && !about.theirs ? "other" : "strange");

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
    const generic = !key.whose && (key.number || key.name || name.toLowerCase() === "value");
    if (name === last && (!generic || inside === above)) return is(v) ? "theirs" : "other";
    if (isPaper(key, text)) {
      const paper = paperOf(v);
      if (!paper) return undefined;
      if (!key.direct || (key.whose && !key.main)) return papers.has(paper) ? "maybe" : "aside";
      return papers.has(paper) ? "theirs" : papers.size ? "other" : "strange";
    }
    if (foreign(text)) return "mention";
    if (key.phone || key.mail) return undefined;
    if (key.number && (key.whose || (key.direct && holder.whose))) return numbered(key, holder, v);
    const count = !listed && /^\d{1,3}$/.test(text) && key.many;
    if (count || (key.measure && typeof v === "number")) return undefined;
    const about = key.whose ? key : holder;
    if (key.name && about.whose) {
      if (named(text)) return "maybe";
      return about.main ? notThem(about) : key.person ? "aside" : key.whose ? "maybe" : undefined;
    }
    if (key.whole)
      return named(text) || (key.main && (mine.has(text) || beside.ids.get(":id")?.has(text)))
        ? "maybe"
        : key.main
          ? "strange"
          : "aside";
    return key.whose ? "maybe" : undefined;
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
    ((numbersToo || /\D/.test(key)) && mine.has(key));
  return { sign, keyOf, cleaned, foreign: (text: string) => foreign(asRead(text)), calledThem };
}
