// Whether what a service answered belongs to who is writing: a contact can give any order number, so the answer itself
// has to say it is theirs before an agent reads it (DECISIONS.md#d-331).
import type { AttentionProof, ContactIdentity } from "@apx/protocol";
import { hasAny, MAIL, PERSONAL, PHONE } from "./attention-words.ts";

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Countries whose mobile numbers carry a digit after the code that people often leave out. */
const MOBILE_DIGIT = [/^(54)9(\d{10})$/, /^(52)1(\d{10})$/];

/**
 * A number with its country, digits only. One written without its country is only read with the one the owner gave:
 * the same digits are somebody else's in another country.
 */
function phoneKey(text: string, country?: string): string | undefined {
  const t = text.trim();
  if (!/^(\+|00)?[\d\s().-]+$/.test(t)) return undefined;
  const whole = /^(\+|00)/.test(t);
  if (!whole && !country) return undefined;
  const raw = t.replace(/\D/g, "");
  const digits = raw.replace(/^0+/, "");
  // A 0 in front is how a number is dialled inside its country, whatever follows it.
  const local = !whole && (raw !== digits || !digits.startsWith(country ?? "") || digits.length <= 10);
  const full = local ? country + digits : digits;
  if (!/^\d{8,15}$/.test(full)) return undefined;
  return MOBILE_DIGIT.reduce((n, re) => n.replace(re, "$1$2"), full);
}

function same(value: unknown, who: string, from: ContactIdentity, country: string | undefined): boolean {
  if (typeof value !== "string" && typeof value !== "number") return false;
  const text = String(value).trim();
  if (!text || !who) return false;
  if (from === "phone" || from === "phone_digits") {
    const theirs = phoneKey(text, country);
    return theirs !== undefined && theirs === phoneKey(who.startsWith("+") ? who : `+${who}`);
  }
  return from === "email" ? text.toLowerCase() === who.toLowerCase() : text === who;
}

/** Every record the answer carries says it is theirs; one that does not say, or an empty answer, is not. */
export function provesTheirs(answer: unknown, proof: AttentionProof, who: string): boolean {
  const walk = (v: unknown, path: readonly string[]): boolean => {
    if (Array.isArray(v)) return v.length > 0 && v.every((x) => walk(x, path));
    const [key, ...rest] = path;
    if (key === undefined) return same(v, who, proof.from, proof.country);
    return record(v) && Object.hasOwn(v, key) && walk(v[key], rest);
  };
  return proof.path.length > 0 && walk(answer, proof.path);
}

type Kind = "phone" | "mail" | "id" | "address" | "other";
const NUMBERED = /(^|_|\b|[a-z])(id|code|number|numero|codigo|nro|no)$/i;
const kindOf = (from: ContactIdentity): Kind =>
  from === "phone" || from === "phone_digits"
    ? "phone"
    : from === "email"
      ? "mail"
      : from === "address"
        ? "address"
        : "id";

/** Values that are somebody's whatever their field is called: a mail, or a number long enough to be a phone. */
const IS_MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IS_PHONE = /^\+\d[\d\s().-]{6,}$/;
const LONG_NUMBER = /^\+?\d[\d\s().-]{6,}$/;
const IS_DATE = /^\d{4}-\d{2}-\d{2}/;

/**
 * How a field names a person, told from its name, its value and what it is inside of (`person`: the nearest field
 * above it that is about one); undefined when it names nobody.
 */
function naming(key: string, value: unknown, person: string | undefined, proof: AttentionProof): Kind | undefined {
  const last = proof.path.at(-1) ?? "";
  // A name like "id" says a person only where the proof found it: inside "customer", not in every record.
  if (key === last && (hasAny(last, PERSONAL) || (person !== undefined && person === proof.path.at(-2))))
    return kindOf(proof.from);
  const text = typeof value === "string" ? value.trim() : "";
  if (hasAny(key, PHONE) || (person !== undefined && hasAny(person, PHONE)) || IS_PHONE.test(text)) return "phone";
  if (hasAny(key, MAIL) || (person !== undefined && hasAny(person, MAIL)) || IS_MAIL.test(text)) return "mail";
  if (hasAny(key, PERSONAL) || person !== undefined) return NUMBERED.test(key) ? "id" : "other";
  return undefined;
}

type Kept = { value: unknown; theirs: boolean };

/**
 * What is handed over of an answer that proved theirs: the records that prove it, and of the rest only what names
 * nobody else. Each record elsewhere speaks for itself alone: one that names someone goes whole unless it says it is
 * them, and takes with it the record it is part of unless that one says so too.
 */
