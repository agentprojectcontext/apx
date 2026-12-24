// What is handed over of an answer that proved to belong to who is writing (attention-proof.ts): what is theirs, and of
// the rest only what names nobody else (DECISIONS.md#d-331).
import type { AttentionProof } from "@apx/protocol";
import { phoneKey, record, same } from "./attention-proof.ts";
import { AMOUNTS, hasAny, MAIL, PERSONAL, PHONE, wordsOf } from "./attention-words.ts";

// Every length is bounded: a service's answer is text of anybody's, up to megabytes of it.
const MAILS =
  /(?<![^\s<>,;:"'()/])[^\s@<>,;:"'()/]{1,64}@[^\s@<>,;:"'()/.!?]{1,63}(?:\.[^\s@<>,;:"'()/.!?]{1,63}){1,8}/g;
const DOMAIN = /\.\p{L}[^.]*$/u;
const PICTURE = /\.(?:png|jpe?g|gif|webp|svg|avif)$/i;
/** With its country, a phone is one wherever it is written. */
const PHONES = /\+\d[\d\s().-]{6,24}\d/g;
/** In a field that says it is one, also without it. */
const IN_PHONE = /\+?\d(?:[\s().-]{0,3}\d){6,14}/g;
const DATE = /^\d{4}-\d{2}-\d{2}/;
const isMail = (x: string) => DOMAIN.test(x) && !PICTURE.test(x);
const mailsIn = (text: string): string[] => (text.includes("@") ? (text.match(MAILS) ?? []).filter(isMail) : []);
const phonesIn = (text: string): string[] => (text.includes("+") ? (text.match(PHONES) ?? []) : []);
/** Long enough to be a phone; a date is not one. */
const LONG_NUMBER = /^(?!\d{4}-\d{2}-\d{2})(?:[\s().-]*\d){10,15}$/;
const PHONE_SHAPE = /^\+?(?:[\s().-]*\d){7,15}$/;
/** Names that say nothing of whose they are: "id" is a person's inside "customer", and an order's inside "order". */
const NUMBERS = new Set([
  ...["id", "uuid", "uid", "guid", "code", "number", "ref", "reference", "document"],
  ...["codigo", "numero", "nro", "referencia", "documento"],
]);
/** The number a country gives a person. */
const PAPERS = new Set(["dni", "passport", "pasaporte", "cedula", "curp", "cpf", "ssn"]);
const ANYTHINGS = new Set([...NUMBERS, "value", "name", "key"]);
const LEFT_OUT = "(left out)";

const digits = (v: unknown) => String(v).replace(/\D/g, "").replace(/^0+/, "");
const plain = (v: unknown) => typeof v !== "object" || v === null;
const flat = (v: unknown): v is unknown[] => Array.isArray(v) && v.every(plain);
const everyWord = (key: string, sets: ReadonlySet<string>[]) => wordsOf(key).every((w) => sets.some((s) => s.has(w)));
/** A name that is the person's and nobody else's beside them: "customer_phone", not "courier_phone". */
const direct = (key: string) => everyWord(key, [PERSONAL, NUMBERS, PAPERS]);
/** Which number of a person it is, the same said beside them or inside their record: "customer_id", "customer: { id }". */
const which = (key: string, holder: string): string => {
  const words = wordsOf(key);
  const whose = words.filter((w) => !NUMBERS.has(w));
  return [...(whose.length ? whose : wordsOf(holder)), ":", ...words.filter((w) => NUMBERS.has(w))].join(" ");
};
const numbered = (key: string) => wordsOf(key).some((w) => NUMBERS.has(w));

/**
 * What a value says of whose it is: theirs; another person's; another's, beside whoever the record is about ("aside",
 * "mention" when it is among other words); one there is nothing to compare with ("strange"); or a person, not which one.
 */
type Said = "theirs" | "other" | "aside" | "mention" | "strange" | "someone" | undefined;
/** Inside the person's own record, inside another one that proved theirs, or anywhere else. */
type Where = "own" | "near" | "far";

/** Who is writing, as the answer itself knows them: what proved it, and what their own record says beside it. */
function person(answer: unknown, proof: AttentionProof, who: string) {
  const byPhone = proof.from === "phone" || proof.from === "phone_digits";
  const is = (v: unknown) => same(v, who, proof.from, proof.country);
  const phoneOf = (v: unknown) => phoneKey(String(v), proof.country) ?? digits(v);
  const phones = new Set<string>(byPhone ? [phoneOf(who.startsWith("+") ? who : `+${who}`)] : []);
  const mails = new Set<string>(proof.from === "email" ? [who.toLowerCase()] : []);
  const ids = new Map<string, Set<string>>();
  const papers = new Set<string>();
  const holder = proof.path.at(-2) ?? "";
  /** Their own number, not the account or the seller they share with others. */
  const ofTheirs = (key: string) => {
    const whose = wordsOf(key).filter((w) => !NUMBERS.has(w));
    return !whose.length || whose.join(" ") === wordsOf(holder).join(" ");
  };
  const says = (v: unknown) => /[1-9\p{L}]/u.test(String(v));
  const learn = (v: unknown, path: readonly string[]): void => {
    if (Array.isArray(v)) for (const x of v) learn(x, path);
    else if (!record(v)) return;
    else if (path.length > 1) learn(v[path[0] ?? ""], path.slice(1));
    else
      for (const [k, x] of Object.entries(v)) {
        if ((typeof x !== "string" && typeof x !== "number") || !direct(k)) continue;
        if (hasAny(k, PHONE) && PHONE_SHAPE.test(String(x).trim())) {
          if (digits(x).length >= 7) phones.add(phoneOf(x));
        } else if (hasAny(k, MAIL)) for (const mail of mailsIn(String(x))) mails.add(mail.toLowerCase());
        else if (hasAny(k, PAPERS)) {
          if (digits(x).length >= 5) papers.add(digits(x));
        } else if (numbered(k) && ofTheirs(k) && says(x)) {
          const same = which(k, holder);
          ids.set(same, (ids.get(same) ?? new Set()).add(String(x).trim()));
        }
      }
  };
  if (hasAny(holder, PERSONAL)) learn(answer, proof.path);
  return {
    is,
    knows: { phone: phones.size > 0, mail: mails.size > 0, paper: papers.size > 0 },
    /** Whether that number of theirs is this one; undefined when the answer never said theirs. */
    number: (key: string, inside: string, v: unknown) => ids.get(which(key, inside))?.has(String(v).trim()),
    called: (key: string) => ids.get(which("id", holder))?.has(key) ?? false,
    paper: (v: unknown) => papers.has(digits(v)),
    mail: (v: string) => mails.has(v.trim().toLowerCase()),
    phone: (v: unknown) => (byPhone && is(v)) || phones.has(phoneOf(v)),
    /** Written the way it is dialled there it may be theirs, or the same one somewhere else. */
    perhaps: (v: unknown) =>
      digits(v).length >= 8 && [...phones].some((p) => p.length >= 8 && p.slice(-8) === digits(v).slice(-8)),
  };
}

export function onlyTheirs(answer: unknown, proof: AttentionProof, who: string): unknown {
  const them = person(answer, proof, who);
  const last = proof.path.at(-1) ?? "";
  const foreign = (text: string): boolean =>
    mailsIn(text).some((x) => !them.mail(x)) || phonesIn(text).some((x) => !them.phone(x));
  /** Someone else's number or mail among other words goes, and the words stay. */
  const cleaned = (v: unknown): unknown => {
    if (flat(v)) return v.map(cleaned);
    if (typeof v !== "string" || !foreign(v)) return v;
    return v
      .replace(MAILS, (x) => (!isMail(x) || them.mail(x) ? x : LEFT_OUT))
      .replace(PHONES, (x) => (them.phone(x) ? x : LEFT_OUT));
  };

  const says = (v: unknown, key: string, holder: string, about: string | undefined): Said => {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return undefined;
    const text = String(v).trim();
    const proves = key === last && (!ANYTHINGS.has(key.toLowerCase()) || holder === proof.path.at(-2));
    const differs = (known: boolean): Said =>
      !proves && hasAny(key, PERSONAL) && !direct(key) ? "aside" : known ? "other" : "strange";
    const isAbout = (words: ReadonlySet<string>) => hasAny(key, words) || (about !== undefined && hasAny(about, words));
    if (isAbout(PHONE)) {
      const phones = (text.slice(0, 200).match(IN_PHONE) ?? []).filter((x) => !DATE.test(x) && digits(x).length >= 7);
      if (phones.length) {
        if (phones.every(them.phone)) return "theirs";
        return phones.every((x) => them.phone(x) || them.perhaps(x)) ? "someone" : differs(them.knows.phone);
      }
    }
    const mails = mailsIn(text);
    if (mails.length && isAbout(MAIL)) return mails.every(them.mail) ? "theirs" : differs(them.knows.mail);
    if (hasAny(key, PHONE) || hasAny(key, MAIL)) return undefined;
    if (proves) return them.is(v) ? "theirs" : "other";
    if (hasAny(key, PAPERS)) return them.paper(v) ? "theirs" : differs(them.knows.paper);
    if (text.startsWith("+") && them.phone(text)) return "theirs";
    if (foreign(text)) return "mention";
    if (mails.length) return "theirs";
    if (numbered(key) && direct(key) && (hasAny(key, PERSONAL) || hasAny(holder, PERSONAL))) {
      const matches = them.number(key, holder, v);
      if (matches !== undefined) return matches ? "theirs" : "other";
    }
    // How many people it is for names none of them.
    if (typeof v === "number" && (/s$/i.test(key) || hasAny(key, AMOUNTS))) return undefined;
    return hasAny(key, PERSONAL) || about !== undefined ? "someone" : undefined;
  };
  /** Whether what was said lets a record, a row or a value stay. */
  const stays = (said: Said[], where: Where, less = false, theirs = said.includes("theirs")): boolean => {
    if (said.includes("other")) return false;
    if (theirs) return true;
    if (where === "own") return !said.includes("strange");
    return !less && said.every((x) => x === undefined);
  };
  /** A field called by somebody: "balances": { "+54…": 3000 }. In what is theirs, a bare number is a thing's. */
  const calledBySomeone = (key: string, about: string | undefined, where: Where): boolean => {
    if (them.is(key) || them.called(key)) return false;
    if (foreign(key)) return true;
    if (where !== "far" || them.phone(key)) return where !== "own" && about !== undefined && /^\d+$/.test(key);
    return LONG_NUMBER.test(key) || (about !== undefined && /^\d+$/.test(key));
  };

  type Kept = { value: unknown; theirs: boolean; less: boolean };
  const listed = (v: unknown[], key: string, above: string | undefined, where: Where): Kept => {
    const about = hasAny(key, PERSONAL) ? key : above;
    const kept = v.flatMap((x) => {
      if (record(x)) return elsewhere(x, key, above, where) ?? [];
      if (Array.isArray(x) && !flat(x)) return listed(x, key, above, where);
      // A value of a list, or a row of them.
      const said = (flat(x) ? x : [x]).map((y) => says(y, key, "", about));
      return stays(said, where) ? { value: cleaned(x), less: false } : [];
    });
    const less = kept.length < v.length || kept.some((k) => k.less);
    return { value: kept.map((k) => k.value), theirs: false, less };
  };
  /** A record that is not on the way to the proof speaks for itself. */
  const elsewhere = (
    v: Record<string, unknown>,
    key: string,
    above: string | undefined,
    where: Where,
  ): Kept | undefined => {
    const about = hasAny(key, PERSONAL) ? key : above;
    const all = Object.entries(v);
    const fields = all.filter(([k]) => !calledBySomeone(k, about, where));
    const said = fields.flatMap(([k, x]) => (flat(x) ? x : plain(x) ? [x] : []).map((y) => says(y, k, key, about)));
    let theirs = said.includes("theirs") || fields.some(([k]) => them.is(k) || them.phone(k));
    const inside: Where = theirs && about !== undefined ? "own" : where;
    let less = fields.length < all.length;
    const out: [string, unknown][] = [];
    for (const [k, x] of fields) {
      const kept = within(x, k, key, about, inside);
      theirs ||= kept?.theirs ?? false;
      less ||= kept?.less ?? true;
      if (kept) out.push([k, kept.value]);
    }
    return stays(said, where, less, theirs) ? { value: Object.fromEntries(out), theirs, less } : undefined;
  };
  /** A field of a record that stays, unless it is about someone beside them. */
  const within = (x: unknown, k: string, holder: string, about: string | undefined, where: Where): Kept | undefined => {
    if (plain(x) || flat(x)) {
      const aside = (flat(x) ? x : [x]).some((y) => says(y, k, holder, about) === "aside");
      return aside ? undefined : { value: cleaned(x), theirs: false, less: false };
    }
    // Someone named inside what is theirs is not them for that.
    const place = where === "own" && hasAny(k, PERSONAL) ? "far" : where;
    return Array.isArray(x) ? listed(x, k, about, place) : elsewhere(x as Record<string, unknown>, k, about, place);
  };
  const walk = (v: unknown, path: readonly string[], key: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, path, key));
    if (!record(v)) return v;
    // The record the proof is in is theirs, and so is what is inside it when it is a person's.
    const proven = path.length === 1;
    const own = proven && hasAny(key, PERSONAL);
    const where: Where = own ? "own" : proven ? "near" : "far";
    return Object.fromEntries(
      Object.entries(v).flatMap(([k, x]) => {
        if (k === path[0]) return [[k, walk(x, path.slice(1), k)]];
        if (calledBySomeone(k, undefined, where)) return [];
        if (plain(x) || flat(x)) {
          // In a record that is theirs only someone else's number goes; around it, whatever names a person.
          const said = (flat(x) ? x : [x]).map((y) => says(y, k, key, undefined));
          const goes = proven ? said.some((y) => y === "other" || y === "aside") : !stays(said, "far");
          return goes ? [] : [[k, cleaned(x)]];
        }
        const kept = within(x, k, key, own ? key : undefined, where);
        return kept === undefined ? [] : [[k, kept.value]];
      }),
    );
  };
  return walk(answer, proof.path, "");
}
