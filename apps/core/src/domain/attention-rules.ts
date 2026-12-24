// What the owner may allow of a service's tool for other people, decided from the tool alone: which inputs say whose
// data is asked for, which tools always ask, and where the owner starts from (DECISIONS.md#d-336).
import type { AttentionBlock, AttentionChoice, AttentionLock, ContactIdentity } from "@apx/protocol";
import type { ServiceTool } from "./attention-grants.ts";
import {
  ALWAYS_ASKS,
  AMOUNTS,
  CATALOG,
  CODE,
  describesSomeone,
  FOR_ANYONE,
  hasAny,
  MAIL,
  MOMENTS,
  namedForDoing,
  PERSONAL,
  PHONE,
  PICKS,
  SEARCH,
  SOMEONES,
} from "./attention-words.ts";

/** As much of what a tool, or one of its inputs, says of itself as the owner is shown; the model reads no more. */
export const SHOWN_DESCRIPTION = 1000;
export const SHOWN_INPUT = 300;

/** Calls a contact gets in a day unless the owner says otherwise. */
const READS_A_DAY = 30;
const CHANGES_A_DAY = 5;

export type ToolParam = {
  name: string;
  description?: string | undefined;
  type?: string | undefined;
  required: boolean;
  personal: boolean;
  /** A plain value or a list of them: nothing inside it can name someone else. */
  plain: boolean;
  /** It cannot name anyone, so it may start open. */
  narrow: boolean;
};

const record = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const SCALARS = new Set(["string", "number", "integer", "boolean"]);

/** A schema with its local `$ref` followed. */
function resolved(v: unknown, root: Record<string, unknown>, depth = 0): Record<string, unknown> | undefined {
  const s = record(v);
  const ref = typeof s?.$ref === "string" ? /^#\/(\$defs|definitions)\/([^/]+)$/.exec(s.$ref) : undefined;
  if (!s || !("$ref" in s)) return s;
  return ref && depth < 5 ? resolved(record(root[ref[1] ?? ""])?.[ref[2] ?? ""], root, depth + 1) : undefined;
}

/** Whether an input, or anything inside it, says whose data is asked for; one that cannot be read counts as yes. */
function asksWhose(name: string, v: unknown, root: Record<string, unknown>, depth = 0): boolean {
  if (hasAny(name, PERSONAL)) return true;
  const s = resolved(v, root);
  if (!s || depth > 6) return true;
  if (typeof s.description === "string" && describesSomeone(s.description)) return true;
  const inside = [
    s.items,
    ...["anyOf", "oneOf", "allOf"].flatMap((k) => (Array.isArray(s[k]) ? (s[k] as unknown[]) : [])),
  ];
  return (
    Object.entries(record(s.properties) ?? {}).some(([k, x]) => asksWhose(k, x, root, depth + 1)) ||
    inside.some((x) => x !== undefined && asksWhose("", x, root, depth + 1))
  );
}

/** A value that can only be one of a few, a yes or no, a moment or an amount: nobody can be named with it. */
function narrow(name: string, v: unknown, root: Record<string, unknown>): boolean {
  const s = resolved(v, root);
  if (!s) return false;
  if (Array.isArray(s.enum) || "const" in s) return true;
  if (Array.isArray(s.anyOf)) return s.anyOf.every((x) => record(x)?.type === "null" || narrow(name, x, root));
  const types = (Array.isArray(s.type) ? s.type : [s.type]).filter((t) => t !== "null");
  const names = [PICKS, SEARCH, CODE, SOMEONES].some((k) => hasAny(name, k)) && !hasAny(name, FOR_ANYONE);
  const moment = ["date", "time", "date-time"].includes(String(s.format)) || hasAny(name, MOMENTS);
  return (
    types.length > 0 &&
    types.every(
      (t) =>
        t === "boolean" ||
        (t === "string" && moment && !names) ||
        ((t === "number" || t === "integer") && !names && (hasAny(name, AMOUNTS) || hasAny(name, MOMENTS))) ||
        (t === "array" && narrow(name, s.items, root)),
    )
  );
}

