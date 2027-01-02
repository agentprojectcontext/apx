export const memoryPlain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** A text ready to be compared with many others: cleaning it is the slow part, so it is done once. */
type MemoryText = { plain: string; spaced: string; digits(): string; negated(): boolean; words(): Set<string> };

const once = <T>(make: () => T): (() => T) => {
  let made: { value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
};

export function memoryText(text: string): MemoryText {
  const plain = memoryPlain(text);
  return {
    plain,
    spaced: ` ${plain} `,
    digits: once(() => (plain.match(/\d+/g) ?? []).join(",")),
    negated: once(() => /\b(no|not|never|nunca|sin|without)\b/.test(plain)),
    words: once(() => new Set(plain.split(" ").filter((w) => w.length > 3))),
  };
}

/** Conservative overlap also catches a forgotten quote inside a longer source message. */
export function sameMemoryText(a: MemoryText, b: MemoryText): boolean {
  const x = a.plain,
    y = b.plain;
  if (!x || !y) return false;
  if (x === y) return true;
  const [long, short] = x.length > y.length ? [a, b] : [b, a];
  if (short.plain.length >= 18 && long.spaced.includes(short.spaced)) return true;
  if (a.digits() !== b.digits() || a.negated() !== b.negated()) return false;

  const left = a.words(),
    right = b.words();
  const most = Math.max(left.size, right.size);
  // Not enough words in the smaller one to reach the share below.
  if (Math.min(left.size, right.size) < 0.75 * most) return false;
  let shared = 0;
  for (const w of left) if (right.has(w)) shared++;
  return shared >= 3 && shared / most >= 0.75;
}

/** Automatic deduplication must not collapse corrections with the same bag of words. */
export const memoryKey = (text: string) =>
  text
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!]+$/, "");
export const duplicateMemory = (a: string, b: string) => memoryKey(a) === memoryKey(b);

