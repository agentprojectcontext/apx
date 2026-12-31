// What the owner's words mean where only they decide, read with no model: a plain yes to a card, or a task to stop or let
// go on. In doubt it is neither, and a card asks them. See DECISIONS.md#d-322.

const any = (...words: string[]) => `(?:${words.join("|")})`;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const bare = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "");

/** Verbs whose order only the accent tells from "it does": "creá" asks, "crea" may tell. An accented one ends in ~. */
const ACCENTED = /(?<![\p{L}\p{N}])(\p{L}+)[áéí](?![\p{L}\p{N}])/gu;
const plain = (text: string) =>
  bare(
    text
      .normalize("NFC")
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(ACCENTED, (word) => `${word}~`),
  );

// --- A plain yes -----------------------------------------------------------------------------------------------------

const YES = any(
  "si|sii+|sip|dale|ok|okay|okey|oka|listo|bueno|claro|claro que si|de una|de acuerdo|adelante|perfecto|me parece bien",
  "arranca(?:la|lo)?|empeza(?:la|lo)?|acepto|acepta(?:la|lo)|aprobado|aproba(?:la|lo)|confirmo|crea(?:la|lo)|abri(?:la|lo)",
  "yes|yeah|yep|yup|sure|sure thing|of course|go ahead|go for it|sounds good|perfect|approved|confirmed|proceed",
  "(?:start|accept|approve|create|open) (?:it|that|this)",
);
/** What may go around a yes and changes nothing in it. */
const TAIL = any(
  "por favor|porfa|please|gracias|thanks|thank you|ya|ya mismo|ahora|ahora mismo|now|right away|nomas|entonces|then|genial|great",
  "hacelo|hazlo|do it|(?:start|accept|approve|create|open|acepta|aproba|arranca|crea|abri)",
  "(?:(?:that|this|the|esa|esta|la) )?(?:proposal|task|session|propuesta|tarea|sesion)",
);

/**
 * Whether the whole message is a yes: a yes word and at most a few that change nothing ("sí, arrancala", "yes, please").
 * A question, a condition or anything else said with it is not. `names` may be named as who does it ("yes, with Vera").
 */
export function saysYes(text: string, names: string[] = []): boolean {
  if (/[?¿]/.test(text)) return false;
  const who = names.map((n) => bare(n.toLowerCase()).trim()).filter(Boolean);
  const said = bare(text.toLowerCase())
    .replace(/\p{Emoji_Modifier}|\u200d|\ufe0f|[👍👌✅🙌🙏🚀💪🎉]/gu, " ")
    .replace(/[\s,.;:!¡]+/g, " ")
    .trim();
  const doer = who.length
    ? `|(?:con|with|que lo haga|assign it to|asignasela a|asignaselo a) ${any(...who.map(escaped))}(?: (?:a cargo|de responsable|responsable|responsible|in charge))?`
    : "";
  const parts = `(?:${YES}|${TAIL}${doer})`;
  return new RegExp(`^(?=(?:${TAIL} )*${YES}(?: |$))${parts}(?: ${parts}){0,5}$`, "u").test(said);
}

// --- Reading an order ------------------------------------------------------------------------------------------------

