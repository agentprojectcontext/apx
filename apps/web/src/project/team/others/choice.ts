// What the owner is deciding about one tool, as the form holds it, and the choice it amounts to (DECISIONS.md#d-336).
import type {
  AttentionChoice,
  AttentionOffer,
  AttentionProof,
  AttentionTool,
  ContactIdentity,
  Result,
} from "@apx/protocol";

/** Who fills in an input: the agent from the chat, always the same value, APX with who writes, or nobody. */
export type Fill =
  | { by: "chat" }
  | { by: "value"; value: string }
  | { by: "who"; from: ContactIdentity }
  | { by: "none" };

export type Form = {
  data: AttentionChoice["data"];
  fills: Record<string, Fill>;
  proof?: AttentionProof | undefined;
  /** The number picked says no country: it proves nothing until the owner says which. */
  noCountry?: boolean;
  mode: AttentionChoice["mode"];
  perDay: string;
};

type Param = AttentionOffer["params"][number];

export function formOf(offer: AttentionOffer, had?: AttentionTool): Form {
  const c = had?.choice ?? offer.suggested;
  // A change nobody was tied to goes by what the agent is told.
  const told = offer.told_ok && (c ? c.data === "public" && !offer.reads : true);
  const fill = (p: Param): Fill => {
    const bound = c?.bind.find((b) => b.param === p.name);
    if (bound) return { by: "who", from: bound.from };
    const fixed = c?.fixed[p.name];
    if (fixed !== undefined) return { by: "value", value: String(fixed) };
    return { by: (c ? c.open.includes(p.name) : p.sayable) ? "chat" : "none" };
  };
  return {
    data: told ? "told" : (c?.data ?? "own"),
    fills: Object.fromEntries(offer.params.map((p) => [p.name, fill(p)])),
    proof: c?.proof,
    mode: c?.mode ?? (offer.reads ? "alone" : "ask"),
    perDay: String(c?.per_day ?? (offer.reads ? 30 : 5)),
  };
}

const bound = (f: Form) => Object.values(f.fills).some((x) => x.by === "who");

/** Whose it may be, for the owner to choose; one way is no choice. */
export const whoseWays = (o: AttentionOffer): Form["data"][] => {
  const careful = o.suggested && o.suggested.data !== "told" ? o.suggested : undefined;
  return [
    ...(o.reads && o.public_ok ? (["public"] as const) : []),
    ...(careful && (careful.data === "own" || o.reads) ? (["own"] as const) : []),
    ...(o.told_ok ? (["told"] as const) : []),
  ];
};

/** The form once whose it is changes: by what the agent is told, it fills in everything; else, as the owner started. */
export function withWhose(o: AttentionOffer, f: Form, data: Form["data"]): Form {
  const start = formOf(o);
  const fill = (p: Param): Fill => {
    const now = f.fills[p.name];
    if (now?.by === "value" && !p.personal) return now;
    return data === "told" ? { by: p.sayable ? "chat" : "none" } : (start.fills[p.name] ?? { by: "none" });
  };
  return { ...f, data, proof: undefined, fills: Object.fromEntries(o.params.map((p) => [p.name, fill(p)])) };
}

/** Its answer has to be checked: it shows someone's things and nothing it is asked says whose. */
export const wantsProof = (o: AttentionOffer, f: Form): boolean => o.reads && f.data === "own" && !bound(f);

/** A fixed value as its input takes it; undefined when it does not. */
function typed(p: Param, raw: string): string | number | boolean | undefined {
  const v = raw.trim();
  if (!v) return undefined;
  if (p.type === "boolean") return v === "true" ? true : v === "false" ? false : undefined;
  if (p.type === "number" || p.type === "integer") return Number.isFinite(Number(v)) ? Number(v) : undefined;
  return v;
}

export const byPhone = (from: ContactIdentity): boolean => from === "phone" || from === "phone_digits";

/** What is still missing before it can be allowed. */
export type Gap =
  | { kind: "proof" }
  | { kind: "reads" }
  | { kind: "country" }
  | { kind: "input"; param: string }
  | { kind: "times" };

export function gapOf(o: AttentionOffer, f: Form): Gap | undefined {
  for (const p of o.params) {
    const x = f.fills[p.name] ?? { by: "none" };
    if (x.by === "none" ? p.required : x.by === "value" && typed(p, x.value) === undefined)
      return { kind: "input", param: p.name };
  }
  if (wantsProof(o, f)) {
    if (!f.proof) return { kind: "proof" };
    if (f.noCountry && byPhone(f.proof.from) && !f.proof.country) return { kind: "country" };
    if (!f.proof.reads.length) return { kind: "reads" };
  }
  const n = Number(f.perDay);
  return Number.isInteger(n) && n >= 1 && n <= 200 ? undefined : { kind: "times" };
}

export function choiceOf(o: AttentionOffer, f: Form): AttentionChoice {
  const entries = o.params.map((p) => [p, f.fills[p.name] ?? { by: "none" }] as const);
  const tied = bound(f);
  return {
    data: f.data === "told" ? "told" : tied || (o.reads && f.data === "own") ? "own" : "public",
    bind: entries.flatMap(([p, x]) => (x.by === "who" ? [{ param: p.name, from: x.from }] : [])),
    fixed: Object.fromEntries(
      entries.flatMap(([p, x]) => {
        const v = x.by === "value" ? typed(p, x.value) : undefined;
        return v === undefined ? [] : [[p.name, v]];
      }),
    ),
    open: entries.flatMap(([p, x]) => (x.by === "chat" ? [p.name] : [])),
    ...(wantsProof(o, f) && f.proof ? { proof: f.proof } : {}),
    mode: o.always_asks ? "ask" : f.mode,
    per_day: Number(f.perDay),
  };
}

export type Found = Result<"attention.try">["fields"][number];

/** It is in a part that may be about somebody, and not the one that says whose the answer is. */
export const maybeOthers = (f: Found, proof: string[]): boolean =>
  f.people.some((n) => n > proof.length || f.path.slice(0, n).some((name, i) => name !== proof[i]));

/** An input or a field of an answer by its name in the service, as words: "order_id" → "Order id". */
export function worded(name: string): string {
  const s = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Where a value of the answer is, as words. */
export const pathWords = (path: string[]): string => path.map(worded).join(" › ");

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
