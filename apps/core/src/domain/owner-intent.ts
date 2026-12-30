// What the owner's words mean for the gates on work apart, read with no model: a plain yes, or an ask for work apart.
// In doubt it is neither, and a card asks them. See DECISIONS.md#d-322.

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

// --- An ask for work apart -------------------------------------------------------------------------------------------

/** Where an order starts: the clause, or after a word that leads into one ("and", "podés", "can you"). */
const LEAD = `(?:^|(?<![\\w'])${any(
  "y|e|o|entonces|despues|luego|ahora|dale|ok|okay|bueno|si|mejor|tambien|podes|podrias|puedes|queres|quiero|necesito|hay que",
  "and|then|also|just|now|yes|can you|could you|will you|would you|let's|you can|(?:want|need) you to|(?:want|need) to",
)} )(?:me |nos )?`;
/** An order to make or put something, in its forms no plain telling shares. */
const MAKE = any(
  // With its accent, anywhere; as typed without it, only where an order starts (never after "y": "corre y crea").
  "(?<!\\w)(?:crea|arma|inicia|lanza|genera|agrega|anota|arranca|hace|pone|deja|manda)~",
  "^(?:crea|arma|inicia|incia|inica|lanza|genera|agrega|anota|arranca|hace|pone|abre|haz|pon)",
  "(?<!\\w)(?:abri|abrime|abrila|abrilo|creame|armame|haceme|anotame|agregame|poneme)~?",
  "(?<!\\w)(?:hace|pone|crea|arma|anota|deja|guarda|pasa|move|abri|resolve)(?:lo|la|los|las)",
  "(?<!\\w)(?:quiero|necesito|mejor) que (?:me |nos |lo |la )?(?:abras|crees|armes|hagas|inicies|anotes|agregues|pongas)",
  `${LEAD}(?:crear|abrir|armar|hacer|iniciar|lanzar|anotar|agregar|poner|crearlo|hacerlo|ponerlo|abris|creas|armas)`,
  `${LEAD}(?:make|create|open|start|begin|launch|spin up|set up|add|put|move|track|run|do|use)`,
);
const ONE =
  "(?:una|un|otra|otro|unas|unos|dos|tres|varias|a|an|another|one|two|three|several|separate|new|nueva|nuevas)";
const WORK =
  "(?:tarea|sesion|chat|hilo|task|session|thread)(?:s|es)?(?![\\w-]| ?(?:list|manager|board|view|table|model|runner|bar|page|screen|form|queue|token|cookie|store|id|component|button|endpoint|type|name))";
const HELPERS = "(?:sub-?agente?s?|ayudantes?|helpers?|workers?)(?![\\w.-])";
const MANY = "dos|tres|cuatro|cinco|seis|varios|two|three|four|five|six|both|several|a few|a couple of";
const COUNT = `(?:un|una|unos|a|an|another|one|some|more|mas|${MANY})`;
/** Workers that are a part of a program, not someone to give work to: "two background workers". */
const PROGRAM = "(?:web|service|background|queue|celery|cron|job|build|node|server|thread|process)";

/** Agents as someone to give work to, unnamed: "otro agente", "the QA agent", "el equipo". */
const SOMEONE =
  "(?:(?:al?|el|la|un|otro|the|an|another|a different|our|my) )*(?:\\w+ )?(?:agente|agent)(?:s)?(?![\\w-])";
const TEAM = "(?:al equipo|a tu equipo|a mi equipo|(?:to )?(?:the|my|your) team)(?=$| (?:y|para|and|to|now|please)\\b)";

/** What someone named is asked to do: "que Vera lo revise". */
const DOES = any(
  "haga|hagan|vea|vean|mire|revise|revisen|chequee|resuelva|resuelvan|arregle|encargue|ocupe|escriba|arme|prepare|busque",
  "investigue|analice|termine|siga|pruebe|valide|corrija|responda|conteste|controle|verifique|ayude|trabaje|rehaga",
  "actualice|disene|publique|redacte|audite|confirme|tome|retome|continue|estudie|opine",
);
/** Orders that hand work to someone: "pedile a", "pasáselo a". */
const HAND =
  "(?<!\\w)(?:pedi|deci|pregunta|consulta|pasa|asigna|encarga|deriva|delega|dej?a)(?:le|lo|la|los|las|selo|sela|selos|selas)";
const GIVE = `${LEAD}(?:assign|hand|give|pass|delegate)(?: \\S+){1,3}? (?:(?:off |over )?to )`;

/** What opens a sentence that tells what something does, or when: "el cron corre y crea…". */
const TELLS =
  "(?:el|la|los|las|un|una|cada|ese|esa|este|esta|cuando|si|al|como|porque|que|the|a|an|when|if|each|every|it|this|that)";

