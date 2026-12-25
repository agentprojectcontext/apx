// What the owner may allow of a service's tool for other people, decided from the tool alone: which inputs say whose
// data is asked for, which tools always ask, and where the owner starts from (DECISIONS.md#d-336).
import type { AttentionBlock, AttentionChoice, AttentionLock, ContactIdentity } from "@apx/protocol";
import type { ServiceTool } from "./attention-grants.ts";
import {
  AMOUNTS,
  CATALOG,
  CODE,
  describesSomeone,
  doesFirst,
  FOR_ANYONE,
  hasAny,
  MAIL,
  MOMENTS,
  MONEY,
  namedForDoing,
  PERSONAL,
  PHONE,
  PICKS,
  RAW,
  runsWhat,
  SEARCH,
  SOMEONES,
  saysRaw,
  TAKES_AWAY,
  WRITES_TO,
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
  /** The agent may fill it in with what people tell it, when the owner leaves whose it is to the chat. */
  sayable: boolean;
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

/** What an input says of itself: beside a `$ref`, its own words are the ones the model reads. */
const saidOf = (v: unknown, s: Record<string, unknown> | undefined): string => {
  const said = record(v)?.description ?? s?.description;
  return typeof said === "string" ? said : "";
};
/** Beside a `$ref` only words: any other key would reach the model and not the checks. */
const cleanRef = (v: unknown): boolean => {
  const s = record(v);
  return !s || !("$ref" in s) || Object.keys(s).every((k) => ["$ref", "description", "title", "default"].includes(k));
};

/** Whether an input, or anything inside it, says whose data is asked for; one that cannot be read counts as yes. */
function asksWhose(name: string, v: unknown, root: Record<string, unknown>, depth = 0): boolean {
  if (hasAny(name, PERSONAL)) return true;
  const s = resolved(v, root);
  if (!s || depth > 6) return true;
  if (describesSomeone(saidOf(v, s))) return true;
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

/** Whether every value inside can be written from a chat: all of them named, and none says what to run or where to look. */
function sayable(name: string, v: unknown, root: Record<string, unknown>, depth = 0): boolean {
  const s = resolved(v, root);
  if (!s || depth > 6 || !cleanRef(v) || hasAny(name, RAW) || saysRaw(saidOf(v, s))) return false;
  if (/^(ur[il]|iri|regex)/i.test(String(s.format ?? ""))) return false;
  if (Array.isArray(s.enum) || "const" in s) return true;
  const options = ["anyOf", "oneOf"].flatMap((k) => (Array.isArray(s[k]) ? (s[k] as unknown[]) : []));
  if (options.length) return options.every((x) => record(x)?.type === "null" || sayable(name, x, root, depth + 1));
  const types = (Array.isArray(s.type) ? s.type : [s.type]).filter((t) => t !== "null");
  const inside = Object.entries(record(s.properties) ?? {});
  return (
    types.length > 0 &&
    types.every(
      (t) =>
        SCALARS.has(String(t)) ||
        (t === "array" && sayable(name, s.items, root, depth + 1)) ||
        (t === "object" && inside.length > 0 && inside.every(([k, x]) => sayable(k, x, root, depth + 1))),
    )
  );
}

/** Whether a value has only the parts its input names; what a service would take besides was never shown to the owner. */
export function onlyNamed(value: unknown, v: unknown, root: Record<string, unknown>, depth = 0): boolean {
  if (!value || typeof value !== "object") return true;
  const s = resolved(v, root);
  if (!s || depth > 6) return false;
  const options = ["anyOf", "oneOf"].flatMap((k) => (Array.isArray(s[k]) ? (s[k] as unknown[]) : []));
  if (options.length) return options.some((x) => onlyNamed(value, x, root, depth + 1));
  if (Array.isArray(value)) return value.every((x) => onlyNamed(x, s.items, root, depth + 1));
  const named = record(s.properties) ?? {};
  return Object.entries(value).every(([k, x]) => Object.hasOwn(named, k) && onlyNamed(x, named[k], root, depth + 1));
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

/** What a tool that may run things takes them in. */
const ASKED = new Set([...CODE, "code", "input", "text", "data", "payload", "codigo", "texto"]);

export function toolParams(t: ServiceTool): ToolParam[] {
  // A tool that runs what it is given says so somewhere, whatever its input is called.
  const runs = runsWhat(calledAs(t), t.description ?? "");
  const given = (name: string) => runs === "all" || (!!runs && (hasAny(name, SEARCH) || hasAny(name, ASKED)));
  const required = new Set(Array.isArray(t.inputSchema.required) ? t.inputSchema.required.map(String) : []);
  return Object.entries(record(t.inputSchema.properties) ?? {}).map(([name, v]) => {
    const s = resolved(v, t.inputSchema) ?? {};
    const type = Array.isArray(s.type) ? s.type.find((x) => x !== "null") : s.type;
    return {
      name,
      ...(saidOf(v, s) ? { description: saidOf(v, s).slice(0, SHOWN_INPUT) } : {}),
      ...(typeof type === "string" ? { type } : {}),
      required: required.has(name),
      personal: asksWhose(name, v, t.inputSchema),
      plain: plainSchema(v, t.inputSchema),
      narrow: narrow(name, v, t.inputSchema),
      sayable: sayable(name, v, t.inputSchema) && (!given(name) || narrow(name, v, t.inputSchema)),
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
  const first = doesFirst(t.description ?? "");
  if ([...calledAs(t), ...first].some((n) => hasAny(n, MONEY))) return "money";
  // After an "and" it may only confirm to the same person: there, only what it does first counts.
  return [...calledAs(t), ...first.slice(0, 1)].some((n) => hasAny(n, WRITES_TO)) ? "others" : undefined;
}

/** What it does stays done: the owner is told before letting it go alone. */
export const cannotUndo = (t: ServiceTool): boolean =>
  !reads(t) &&
  (t.annotations?.destructiveHint === true ||
    calledAs(t).some((n) => hasAny(n, TAKES_AWAY)) ||
    calledAs(t).some(namedForDoing));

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
  if (c.mode === "alone" && alwaysAsks(t)) return "this one always asks you";
  if (c.data === "told") {
    if (bound.length || c.proof) return "either APX makes sure whose it is, or the agent goes by what it is told";
    const raw = c.open.find((n) => !byName.get(n)?.sayable);
    return raw === undefined ? undefined : `"${raw}" is not for anyone outside to write`;
  }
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
  if (c.mode === "alone" && c.data === "public" && !reads(t))
    return "a change is either of who is writing, or by what the agent is told";
  return undefined;
}

const identityFor = (name: string): ContactIdentity =>
  hasAny(name, PHONE) ? "phone" : hasAny(name, MAIL) ? "email" : "code";

export type Suggestion = {
  /** Absent when APX has no way to make sure whose it is: only going by what people tell the agent is left. */
  choice?: AttentionChoice;
  /** Inputs left out because anything can be written in them: the owner opens each, or nobody does. */
  doubts: string[];
  /** It works once the owner points at what in its answer says whose it is. */
  needsProof: boolean;
  /** The owner may say instead that anyone can know it. */
  publicOk: boolean;
  /** The owner may leave whose it is to the agent and the chat: APX checks nothing then. */
  toldOk: boolean;
};

/** Any proof: to tell whether the tool would do with one the owner has yet to point at. */
const SOME_PROOF = { path: ["-"], from: "code" as const, reads: [["-"]] };

/**
 * Where the owner starts from: the most careful way the tool still works, once they decided the doubts it needs.
 * One that can be asked for something in particular starts asking for a proof, unless all that is said of it is for
 * anyone; `careful`: a tool the owner made does too, whatever it is asked. A change nobody is tied to goes by what the
 * agent is told and starts asking; a reading tool never starts so, the owner says it.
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
  const told: AttentionChoice = {
    ...choice(params.filter((p) => p.sayable).map((p) => p.name)),
    data: "told",
    bind: [],
    mode: "ask",
  };
  const toldOk = !choiceProblem(t, told);
  if (!works(open) || (!own && !reads(t))) {
    if (!toldOk) return { blocked: "unclear_inputs" };
    return { ...(reads(t) ? {} : { choice: told }), doubts: [], needsProof: false, publicOk: false, toldOk };
  }
  const doubts = doubtful.map((p) => p.name).filter((n) => !open.includes(n) && works([...open, n]));
  const publicOk = !own && !choiceProblem(t, { ...choice([...new Set([...open, ...needs])]), data: "public" });
  return { choice: choice(open), doubts, needsProof, publicOk, toldOk };
}
