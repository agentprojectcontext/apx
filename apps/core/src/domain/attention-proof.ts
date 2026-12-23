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

/** How a field names a person, told from its name and the one it is inside of; undefined when it names nobody. */
function naming(key: string, inside: string | undefined, proof: AttentionProof): Kind | undefined {
  const last = proof.path.at(-1) ?? "";
  // A name like "id" says a person only where the proof found it: inside "customer", not in every record.
  if (key === last && (hasAny(last, PERSONAL) || inside === proof.path.at(-2))) return kindOf(proof.from);
  const within = inside !== undefined && hasAny(inside, PERSONAL);
  if (hasAny(key, PHONE) || (within && hasAny(inside, PHONE))) return "phone";
  if (hasAny(key, MAIL) || (within && hasAny(inside, MAIL))) return "mail";
  if (hasAny(key, PERSONAL)) return NUMBERED.test(key) ? "id" : "other";
  return within ? (NUMBERED.test(key) ? "id" : "other") : undefined;
}

/**
 * What is handed over of an answer that proved theirs: the records that prove it, and of the rest only what names
 * nobody else. A record elsewhere that names someone goes whole, unless it says it is theirs too.
 */
export function onlyTheirs(answer: unknown, proof: AttentionProof, who: string): unknown {
  const kind = kindOf(proof.from);
  const theirs = (v: unknown) => same(v, who, proof.from, proof.country);
  /** Every way a value names a person: `true` is them, `false` someone else, undefined cannot be told. */
  const named = (v: unknown, key: string, inside: string | undefined): (boolean | undefined)[] => {
    if (Array.isArray(v)) return v.flatMap((x) => named(x, key, inside));
    if (record(v)) return Object.entries(v).flatMap(([k, x]) => named(x, k, key));
    const how = v === null || v === "" ? undefined : naming(key, inside, proof);
    return how === undefined ? [] : [how === kind ? theirs(v) : undefined];
  };
  const elsewhere = (v: unknown, key: string, inside: string | undefined): unknown => {
    if (Array.isArray(v)) return v.map((x) => elsewhere(x, key, inside)).filter((x) => x !== undefined);
    const all = named(v, key, inside);
    return all.includes(false) || (all.length > 0 && !all.includes(true)) ? undefined : v;
  };
  const walk = (v: unknown, path: readonly string[], key: string | undefined): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, path, key));
    if (!record(v)) return v;
    return Object.fromEntries(
      Object.entries(v).flatMap(([k, x]) => {
        if (k === path[0]) return [[k, walk(x, path.slice(1), k)]];
        // A plain field of a record that is theirs is theirs, unless it is someone else's number of the same kind.
        const plain = Array.isArray(x) ? !x.some((y) => typeof y === "object" && y !== null) : !record(x);
        const kept = plain ? (named(x, k, undefined).includes(false) ? undefined : x) : elsewhere(x, k, key);
        return kept === undefined ? [] : [[k, kept]];
      }),
    );
  };
  return walk(answer, proof.path, undefined);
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