/** Asks for work apart that name nobody. */
const APART = [
  // Typed without accents, after something else: "tenemos el proyecto listo e inicia una sesion nueva".
  `^(?!${TELLS} )(?:\\S+ ){1,16}?(?:y|e) (?:inicia|incia|inica|abre|arranca|crea|arma|lanza) (?:(?:otra|otro) (?:sesion|chat|hilo)|(?:una|un) (?:(?:nueva|nuevo) (?:sesion|chat|hilo)|(?:sesion|chat|hilo) (?:nueva|nuevo|aparte)))(?![\\w-])`,
  // Only that, between commas: "una sesión, no una tarea".
  "^(?:una sesion|un chat|un hilo)(?: (?:nueva|nuevo|aparte))?$",
  `${MAKE}(?: \\S+){0,3}? (?:${ONE} )(?:\\S+ )?${WORK}`,
  `${MAKE}(?: (?:it|this|that|lo|la|esto|eso))? (?:como |as |en |in )?(?:tareas|sesiones|tasks|sessions)(?![\\w-])`,
  `${MAKE} (?:como|as) (?:tarea|task)`,
  // Naming it alone: "nueva sesión para esto", "en una sesión aparte".
  `^(?:en |in |como |as )?(?:una |a |an )?(?:otra|nueva|another|new) ${WORK}(?=$| (?:para|for|con|with|por|please)\\b)`,
  `(?:^|(?<!\\w)(?:en|in|como|as) )(?:una |un |a )?(?:${WORK} (?:aparte|separada|separado|por separado)|separate ${WORK})`,
  // Delegating and parallel work.
  "(?<!\\w)(?:delega~|delega(?:lo|la|los|las|selo|sela|le))",
  `${LEAD}(?:delegar(?:lo|la|selo|sela)?|delegate(?! (?:is|was|pattern|method|class|call|calls|to (?:the )?(?:parent|base|super|child))\\b))(?!\\w)`,
  "(?<!\\w)(?:hace|corre|resolve|revisa|arma|trabaja|arregla)(?:lo|la|los|las|~ (?:todo|esto|eso|ambos|ambas)) (?:\\S+ ){0,2}en paralelo",
  `(?:${LEAD})(?:run|do|work on|handle|check|review|tackle|fix|make) (?:it|this|that|these|those|them|both|all|all of them|everything) in parallel`,
  "^(?:en paralelo|in parallel)(?!\\w)",
  `${LEAD}fan (?:(?:it|this|that|these|them) )?out(?!\\w)`,
  // Helpers.
  `(?<!\\w)(?:usa|usen|consulta|lanza|pone|manda|suma)~? (?:a |con )?(?:${COUNT} )?${HELPERS}`,
  `${LEAD}(?:usar|lanzar|sumar) (?:${COUNT} )?${HELPERS}`,
  `${LEAD}(?:use|start|spawn|launch|consult|ask|get|add) (?:${COUNT} )${HELPERS}`,
  // Described, only when it says how many: "start four slow workers".
  `${LEAD}(?:use|start|spawn|launch|consult|ask) (?:${MANY}) (?!${PROGRAM} )[a-z-]+ ${HELPERS}`,
  `${LEAD}(?:do|run|check|consult|review|research) (?:\\S+ ){1,4}with (?:${COUNT} )?${HELPERS}`,
  `${LEAD}(?:use|spawn|launch|start) (?:helpers|sub-?agents)(?![\\w.-])`,
  `(?<!\\w)(?:reparti|dividi)(?:lo|la|los|las) (?:entre|en) (?:\\S+ ){0,2}${HELPERS}`,
  `${LEAD}(?:split|divide|share) (?:it|this|that|them) (?:between|among|across) (?:\\S+ ){0,2}${HELPERS}`,
  // Someone unnamed.
  `${HAND} (?:${TEAM}|${SOMEONE})`,
  `${GIVE}(?:${SOMEONE}|(?:the|my|your) team(?=$| (?:and|now|please)\\b))`,
  `${LEAD}hand (?:it|this|that|them) off(?=$| (?:now|please|to (?:${SOMEONE}|(?:the|my) team))\\b)`,
  "(?<!\\w)(?:pasa|encarga)(?:selo|sela|selos|selas)$",
  `${LEAD}hand (?:it|this|that|them) over$`,
  `${LEAD}(?:ask|have|let|get) ${SOMEONE}`,
  `(?<!para )(?<!\\w)que (?:lo |la |los |las |se )?(?:${DOES} ${SOMEONE}|${SOMEONE} (?:lo |la |los |las |se )?${DOES})(?!\\w)`,
].map((p) => new RegExp(p, "u"));

