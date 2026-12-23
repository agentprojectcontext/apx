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

/**
 * What is handed over of an answer that proved theirs: a record or a field elsewhere in it that names another person is
 * left out.
 */
export function onlyTheirs(answer: unknown, proof: AttentionProof, who: string): unknown {
  const kind =
    proof.from === "phone" || proof.from === "phone_digits" ? PHONE : proof.from === "email" ? MAIL : undefined;
  const last = proof.path.at(-1);
  const names = (k: string) => k === last || (kind !== undefined && hasAny(k, kind));
  const others = (v: unknown): boolean =>
    Array.isArray(v)
      ? v.some(others)
      : v !== null && v !== "" && !record(v) && !same(v, who, proof.from, proof.country);
  /** `path`: what is left of the proof's path, for the records on it. */
  const walk = (v: unknown, path: readonly string[] | undefined): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, path)).filter((x) => x !== undefined);
    if (!record(v)) return v;
    const out: [string, unknown][] = [];
    for (const [k, x] of Object.entries(v)) {
      const on = path?.[0] === k;
      if (!on && names(k) && others(x)) {
        if (path) continue;
        return undefined;
      }
      const kept = walk(x, on ? path?.slice(1) : undefined);
      if (kept !== undefined) out.push([k, kept]);
    }
    return Object.fromEntries(out);
  };
  return walk(answer, proof.path);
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
