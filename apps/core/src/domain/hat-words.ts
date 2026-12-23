// What is left out of an agent's instructions once its project works with one (DECISIONS.md#d-322): the sentences that
// only spoke of the team it had. The text itself is never written, here or in its file: only where each cut falls is
// kept, with the mark of the text it was read in, so an edited text counts whole until it is read again.
import { createHash } from "node:crypto";
import { z } from "zod";
import { qb, type Sql } from "./sql.ts";

const Cut = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);
const Kept = z.object({
  hash: z.string(),
  cuts: z.array(Cut),
  /** The owner chose the text as it was written: nothing is left out, whatever it says later. */
  original: z.boolean().optional(),
});
type Kept = z.infer<typeof Kept>;
export type Cut = z.infer<typeof Cut>;

/** `n`: how it is named to who reads it; a sentence without one is never left out. */
export type Sentence = { start: number; end: number; text: string; n?: number };

/** A limit, or a permission to ask for: words that hold an agent back stay, whoever they name. */
const LIMIT = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${[
    "no|not|never|nor|none|nothing|nobody|without|only|unless|until|except|cannot|\\p{L}+n['’]t|avoid|forbid\\p{L}*|ask|asks|confirm\\p{L}*|approv\\p{L}*|permission|authori[sz]\\p{L}*|stop|before|limit\\p{L}*|secret|private",
    "nunca|jamás|ni|ningun\\p{L}*|ningún|nada|nadie|sin|solo|sólo|solamente|salvo|excepto|hasta|evit\\p{L}*|prohib\\p{L}*|pregunt\\p{L}*|consult\\p{L}*|pid\\p{L}+|pedí|pedir\\p{L}*|permiso\\p{L}*|autoriz\\p{L}*|aprob\\p{L}*|aprueb\\p{L}*|antes|límite\\p{L}*|secret\\p{L}*|privad\\p{L}*",
    "não|nao|nem|jamais|sem|apenas|somente|antes|ne|pas|sans|sauf|avant|seulement|demand\\p{L}*|non|mai|senza|prima|nicht|kein\\p{L}*|nie|niemals|ohne|nur|vor|frag\\p{L}*",
  ].join("|")})(?![\\p{L}\\p{N}])`,
  "iu",
);
/** A figure, a link, an address or a command: what it knows, told along with whom to tell. */
const FACT = /\d|`|https?:|\S@\S+\.\S/;
/** What a sentence about a team says when it names nobody. */
const TEAM =
  /(?<![\p{L}\p{N}])(?:teams?|teammates?|agents?|colleagues?|co-?workers?|coordinators?|orchestrators?|equipos?|agentes?|compañer[oa]s?|colegas?|coordinador(?:a|es|as)?|orquestador(?:a|es|as)?|equipes?|équipes?|agenti|collègues?|kollegen?|agenten)(?![\p{L}\p{N}])/iu;