/** Names that are also a role or an everyday word: they name the agent only as "@name". */
const COMMON = new RegExp(
  `^${any(
    "mobile|web|max|qa|dev|devs|app|apps|api|core|data|docs?|design|designer|diseno|disenador|home|admin|support|soporte",
    "sales|ventas|marketing|backend|frontend|front|back|ops|devops|test|tester|tests|testing|security|seguridad|research",
    "researcher|writer|editor|coder|developer|desarrollador|reviewer|revisor|assistant|asistente|agent|agente|helper|worker",
    "ayudante|content|contenido|legal|finance|finanzas|product|producto|project|proyecto|team|equipo|client|cliente|user",
    "server|desktop|terminal|infra|release|build|email|mail|news|social|seo|crm|it|me|him|her|them|us|they|someone",
  )}$`,
);

/** Asks that name an agent as the one who does it. A name said in passing is not one. */
function addressed(clause: string, name: string): boolean {
  const n = bare(name.toLowerCase()).trim();
  if (n.length < 2) return false;
  const x = `${escaped(n)}(?![\\w-]|\\.\\w)`;
  const said = (p: string) => unnegated(clause, new RegExp(p, "u"));
  if (said(`(?<![\\w.@])@${x}`)) return true;
  if (COMMON.test(n)) return false;
  return [
    `(?<!para )(?<!\\w)que (?:lo |la |los |las |se )?${DOES} ${x}`,
    `(?<!para )(?<!\\w)que ${x} (?:lo |la |los |las |se |me |nos )*${DOES}(?!\\w)`,
    `${HAND}(?: \\S+){0,6}? a ${x}`,
    `(?<!\\w)(?:hace|consulta|habla|trabaja|resolve|revisa)(?:lo|la|los|las) con ${x}`,
    `(?<!\\w)(?:usa|consulta)~? a ${x}`,
    `${LEAD}(?:pedirle|decirle|preguntarle|pasarle|pasarselo|asignarselo|delegarselo|consultarle)(?: \\S+){0,6}? a ${x}`,
    `${LEAD}(?:ask|tell|have|let|get|consult) (?:the )?${x}(?! know)`,
    `${GIVE}(?:the )?${x}`,
    `${LEAD}(?:hand|give|assign) ${x} (?:the|this|that|it|these|a|an)(?!\\w)`,
    `${LEAD}request(?: \\S+){1,4}? from ${x}`,
    `${LEAD}(?:do|check|review|handle|fix) (?:it|this|that|them) with ${x}`,
    `(?<!\\w)${x} (?:should|can) (?:do|handle|take|check|review|fix)(?!\\w)`,
  ].some(said);
}