function plainSchema(v: unknown, root: Record<string, unknown>, lists = true): boolean {
  const s = resolved(v, root);
  if (!s) return false;
  if (Array.isArray(s.enum) || "const" in s) return true;
  if (Array.isArray(s.anyOf)) return s.anyOf.every((x) => record(x)?.type === "null" || plainSchema(x, root, lists));
  const types = (Array.isArray(s.type) ? s.type : [s.type]).filter((t) => t !== "null");
  if (!types.length) return false;
  return types.every((t) => SCALARS.has(String(t)) || (t === "array" && lists && plainSchema(s.items, root, false)));
}

/** A schema whose inputs are all named at its top: only there can one be hidden for sure. */
function clearInputs(schema: Record<string, unknown>): boolean {
  if (schema.type !== undefined && schema.type !== "object") return false;
  return !["anyOf", "oneOf", "allOf", "not", "if", "$ref", "patternProperties", "dependentSchemas"].some(
    (k) => k in schema,
  );
}

/** What it is called, for the model and for people: either one tells what it does. */
const calledAs = (t: ServiceTool): string[] =>
  [t.name, t.title, t.annotations?.title].filter((x): x is string => typeof x === "string");

export const reads = (t: ServiceTool): boolean =>
  t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint !== true && !calledAs(t).some(namedForDoing);

export function toolParams(t: ServiceTool): ToolParam[] {
  const required = new Set(Array.isArray(t.inputSchema.required) ? t.inputSchema.required.map(String) : []);
  return Object.entries(record(t.inputSchema.properties) ?? {}).map(([name, v]) => {
    const s = resolved(v, t.inputSchema) ?? {};
    const type = Array.isArray(s.type) ? s.type.find((x) => x !== "null") : s.type;
    return {
      name,
      ...(typeof s.description === "string" ? { description: s.description.slice(0, SHOWN_INPUT) } : {}),
      ...(typeof type === "string" ? { type } : {}),
      required: required.has(name),
      personal: asksWhose(name, v, t.inputSchema),
      plain: plainSchema(v, t.inputSchema),
      narrow: narrow(name, v, t.inputSchema),
    };
  });
}

/** A reading tool about people's own things ("get_order"), not about what is there for anyone ("available_slots"). */
const showsSomeones = (t: ServiceTool): boolean =>
  reads(t) && calledAs(t).some((n) => hasAny(n, SOMEONES) && !hasAny(n, FOR_ANYONE));

/** An input that picks out one of somebody's things: "order_id", "ticket". */
const picksSomeones = (p: ToolParam | undefined): boolean =>
  !!p && !p.narrow && hasAny(p.name, SOMEONES) && !hasAny(p.name, FOR_ANYONE);

/** The name people see says it is for anyone, and nothing else said of it is about people's things. */
const saysForAnyone = (t: ServiceTool): boolean => {
  const seen = calledAs(t).at(-1) ?? "";
  return (
    (hasAny(seen, FOR_ANYONE) || hasAny(seen, CATALOG)) &&
    ![...calledAs(t), t.description ?? ""].some((n) => hasAny(n, SOMEONES))
  );
};

/** Why this tool asks every time, whatever the owner would choose. */
export function alwaysAsks(t: ServiceTool): AttentionLock | undefined {
  if (reads(t)) return undefined;
  if (calledAs(t).some((n) => hasAny(n, ALWAYS_ASKS))) return "money_or_others";
  return t.annotations?.destructiveHint === true || calledAs(t).some(namedForDoing) ? "cannot_undo" : undefined;
}

