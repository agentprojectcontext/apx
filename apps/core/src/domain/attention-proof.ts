// Whether what a service answered belongs to who is writing: a contact can give any order number, so the answer itself
// has to say it is theirs before an agent reads it (DECISIONS.md#d-336). What of it is handed over: attention-theirs.ts.
import { ANSWER_FIELDS, type AttentionProof, type ContactIdentity } from "@apx/protocol";
import {
  hasAny,
  MAIL,
  NAMED,
  OF_THINGS,
  PERSONAL,
  PHONE,
  SOMEBODY_ELSE,
  SOMEONES_PLACE,
  THINGS,
} from "./attention-words.ts";

/** What in an answer says whose it is. */
export type Whose = Omit<AttentionProof, "reads">;

export const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Countries whose mobile numbers carry a digit after the code that people often leave out. */
const MOBILE_DIGIT = [/^(54)9(\d{10})$/, /^(52)1(\d{10})$/];

/**
 * A number with its country, digits only. One written without its country is only read with the one the owner gave:
 * the same digits are somebody else's in another country.
 */
export function phoneKey(text: string, country?: string): string | undefined {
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

export function same(value: unknown, who: string, from: ContactIdentity, country: string | undefined): boolean {
  if (typeof value !== "string" && typeof value !== "number") return false;
  // Beyond what a number holds exactly, two of them read as one.
  if (typeof value === "number" && !Number.isSafeInteger(value)) return false;
  const text = String(value).trim();
  if (!text || !who) return false;
  if (from === "phone" || from === "phone_digits") {
    const theirs = phoneKey(text, country);
    return theirs !== undefined && theirs === phoneKey(who.startsWith("+") ? who : `+${who}`);
  }
  return from === "email" ? text.toLowerCase() === who.toLowerCase() : text === who;
}

/** Every record the answer carries says it is theirs; one that does not say, or an empty answer, is not. */
export function provesTheirs(answer: unknown, proof: Whose, who: string): boolean {
  const walk = (v: unknown, path: readonly string[]): boolean => {
    if (Array.isArray(v)) return v.length > 0 && v.every((x) => walk(x, path));
    const [key, ...rest] = path;
    if (key === undefined) return same(v, who, proof.from, proof.country);
    return record(v) && Object.hasOwn(v, key) && walk(v[key], rest);
  };
  return proof.path.length > 0 && walk(answer, proof.path);
}

/** How far into an answer it is looked. */
const DEEPEST = 32;
/** The answer with only the values the owner left marked; what they were never shown is not there either. */
export function onlyReads(answer: unknown, reads: readonly string[][]): unknown {
  type Marked = Map<string, Marked>;
  const marked: Marked = new Map();
  for (const path of reads) {
    let at = marked;
    for (const name of path) {
      const next: Marked = at.get(name) ?? new Map();
      at.set(name, next);
      at = next;
    }
  }
  const pick = (v: unknown, at: Marked, depth: number): unknown => {
    if (depth > DEEPEST) return undefined;
    // A row stays a row: its values mean nothing out of place.
    if (Array.isArray(v)) return v.map((x) => pick(x, at, depth + 1)).filter((x) => x !== undefined);
    // Marked as a value, it is read only while it is one.
    if (!record(v)) return at.size ? undefined : v;
    const kept = Object.entries(v).flatMap(([k, x]) => {
      const next = at.get(k);
      const left = next && pick(x, next, depth + 1);
      return left === undefined ? [] : [[k, left]];
    });
    return kept.length ? Object.fromEntries(kept) : undefined;
  };
  return pick(answer, marked, 0) ?? {};
}

/** The longest name of a field that can be marked. */
const NAME_CHARS = 200;
/** How many values are looked at before it is taken as not seen whole. */
const LOOKED_AT = 20_000;
/**
 * `people`: how many names of the path lead to a part that may be about somebody, for each such part, or to the value
 * itself. A list may, unless it shows it is of things; so may what was not seen whole.
 */
export type AnswerField = { path: string[]; value: string; whose?: ContactIdentity; people: number[] };

/** The plain values of an answer, for the owner to point at the one that says whose it is; likely ones first. */
export function answerFields(answer: unknown): AnswerField[] {
  const out = new Map<string, AnswerField>();
  const somebodys = new Set<string>();
  let looked = 0;
  let whole = true;
  const walk = (v: unknown, path: string[], depth: number, listed: boolean): void => {
    const name = path.at(-1) ?? "";
    if (++looked > LOOKED_AT || depth > DEEPEST || path.length > 12 || name.length > NAME_CHARS) {
      whole = false;
      return;
    }
    const here = JSON.stringify(path);
    if (Array.isArray(v)) {
      const things = hasAny(name, THINGS) && !listed;
      if (!things || v.some((x) => record(x) && !Object.keys(x).some((k) => hasAny(k, OF_THINGS)))) somebodys.add(here);
      for (const x of v) walk(x, path, depth + 1, true);
    } else if (record(v)) {
      for (const [k, x] of Object.entries(v)) walk(x, [...path, k], depth + 1, false);
    } else if (path.length) {
      if (out.get(here)?.value) return;
      if (out.size >= ANSWER_FIELDS * 3 && !out.has(here)) {
        whole = false;
        return;
      }
      const value = String(v ?? "").slice(0, 120);
      const whose = value && typeof v !== "boolean" ? guess(path) : undefined;
      out.set(here, { path, value, ...(whose ? { whose } : {}), people: [] });
    }
  };
  walk(answer, [], 0, false);
  const fields = [...out.values()];
  const about = (name: string) => hasAny(name, SOMEONES_PLACE);
  for (const { path } of fields) {
    const last = path.at(-1) ?? "";
    // A name with a number in it may be somebody's: "balances": { "C-77": … }.
    const code = /\d/.test(last);
    const named = hasAny(last, NAMED) && !hasAny(last, THINGS) && !hasAny(path.at(-2) ?? "", THINGS);
    if (code || hasAny(last, SOMEBODY_ELSE)) somebodys.add(JSON.stringify(path));
    // From the last name up: a part is somebody's by what it is called or by anything in it.
    let found = about(last) || code || named || !whole;
    for (let n = path.length - 1; n > 0; n--) {
      const part = JSON.stringify(path.slice(0, n));
      found ||= about(path[n - 1] ?? "") || /\d/.test(path[n - 1] ?? "") || somebodys.has(part);
      if (found) somebodys.add(part);
    }
  }
  for (const f of fields)
    f.people = f.path.flatMap((_, i) => (somebodys.has(JSON.stringify(f.path.slice(0, i + 1))) ? [i + 1] : []));
  return [...fields.filter((f) => f.whose), ...fields.filter((f) => !f.whose)].slice(0, ANSWER_FIELDS);
}

function guess(path: string[]): ContactIdentity | undefined {
  const name = path.join(" ");
  const last = path.at(-1) ?? "";
  if (hasAny(last, PHONE)) return "phone";
  if (hasAny(last, MAIL)) return "email";
  return hasAny(name, PERSONAL) && /(^|_|\b)(id|code|number|numero|codigo|nro)$/i.test(last) ? "code" : undefined;
}