const NOT =
  /(?<!\w)(?:no|ni|nunca|jamas|tampoco|sin|nada de|evita\w*|en vez de|en lugar de|not|never|without|avoid|instead of|rather than|cannot|dont|\w+n't)(?!\w)/;

/** The words are there with no negation before them in the same clause. */
function unnegated(clause: string, words: RegExp): boolean {
  const found = words.exec(clause);
  // The match may itself start with the word before it, so a negation just inside its lead counts too.
  return Boolean(found && !NOT.test(clause.slice(0, found.index + found[0].length)));
}

/** They keep the work in the chat: "hacelo vos", "do it here". */
const HERE =
  /(?<!\w)(?:(?:hace|resolve|arregla|revisa|termina|segui)(?:lo|la|los|las)|hazlo|(?:do|fix|handle|check|keep|finish) (?:it|this|that|them))(?: \w+)? (?:vos|tu|aca|aqui|en este chat|yourself|here|in this chat)(?!\w)/;

/** Fillers that would cut a negation from what it denies: "don't, please, open a session". */
const FILLER = /\s*,?\s*(?<!\w)(?:por favor|porfa|please|por ahora|for now|en serio)(?!\w)\s*,?\s*/g;
const CUT = /[.,;:!?)\n]+(?:\s+|$)|[¿¡(«»"“”\n]|\s(?:pero|sino|but)\s/;

const clausesOf = (message: string): string[] =>
  plain(message)
    .replace(FILLER, " ")
    .split(CUT)
    .map((c) => c.trim().replace(/\s+/g, " "))
    .filter(Boolean);

/** What one message says of work apart: asks for it, keeps it here, or neither. */
function verdict(message: string, agents: string[]): "apart" | "here" | undefined {
  const clauses = clausesOf(message);
  if (clauses.some((c) => unnegated(c, HERE))) return "here";
  if (clauses.some((c) => APART.some((p) => unnegated(c, p)) || agents.some((a) => addressed(c, a)))) return "apart";
  return clauses.some((c) => APART.some((p) => p.test(c))) ? "here" : undefined;
}

/**
 * The owner's words ask for work apart: they say so, or give it to another of their agents by name. The last message
 * that says either way decides, so a later "do it here" takes an earlier ask back.
 */
export function asksSeparateWork(words: string[], otherAgents: string[]): boolean {
  for (const message of words.toReversed()) {
    const says = verdict(message, otherAgents);
    if (says) return says === "apart";
  }
  return false;
}

// A request to contact existing sessions, not a question about what APX can do.
const SESSION = "(?:chats?|sesion(?:es)?|hilos?|sessions?|threads?)(?![\\w-]| (?:list|manager|token|cookie|id)\\b)";
const RECIPIENT = `(?:(?:el|la|los|las|ese|esa|esos|esas|tus|the|this|that|these|those|your|all) )?(?:(?:otras?|otros?|activas?|activos?|existentes?|other|existing|active|project) )?${SESSION}`;
const CONTINUE = "(?:retoma|reanuda|continua|segui|desarchiva|continue|resume|unarchive)~?(?: (?:con|with))?";
const ASK_SESSION = "(?:(?:consulta(?:r)?|pregunta(?:r)?)(?:le|les)?~? a|ask)";
const CONTACT = any(
  ASK_SESSION,
  "(?:habla|hablar|conversa|conversar)~? con",
  "(?:escribi(?:r)?|avisa(?:r)?)(?:le|les)?~? (?:a|al)",
  "(?:manda|mandar|envia|enviar|deja|dejar)~?(?: (?:un|una|el|la|este|esta)(?: \\S+){1,4}?)? (?:a|al|en)",
  "(?:talk|speak|reach out|write) to|contact|message|send (?:a|the|this)(?: \\S+){1,4}? to",
);
const PURPOSE = "(?:para|sobre|y (?:hacer|preguntar|consultar)|for|to|about|and (?:ask|find out|check|get|have))";
const TOPIC = "(?:si|que|cual(?:es)?|como|cuand[oa]|donde|quien|whether|if|what|when|where|which|who|how|why)";
const namedRecipient = (peer: string) => `(?:${peer})(?=$| (?:${TOPIC}|para|sobre|y|for|to|about|that|and) )`;
const sessionPatterns = (recipient: string) => ({
  order: new RegExp(`^(?:${CONTINUE}|${CONTACT}) ${recipient}`, "u"),
  request: new RegExp(
    `^(?:podes|puedes|podrias|can you|could you|would you) (?:${ASK_SESSION} ${recipient}(?: \\S+){0,6}? ${TOPIC}|(?:${CONTACT}|${CONTINUE}|retomar|continuar|reanudar) ${recipient}(?: \\S+){0,6}? ${PURPOSE})(?= \\S)`,
    "u",
  ),
});
const DEFAULT_SESSION = sessionPatterns(RECIPIENT);
const CLAUDE_SESSION = sessionPatterns(any(RECIPIENT, namedRecipient("claude(?: code)?")));
const SESSION_LEAD =
  /^(?:genial|perfecto|dale|bueno|ok(?:ay)?|great|perfect|yes|cuando puedas|when you can)(?: (?:hacer|do) a2a)?(?: |$)/u;
const SESSION_VETO =
  /(?:^|\b(?:y|and) )(?:(?:pero|but) )?(?:mejor |todavia |por ahora |not yet |please )?(?:(?:no|not|not yet)$|(?:no|never|do not|don't) (?:(?:le|les|lo|la|los|las|yet) )*(?:hagas|hables|escribas|contactes|preguntes|consultes|mandes|envies|avises|retomes|reanudes|continues|do (?:it|that)|talk|speak|contact|message|ask|send|write|resume|continue)\b)/u;
const SESSION_UNCERTAIN =
  /\b(?:(?:solo|solamente|unicamente) si|only if|unless|o (?:(?:todavia |aun )?no se puede|solo|solamente|es algo que no se puede)|or (?:only|can you not|is it possible|is that not possible))\b/u;

export function asksToContinueSession(
  text: string,
  peer?: { claude: true } | { homeName: string | undefined },
): boolean {
  const { order, request } = !peer
    ? DEFAULT_SESSION
    : "claude" in peer
      ? CLAUDE_SESSION
      : sessionPatterns(any(RECIPIENT, namedRecipient(any("home", escaped(plain(peer.homeName ?? "Home"))))));
  if (/^\s*[>?]/u.test(text) || /(?:^|\n)(?: {4}|\t|[ \t]*(?:>|```|~~~))/u.test(text)) return false;
  const said = text.replace(QUOTED, " … ");
  const clauses = clausesOf(said);
  const words = clauses.join(" ");
  if (SESSION_UNCERTAIN.test(words) || clauses.some((c) => SESSION_VETO.test(c))) return false;
  for (let clause of clauses) {
    while (SESSION_LEAD.test(clause)) clause = clause.replace(SESSION_LEAD, "");
    if (clause) return (!said.includes("¿") && unnegated(clause, order)) || unnegated(clause, request);
  }
  return false;
}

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