// A commit hash on its own (not part of a UUID) or a CI run id, beside a word that reports work done.
const COMMIT = /(?<![\w-])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,12}(?![\w-])/i;
const RUN_ID = /(?:\b(?:run|ci|job|build|workflow)\s*#?|[a-z])\d{9,}\b/i;
const DONE_WORD =
  /\b(commits?|commite\w*|merged?|mergead\w*|pushed|pushead\w*|ci|verde|green|publicad[ao]s?|released?|desplegad[ao]s?|deployed)\b/i;
// A diary line: "Acme review 2026-10-07: commented on…".
const DATED_ENTRY = /^[^\n]{0,40}?\b\d{4}-\d{2}-\d{2}\b[^\n:]{0,20}:/;

/** A report of work done (a dated entry, commits, CI runs) rather than something that stays true. */
export const reportsWorkDone = (text: string) =>
  ((COMMIT.test(text) || RUN_ID.test(text)) && DONE_WORD.test(text)) || DATED_ENTRY.test(text);

export const isMemoryGreeting = (text: string) =>
  /^(hola|hello|hi|hey|gracias|thanks|buen[oa]s?(?: d[ií]as| tardes| noches)?)[!.\s]*$/i.test(text.trim());

/** Overlap preserves topic boundaries; the source is capped at 4000 characters before indexing. */
export function memoryFragments(text: string): string[] {
  const parts: string[] = [];
  for (let start = 0; start < text.length; start += 640) {
    parts.push(text.slice(start, start + 800));
    if (start + 800 >= text.length) break;
  }
  return parts;
}

// Read on memoryPlain text, where "don't" is "don t".
const NEGATION =
  /\b(no|not|never|nunca|jamas|tampoco|nada|ningun\w*|sin|without|ni|\w+n t|dont|doesnt|isnt|stop|avoid|evit\w*|deja de|instead|rather|en vez|en lugar)\b/;
const IDENTIFIER = /[\p{L}\p{N}_~-]*(?:\d|[./@:])[\p{L}\p{N}_~./@:-]*[\p{L}\p{N}]/gu;
const LABEL = /^\s*(why|how to apply)\s*:/i;
const stems = (s: string) =>
  new Set(
    memoryPlain(s)
      .split(" ")
      .filter((w) => w.length >= 4)
      .map((w) => w.slice(0, 5)),
  );

// Clause breaks a swap crosses ("PDF for internal reports and CSV for clients"), on the raw text.
const CLAUSE = /[,;:.!?()\n]+|\s(?:y|e|and|but|pero|while|mientras|whereas)\s/iu;
// Three-letter function words; any other short word may be what the owner paired (PDF, CSV, ops).
const FILLER = new Set(
  "por con los las les del que sin una uno mas muy hay ese esa eso son fue era sus mis tus the and for you are not but was can its our has had any all too who why how via per out off yes now".split(
    " ",
  ),
);
const clauseTerms = (s: string) =>
  s
    .split(CLAUSE)
    .map(
      (c) =>
        new Set(
          memoryPlain(c)
            .split(" ")
            .filter((w) => w.length >= 4 || (w.length === 3 && !FILLER.has(w)))
            .map((w) => w.slice(0, 5)),
        ),
    )
    .filter((c) => c.size);

/**
 * Whether `line` re-pairs what the quote said apart: two of its clauses each join terms from the same two quote
 * clauses ("CSV for internal reports, PDF for clients" against the reverse). One clause joining them is a summary.
 */
function swapsPairs(line: string, quote: string): boolean {
  const q = clauseTerms(quote);
  const home = (w: string) => {
    const at = q.flatMap((c, i) => (c.has(w) ? [i] : []));
    return at.length === 1 ? at[0] : undefined;
  };
  const joined = new Set<string>();
  for (const clause of clauseTerms(line)) {
    const homes = [...new Set([...clause].map(home))].filter((i) => i !== undefined).sort((a, b) => a - b);
    const pairs = homes.flatMap((a, i) => homes.slice(i + 1).map((b) => `${a}:${b}`));
    if (pairs.some((p) => joined.has(p))) return true;
    for (const p of pairs) joined.add(p);
  }
  return false;
}

/**
 * An automatic note says the owner's fact in the agent's words, but only what the quote supports: every number,
 * name and identifier comes from the quote, negations survive, paired terms stay paired, and the rule shares its
 * distinctive words.
 */
export function factSupported(fact: string, quote: string): boolean {
  const q = memoryPlain(quote);
  const lines = fact.split("\n").filter((l) => l.trim());
  const rule = lines[0] ?? "";
  if (!rule.trim() || LABEL.test(rule)) return false;
  const nums = new Set(q.match(/\d+/g) ?? []);
  if ((memoryPlain(fact).match(/\d+/g) ?? []).some((n) => !nums.has(n))) return false;
  const ids = lines.flatMap((l) => l.replace(LABEL, "").match(IDENTIFIER) ?? []);
  if (ids.some((id) => !q.includes(memoryPlain(id)))) return false;
  // Proper names in the rule (capitalized past its first word) must be the owner's, not the model's.
  const names = rule
    .split(/\s+/)
    .slice(1)
    .filter((w) => /^\p{Lu}/u.test(w));
  if (names.some((n) => memoryPlain(n) && !q.includes(memoryPlain(n)))) return false;
  if (NEGATION.test(memoryPlain(rule)) !== NEGATION.test(q)) return false;
  if (lines.some((l) => swapsPairs(l.replace(LABEL, ""), quote))) return false;
  const have = stems(quote);
  // The rule and each Why / How to apply line say mostly the quote's own words: no invented reasons or rules.
  return lines.every((line, i) => {
    const want = stems(line.replace(LABEL, ""));
    const shared = [...want].filter((w) => have.has(w)).length;
    return i === 0 ? shared >= Math.min(2, want.size) && shared * 2 >= want.size : shared * 2 >= want.size;
  });
}

const DAY = 86_400_000;
const RELATIVE: Array<[RegExp, (day: (offset: number) => string) => string]> = [
  [/\bpasado mañana\b/gi, (d) => `el ${d(2)}`],
  [/\b(?:esta mañana|esta tarde|esta noche|hoy)\b/gi, (d) => `el ${d(0)}`],
  [/\banoche\b/gi, (d) => `la noche del ${d(-1)}`],
  [/\bayer\b/gi, (d) => `el ${d(-1)}`],
  [/(?<!\b(?:la|esta|una|cada|de)\s)\bmañana\b/gi, (d) => `el ${d(1)}`],
  ...english(/(?:this morning|this afternoon|this evening|tonight|today)/, 0),
  ...english(/yesterday/, -1),
  ...english(/tomorrow/, 1),
];

/** After a preposition ("moved to tomorrow") the date stands alone; elsewhere it reads "on <date>". */
function english(word: RegExp, offset: number): Array<[RegExp, (day: (offset: number) => string) => string]> {
  return [
    [
      new RegExp(`(?<=\\b(?:to|for|until|by|from|since|before|after|on|of)\\s)${word.source}\\b`, "gi"),
      (d) => d(offset),
    ],
    [new RegExp(`\\b${word.source}\\b`, "gi"), (d) => `on ${d(offset)}`],
  ];
}

/** Relative day words ("today", "ayer") read as the dates they meant on `day` (YYYY-MM-DD, the note's own day). */
export function absoluteDates(text: string, day: string): string {
  const base = Date.parse(`${day}T12:00:00Z`);
  if (Number.isNaN(base)) return text;
  const at = (offset: number) => new Date(base + offset * DAY).toISOString().slice(0, 10);
  // Quoted spans (commands, addresses, the owner's words) are data, never rewritten.
  const parts = text.split(/(`[^`\n]*`|"[^"\n]*")/);
  return parts.map((part, i) => (i % 2 ? part : prose(part, at))).join("");
}

function prose(text: string, at: (offset: number) => string): string {
  let out = text;
  for (const [re, to] of RELATIVE)
    out = out.replace(re, (_m, offset: number, all: string) => {
      const said = to(at);
      return offset === 0 || /[.!?]\s+$/.test(all.slice(0, offset)) ? said[0]?.toUpperCase() + said.slice(1) : said;
    });
  return out;
}

const POLICY =
  /\b(siempre|nunca|jamas|always|never|from now on|going forward|by default|por defecto|every time|whenever|cada vez que|a partir de ahora|de ahora en (mas|adelante))\b/;
const DURABLE =
  /\b(prefiero|prefer|prefers|preferred|me gustan?|no me gustan?|i (like|love|hate|dislike)|odio|soy|me llamo|vivo en|trabajo (en|como|con)|i am|i m|my name|i live|i work|uso|usamos|usa|usan|use|uses|decidimos|we decided|the rule is|la regla es|(mi|mis|my|our|nuestr[oa]s?) (\w+ ){1,4}(es|son|is|are))\b/;
const REQUEST =
  /^((che|bueno|dale|ok|okay|genial|perfecto|y|e|pero|entonces|and|but|so|well|hey|great) )*(usa|use|utiliza|podes|podrias|puedes|pueden|podrian|can|could|would|will|please|porfa|por favor|tenemos que|hay que|falta|faltaria|vamos a|lets|let s|we need to|need you to|necesito que|quiero que|fijate|solucion\w*|arregl\w*|termin\w*|complet\w*|hace|hacelo|revis\w*|renombr\w*|import\w*|fix|finish|do|check|run|make|try|go)\b/;
const TRANSIENT =
  /\b(hoy|ahora|ahi|recien|ayer|manana|esta vez|today|now|tonight|yesterday|tomorrow|this time|afk|creo que|me parece|no se|nose|i think|maybe|quizas|capaz)\b/;

// The imperative "usá" is not the standing assertion "usa" after accent folding.
const standingPlain = (text: string) => memoryPlain(text.normalize("NFC").replace(/(?<!\p{L})usá(?!\p{L})/giu, ""));

/** Without a durable cue, no literal quote can pass durableMemory; avoid sending transient work to the helper. */
export const hasDurableCue = (text: string) => POLICY.test(memoryPlain(text)) || DURABLE.test(standingPlain(text));

/** Automatic capture keeps only standing facts: requests, questions and status updates expire with their chat. */
export function durableMemory(text: string): boolean {
  if (/[?¿]/.test(text)) return false;
  const plain = memoryPlain(text);
  if (POLICY.test(plain)) return true;
  return DURABLE.test(standingPlain(text)) && !REQUEST.test(plain) && !TRANSIENT.test(plain);
}