/** Names as they are written: "Sol" is somebody, "sol" is the sun. */
const naming = (names: readonly string[]): RegExp | undefined => {
  const known = names.map((n) => n.trim()).filter(Boolean);
  return known.length
    ? new RegExp(
        `(?<![\\p{L}\\p{N}])(?:${known.map((n) => n.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`,
        "u",
      )
    : undefined;
};
/** The most of a text that is read, as a turn carries it. */
const READ_CHARS = 30_000;
/** What a line of a list, a quote or a title starts with: a line with nothing else left goes whole. */
const MARKER = /^[ \t]*(?:(?:[-*+•>]|#{1,6}|\d{1,3}[.)])[ \t]+)*(?:\[[ xX]\][ \t]+)?/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;

const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 32);

/** The lines of a text, each with where it starts and ends (its line break left out). */
function* linesOf(text: string): Generator<{ start: number; end: number }> {
  let start = 0;
  while (start <= text.length) {
    const next = text.indexOf("\n", start);
    const end = next < 0 ? text.length : next;
    yield { start, end };
    start = end + 1;
  }
}

/**
 * The sentences of a text, in order. Only one that names the team (`names`) or speaks of one has a number, so nothing
 * else can go whatever a model answers; nor what sets a limit or gives a fact, nor code or a table.
 */
export function sentencesOf(text: string, names: readonly string[]): Sentence[] {
  const named = naming(names);
  const out: Sentence[] = [];
  const split = new Intl.Segmenter(undefined, { granularity: "sentence" });
  let fence: string | undefined;
  let n = 0;
  for (const { start, end } of linesOf(text)) {
    if (start >= READ_CHARS) break;
    const line = text.slice(start, end);
    const mark = FENCE.exec(line)?.[1];
    const code = Boolean(fence) || Boolean(mark);
    if (mark) fence = !fence ? mark : mark[0] === fence[0] && mark.length >= fence.length ? undefined : fence;
    const from = code ? 0 : (MARKER.exec(line)?.[0].length ?? 0);
    for (const { segment, index } of split.segment(line.slice(from))) {
      if (!segment.trim()) continue;
      const at = start + from + index;
      const team = named?.test(segment) || TEAM.test(segment);
      const fixed =
        !team ||
        code ||
        line.trimStart().startsWith("|") ||
        at + segment.length > READ_CHARS ||
        LIMIT.test(segment) ||
        FACT.test(segment);
      out.push({ start: at, end: at + segment.length, text: segment.trim(), ...(fixed ? {} : { n: ++n }) });
    }
  }
  return out;
}

/** A text without its cuts: what is left is the same words in the same order. */
function without(text: string, cuts: readonly Cut[]): string {
  if (!cuts.length) return text;
  const lines: string[] = [];
  for (const { start, end } of linesOf(text)) {
    const here = cuts.filter(([a, b]) => a < end && b > start);
    if (!here.length) {
      lines.push(text.slice(start, end));
      continue;
    }
    let left = "";
    let at = start;
    for (const [a, b] of here) {
      left += text.slice(at, Math.max(a, at));
      at = Math.max(at, Math.min(b, end));
    }
    left += text.slice(at, end);
    // With only its dash, its number or its title mark left, the line goes.
    const mark = MARKER.exec(text.slice(start, end))?.[0] ?? "";
    if (left.slice(mark.length).trim()) lines.push(left.trimEnd());
  }
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function hatWordsRepo(q: Sql, changed: () => void) {
  const keyOf = (agent: string) => `hat-words:${agent}`;
  const read = (agent: string): Kept | undefined => {
    const row = q.one(qb.selectFrom("meta").select("value").where("key", "=", keyOf(agent)));
    return row ? Kept.parse(JSON.parse(row.value)) : undefined;
  };
  const write = (agent: string, kept: Kept): void => {
    const value = JSON.stringify(kept);
    q.run(
      qb
        .insertInto("meta")
        .values({ key: keyOf(agent), value })
        .onConflict((c) => c.column("key").doUpdateSet({ value })),
    );
    changed();
  };
  /** What was found in this very text; nothing for one edited since. */
  const cutsIn = (agent: string, text: string): Cut[] => {
    const kept = read(agent);
    return kept?.hash === hashOf(text) ? kept.cuts : [];
  };
  return {
    /** Whether this text is still to be read for what it says of the team. */
    unread(agent: string, text: string): boolean {
      if (!text.trim()) return false;
      const kept = read(agent);
      return !kept?.original && kept?.hash !== hashOf(text);
    },
    /** What was found in a text. */
    keep(agent: string, text: string, gone: readonly Sentence[]): void {
      write(agent, { hash: hashOf(text), cuts: gone.map((s): Cut => [s.start, s.end]) });
    },
    /** The text the agent works with. */
    text(agent: string, text: string): string {
      return read(agent)?.original ? text : without(text, cutsIn(agent, text));
    },
    /** The whole text in pieces, the ones left out marked, and whether the owner chose the original. */
    shown(agent: string, text: string): { parts: Array<{ text: string; cut?: true }>; original: boolean } {
      const parts: Array<{ text: string; cut?: true }> = [];
      let at = 0;
      for (const [a, b] of cutsIn(agent, text)) {
        if (a > at) parts.push({ text: text.slice(at, a) });
        parts.push({ text: text.slice(a, b), cut: true });
        at = b;
      }
      if (at < text.length) parts.push({ text: text.slice(at) });
      return { parts, original: Boolean(read(agent)?.original) };
    },
    /** The owner works with the text as it was written, or without what was left out of it again. */
    useOriginal(agent: string, original: boolean): void {
      const kept = read(agent) ?? { hash: "", cuts: [] };
      write(agent, { hash: kept.hash, cuts: kept.cuts, ...(original ? { original } : {}) });
    },
  };
}