/** Where an order starts: the clause, or after a word that leads into one ("and", "podés", "can you"). */
const LEAD = `(?:^|(?<![\\w'])${any(
  "y|e|o|entonces|despues|luego|ahora|dale|ok|okay|bueno|si|mejor|tambien|podes|podrias|puedes|queres|quiero|necesito|hay que",
  "and|then|also|just|now|yes|can you|could you|will you|would you|let's|you can|(?:want|need) you to|(?:want|need) to",
)} )(?:me |nos )?`;
const NOT =
  /(?<!\w)(?:no|ni|nunca|jamas|tampoco|sin|nada de|evita\w*|en vez de|en lugar de|not|never|without|avoid|instead of|rather than|cannot|dont|\w+n't)(?!\w)/;

/** The words are there with no negation before them in the same clause. */
function unnegated(clause: string, words: RegExp): boolean {
  const found = words.exec(clause);
  // The match may itself start with the word before it, so a negation just inside its lead counts too.
  return Boolean(found && !NOT.test(clause.slice(0, found.index + found[0].length)));
}

/** Fillers that would cut a negation from what it denies: "don't, please, open a session". */
const FILLER = /\s*,?\s*(?<!\w)(?:por favor|porfa|please|por ahora|for now|en serio)(?!\w)\s*,?\s*/g;
const CUT = /[.,;:!?)\n]+(?:\s+|$)|[¿¡(«»"“”\n]|\s(?:pero|sino|but)\s/;

const clausesOf = (message: string): string[] =>
  plain(message)
    .replace(FILLER, " ")
    .split(CUT)
    .map((c) => c.trim().replace(/\s+/g, " "))
    .filter(Boolean);

// --- Stopping a task and letting it go on ----------------------------------------------------------------------------

export type HoldAsk = "go_on" | "stop";

const IT = "(?: (?:it|this|that|them|the|with|working))?";
const GO_ON = [
  "(?<!\\w)(?:segui|continua|reanuda|retoma|reactiva|destraba|despausa)~",
  "(?<!\\w)(?:segui|reanuda|retoma|continua|reactiva|destraba|despausa)(?:lo|la|los|las)(?!\\w)",
  "^(?:segui|continua|reanuda|retoma|reactiva|destraba|despausa)(?!\\w)",
  "^sigue (?:con|adelante|nomas)(?!\\w)",
  "(?<!\\w)que (?:siga|sigan|continue|continuen|se reanude)(?!\\w)",
  "(?<!\\w)(?:hace|deja)(?:la|lo|las|los|~) (?:que )?(?:seguir|siga|sigan)(?!\\w)",
  `${LEAD}(?:seguir|continuar|reanudar|retomar|sigas|continues|reanudes|retomes)(?:la|lo|las|los)?(?!\\w)`,
  `${LEAD}(?:resume|continue|unpause|restart|go on|carry on|keep going|pick up)${IT}(?!\\w)`,
  `${LEAD}let (?:\\S+ ){1,6}?(?:go on|continue|resume|carry on)(?!\\w)`,
].map((p) => new RegExp(p, "u"));
const STOP = [
  "(?<!\\w)(?:para|frena|pausa|detene|deja)~",
  "(?<!\\w)(?:para|frena|pausa|detene|suspende)(?:lo|la|los|las)(?!\\w)",
  "^(?:frena|pausa|detene|deten|suspende|para (?:la|el|las|los|esa|ese|esta|este|todo))(?!\\w)",
  `${LEAD}(?:parar|frenar|pausar|detener|suspender|pares|frenes|pauses|detengas)(?:la|lo|las|los)?(?!\\w)`,
  `${LEAD}(?:stop|pause|halt|suspend|hold)(?!\\w)`,
].map((p) => new RegExp(p, "u"));

const NOT_ON =
  /(?<!\w)no (?:l[ao]s? )?(?:sigas|sigan|continues|reanudes|retomes)(?!\w)|(?<!\w)(?:not|never|don't|dont) (?:let it |let them )?(?:resume|continue|go on|carry on|restart)(?!\w)/;

/** An order of this kind is short: past this it is something else, maybe text they pasted. */
const HOLD_CHARS = 280;
/** Words of someone else: quoted ones. */
const QUOTED = /"[^"]*"|“[^”]*”|«[^»]*»|`[^`]*`|(?<!\p{L})'[^']*'(?!\p{L})/gu;

/**
 * What the owner's messages say of a task's hold: let it go on, stop it, or neither. The last one that says either way
 * decides. Only a short line of their own is read: several lines, what is quoted and what follows a colon may be
 * someone else's text they passed on.
 */
export function holdAsked(words: string[]): HoldAsk | undefined {
  for (const message of words.toReversed()) {
    const text = message.trim();
    if (text.length > HOLD_CHARS || text.includes("\n") || text.startsWith(">")) continue;
    const said = clausesOf(text.replace(QUOTED, " , ").replace(/:.*$/, ""));
    const has = (all: RegExp[]) => said.some((c) => all.some((p) => unnegated(c, p)));
    const denied = said.some((c) => GO_ON.some((p) => p.test(c) && !unnegated(c, p)));
    // Told both ways in one message, it does not say which task goes on: asked on a card.
    if (has(STOP) || denied || said.some((c) => NOT_ON.test(c))) return "stop";
    if (has(GO_ON)) return "go_on";
  }
  return undefined;
}