export function onlyTheirs(answer: unknown, proof: AttentionProof, who: string): unknown {
  const kind = kindOf(proof.from);
  const is = (v: unknown) => same(v, who, proof.from, proof.country);
  /** `true` names them, `false` someone else, "?" someone it cannot tell, undefined nobody. */
  const names = (v: unknown, key: string, person: string | undefined): boolean | "?" | undefined => {
    const how = v === null || v === "" ? undefined : naming(key, v, person, proof);
    return how === undefined ? undefined : how === kind ? is(v) : "?";
  };
  /** A field called by somebody's number or mail: "balances": { "+54…": 3000 }. */
  const calledBySomeone = (key: string, person: string | undefined) =>
    (IS_MAIL.test(key) ||
      (LONG_NUMBER.test(key) && !IS_DATE.test(key)) ||
      (person !== undefined && /^\d+$/.test(key))) &&
    !is(key);
  const flat = (v: unknown): v is unknown[] => Array.isArray(v) && !v.some((x) => typeof x === "object" && x !== null);

  /** `vouched`: it is part of a person's record that said it is theirs. */
  const elsewhere = (v: unknown, key: string, above: string | undefined, vouched: boolean): Kept | undefined => {
    if (Array.isArray(v)) {
      const kept = v.map((x) => (record(x) || Array.isArray(x) ? elsewhere(x, key, above, false) : { value: x }));
      return { value: kept.flatMap((k) => (k ? [k.value] : [])), theirs: false };
    }
    if (!record(v)) return { value: v, theirs: false };
    const person = hasAny(key, PERSONAL) ? key : above;
    const fields = Object.entries(v);
    if (fields.some(([k]) => calledBySomeone(k, person))) return undefined;
    const said = fields.flatMap(([k, x]) =>
      (flat(x) ? x : record(x) || Array.isArray(x) ? [] : [x]).map((y) => names(y, k, person)),
    );
    if (said.includes(false)) return undefined;
    let theirs = said.includes(true);
    const vouches = vouched || (theirs && person !== undefined);
    let less = false;
    const out: [string, unknown][] = [];
    for (const [k, x] of fields) {
      const kept = flat(x) ? { value: x, theirs: false } : elsewhere(x, k, person, vouches);
      theirs ||= kept?.theirs ?? false;
      less ||= kept === undefined || (Array.isArray(x) && Array.isArray(kept.value) && kept.value.length < x.length);
      if (kept) out.push([k, kept.value]);
    }
    return !theirs && !vouched && (less || said.includes("?")) ? undefined : { value: Object.fromEntries(out), theirs };
  };
  const walk = (v: unknown, path: readonly string[], key: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, path, key));
    if (!record(v)) return v;
    // The record the proof is in is theirs, and so is what is inside it when it is a person's.
    const vouched = path.length === 1 && hasAny(key, PERSONAL);
    return Object.fromEntries(
      Object.entries(v).flatMap(([k, x]) => {
        if (k === path[0]) return [[k, walk(x, path.slice(1), k)]];
        if (calledBySomeone(k, undefined)) return [];
        // A plain field of a record that is theirs is theirs, unless it is someone else's of the same kind.
        const plain = flat(x) || (!record(x) && !Array.isArray(x));
        if (plain) return (flat(x) ? x : [x]).some((y) => names(y, k, undefined) === false) ? [] : [[k, x]];
        const kept = elsewhere(x, k, vouched ? key : undefined, vouched);
        return kept === undefined ? [] : [[k, kept.value]];
      }),
    );
  };
  return walk(answer, proof.path, "");
}

export type AnswerField = { path: string[]; value: string; whose?: ContactIdentity };
const FIELDS = 80;

/** The plain values of an answer, for the owner to point at the one that says whose it is; likely ones first. */
export function answerFields(answer: unknown): AnswerField[] {
  const out = new Map<string, AnswerField>();
  const walk = (v: unknown, path: string[], depth: number): void => {
    if (out.size >= FIELDS * 3 || depth > 8) return;
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 5)) walk(x, path, depth + 1);
    } else if (record(v)) {
      for (const [k, x] of Object.entries(v)) walk(x, [...path, k], depth + 1);
    } else if (path.length && (typeof v === "string" || typeof v === "number") && !out.has(JSON.stringify(path))) {
      const whose = guess(path);
      out.set(JSON.stringify(path), { path, value: String(v).slice(0, 120), ...(whose ? { whose } : {}) });
    }
  };
  walk(answer, [], 0);
  const fields = [...out.values()];
  return [...fields.filter((f) => f.whose), ...fields.filter((f) => !f.whose)].slice(0, FIELDS);
}

function guess(path: string[]): ContactIdentity | undefined {
  const name = path.join(" ");
  const last = path.at(-1) ?? "";
  if (hasAny(last, PHONE)) return "phone";
  if (hasAny(last, MAIL)) return "email";
  return hasAny(name, PERSONAL) && /(^|_|\b)(id|code|number|numero|codigo|nro)$/i.test(last) ? "code" : undefined;
}