/** What is wrong with allowing the tool this way, in words for whoever asked; undefined when it holds. */
export function choiceProblem(t: ServiceTool, c: AttentionChoice): string | undefined {
  const params = toolParams(t);
  const byName = new Map(params.map((p) => [p.name, p]));
  const bound = c.bind.map((b) => b.param);
  const named = [...bound, ...Object.keys(c.fixed), ...c.open];
  if (new Set(named).size !== named.length) return "an input is decided twice";
  const unknown = named.find((n) => !byName.has(n));
  if (unknown !== undefined) return `the tool has no input "${unknown}"`;
  const missing = params.find((p) => p.required && !named.includes(p.name));
  if (missing) return `"${missing.name}" is needed and nobody fills it in`;
  const scalar = [...bound, ...Object.keys(c.fixed)].find((n) => !SCALARS.has(byName.get(n)?.type ?? ""));
  if (scalar !== undefined) return `"${scalar}" does not take a plain value`;
  if (!clearInputs(t.inputSchema)) return "its inputs cannot be told apart, so it could answer about someone else";
  const theirs = c.open.find((n) => byName.get(n)?.personal);
  if (theirs !== undefined)
    return `"${theirs}" says whose data is asked for: let APX fill it in with who is writing, or leave it out`;
  // The answer comes after the deed: it can hold back what is read, never undo what was changed.
  if (c.proof && (c.data !== "own" || !reads(t))) return "only a reading tool can be checked by what it answers";
  if (c.data === "own" && !bound.length && !c.proof)
    return "nothing tells the service who is writing, so it could answer about someone else";
  const searches = c.data === "own" && !c.proof;
  const free = c.open.find((n) => !byName.get(n)?.plain || hasAny(n, CODE) || (searches && hasAny(n, SEARCH)));
  if (free !== undefined) return `"${free}" takes free searches, which could ask about someone else`;
  if (c.data === "public" && reads(t)) {
    const picks = c.open.some((n) => hasAny(n, PICKS));
    if (showsSomeones(t) || (picks && hasAny(t.name, SOMEONES)) || c.open.some((n) => picksSomeones(byName.get(n))))
      return "it shows someone's things and nothing says whose";
  }
  if (c.mode === "alone" && !reads(t)) {
    if (c.data !== "own") return "a change that is not tied to who is writing always asks you";
    if (alwaysAsks(t)) return "this one always asks you";
  }
  return undefined;
}

const identityFor = (name: string): ContactIdentity =>
  hasAny(name, PHONE) ? "phone" : hasAny(name, MAIL) ? "email" : "code";

export type Suggestion = {
  choice: AttentionChoice;
  /** Inputs left out because anything can be written in them: the owner opens each, or nobody does. */
  doubts: string[];
  /** It works once the owner points at what in its answer says whose it is. */
  needsProof: boolean;
  /** The owner may say instead that anyone can know it. */
  publicOk: boolean;
};

/** Any proof: to tell whether the tool would do with one the owner has yet to point at. */
const SOME_PROOF = { path: ["-"], from: "code" as const, reads: [["-"]] };

/**
 * Where the owner starts from: the most careful way the tool still works, once they decided the doubts it needs.
 * One that can be asked for something in particular starts asking for a proof, unless all that is said of it is for
 * anyone; `careful`: a tool the owner made does too, whatever it is asked.
 */
export function suggestedChoice(t: ServiceTool, careful = false): Suggestion | { blocked: AttentionBlock } {
  const params = toolParams(t);
  const theirs = params.filter((p) => p.personal);
  // The ones it needs; when it needs none, the first one, or it would answer about nobody or everybody.
  const needed = theirs.filter((p) => p.required);
  const bind = (needed.length ? needed : theirs.slice(0, 1)).map((p) => ({ param: p.name, from: identityFor(p.name) }));
  const own = bind.length > 0;
  const rest = params.filter((p) => !p.personal);
  const doubtful = rest.filter((p) => !p.narrow);
  const needs = doubtful.filter((p) => p.required).map((p) => p.name);
  const picks = rest.some(picksSomeones);
  const particular = careful || doubtful.length > 0 || hasAny(t.description ?? "", SOMEONES);
  const needsProof = !own && reads(t) && (showsSomeones(t) || picks || (particular && !saysForAnyone(t)));
  const choice = (open: string[]): AttentionChoice => ({
    data: own || needsProof ? "own" : "public",
    bind,
    fixed: {},
    open,
    mode: reads(t) ? "alone" : "ask",
    per_day: reads(t) ? READS_A_DAY : CHANGES_A_DAY,
  });
  const works = (names: string[]) => {
    const c = choice([...new Set([...names, ...needs])]);
    return !choiceProblem(t, needsProof ? { ...c, proof: SOME_PROOF } : c);
  };
  // What it needs to find the thing is safe to leave to them: the answer is checked before it is read.
  const open: string[] = needsProof ? [...needs] : [];
  for (const p of rest) if (p.narrow && (p.required || works([...open, p.name]))) open.push(p.name);
  if (!works(open)) return { blocked: "unclear_inputs" };
  const doubts = doubtful.map((p) => p.name).filter((n) => !open.includes(n) && works([...open, n]));
  const publicOk = !own && !choiceProblem(t, { ...choice([...new Set([...open, ...needs])]), data: "public" });
  return { choice: choice(open), doubts, needsProof, publicOk };
}
