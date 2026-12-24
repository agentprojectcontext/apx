// What is handed over of an answer that proved to belong to who is writing (attention-proof.ts): what is theirs, and of
// the rest only what names nobody else (DECISIONS.md#d-331).
import type { AttentionProof } from "@apx/protocol";
import { record, same } from "./attention-proof.ts";
import { hasAny, MAIL, PERSONAL, PHONE, wordsOf } from "./attention-words.ts";

/** What is somebody's whatever its field is called, inside other words too: a mail, or a phone with its country. */
const MAILS = /[^\s@<>,;:"'()]+@[^\s@<>,;:"'()]+\.[^\s@<>,;:"'()]*[^\s@<>,;:"'().!?]/g;
const PHONES = /\+\d[\d\s().-]{6,}\d/g;
/** Long enough to be a phone; a date is not one. */
const LONG_NUMBER = /^(?!\d{4}-\d{2}-\d{2})(?:[\s().-]*\d){10,15}$/;
const PHONE_SHAPE = /^\+?(?:[\s().-]*\d){7,15}$/;
/** Names that say nothing of whose they are: "id" is a person's inside "customer", and an order's inside "order". */
const NUMBERS = new Set([
  ...["id", "uuid", "uid", "guid", "code", "number", "ref", "reference", "document"],
  ...["codigo", "numero", "nro", "referencia", "documento", "dni"],
]);
const ANYTHINGS = new Set([...NUMBERS, "value", "name", "key"]);
const LEFT_OUT = "(left out)";

const digits = (v: unknown) => String(v).replace(/\D/g, "").replace(/^0+/, "");
const plain = (v: unknown) => typeof v !== "object" || v === null;
const flat = (v: unknown): v is unknown[] => Array.isArray(v) && v.every(plain);
const everyWord = (key: string, sets: ReadonlySet<string>[]) => wordsOf(key).every((w) => sets.some((s) => s.has(w)));
/** A name that is the person's and nobody else's beside them: "customer_phone", not "courier_phone". */
const direct = (key: string) => everyWord(key, [PERSONAL, NUMBERS]);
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
  const phones = new Set<string>(byPhone ? [digits(who)] : []);
  const mails = new Set<string>(proof.from === "email" ? [who.toLowerCase()] : []);
  const ids = new Set<string>();
  const learn = (v: unknown, path: readonly string[]): void => {
    if (Array.isArray(v)) for (const x of v) learn(x, path);
    else if (!record(v)) return;
    else if (path.length > 1) learn(v[path[0] ?? ""], path.slice(1));
    else
      for (const [k, x] of Object.entries(v)) {
        if ((typeof x !== "string" && typeof x !== "number") || !direct(k)) continue;
        if (hasAny(k, PHONE) && PHONE_SHAPE.test(String(x).trim())) phones.add(digits(x));
        else if (hasAny(k, MAIL)) mails.add(String(x).trim().toLowerCase());
        else if (numbered(k)) ids.add(String(x).trim());
      }
  };
  if (hasAny(proof.path.at(-2) ?? "", PERSONAL)) learn(answer, proof.path);
  return {
    is,
    knows: (what: "phone" | "mail") => (what === "phone" ? phones : mails).size > 0,
    id: (v: unknown) => is(v) || ids.has(String(v).trim()),
    mail: (v: string) => mails.has(v.trim().toLowerCase()),
    phone: (v: unknown) => (byPhone && is(v)) || phones.has(digits(v)),
    /** Written without its country it may be theirs, or the same one somewhere else. */
    perhaps: (v: unknown) =>
      digits(v).length >= 8 && [...phones].some((p) => p.endsWith(digits(v)) || digits(v).endsWith(p)),
  };
}

export function onlyTheirs(answer: unknown, proof: AttentionProof, who: string): unknown {
  const them = person(answer, proof, who);
  const last = proof.path.at(-1) ?? "";
  const foreign = (text: string) => [
    ...(text.match(MAILS) ?? []).filter((x) => !them.mail(x)),
    ...(text.match(PHONES) ?? []).filter((x) => !them.phone(x)),
  ];
  /** Someone else's number or mail among other words goes, and the words stay. */
  const cleaned = (v: unknown): unknown =>
    typeof v === "string"
      ? foreign(v).reduce((text, x) => text.replaceAll(x, LEFT_OUT), v)
      : flat(v)
        ? v.map(cleaned)
        : v;

  const says = (v: unknown, key: string, holder: string, about: string | undefined): Said => {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return undefined;
    const text = String(v).trim();
    const proves = key === last && (!ANYTHINGS.has(key.toLowerCase()) || holder === proof.path.at(-2));
    const differs = (known: boolean): Said =>
      !proves && hasAny(key, PERSONAL) && !direct(key) ? "aside" : known ? "other" : "strange";
    if (PHONE_SHAPE.test(text) && (hasAny(key, PHONE) || (about !== undefined && hasAny(about, PHONE))))
      return them.phone(v) ? "theirs" : them.perhaps(v) ? "someone" : differs(them.knows("phone"));
    const mails = text.match(MAILS);
    if (mails && (hasAny(key, MAIL) || (about !== undefined && hasAny(about, MAIL))))
      return mails.every(them.mail) ? "theirs" : differs(them.knows("mail"));
    if (hasAny(key, PHONE) || hasAny(key, MAIL)) return undefined;
    if (proves) return them.is(v) ? "theirs" : "other";
    if (them.phone(text) && text.startsWith("+")) return "theirs";
    if (foreign(text).length) return "mention";
    if (mails) return "theirs";
    if (numbered(key) && (hasAny(key, PERSONAL) || hasAny(holder, PERSONAL)) && them.id(v)) return "theirs";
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
    if (them.is(key) || them.id(key)) return false;
    if (foreign(key).length) return true;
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
