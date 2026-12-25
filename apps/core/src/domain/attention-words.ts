// The words that tell what a service's tool and its inputs are about, in English and Spanish
// (DECISIONS.md#d-336). A word too many asks the owner once more; one too few could show someone's data.

/** "customerPhone", "customer_phone" and "customer-phone" as their words. */
export const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
const has = (words: ReadonlySet<string>, w: string) => words.has(w) || words.has(w.replace(/s$/, ""));

export const PHONE = new Set([
  "phone",
  "telephone",
  "tel",
  "mobile",
  "cell",
  "cellphone",
  "whatsapp",
  "msisdn",
  "telefono",
  "telefone",
  "celular",
  "movil",
]);
export const MAIL = new Set(["email", "mail", "correo", "mailbox"]);
/** An input with one of these words says whose data it is. */
export const PERSONAL = new Set([
  ...PHONE,
  ...MAIL,
  ...[
    "customer",
    "cust",
    "client",
    "user",
    "username",
    "contact",
    "person",
    "patient",
    "member",
    "buyer",
    "guest",
    "owner",
  ],
  ...["account", "subscriber", "recipient", "document", "passport", "dni", "cuit", "cuil", "cpf", "cnpj", "rut", "nif"],
  ...[
    "ssn",
    "login",
    "employee",
    "who",
    "whom",
    "empleado",
    "quien",
    "cliente",
    "usuario",
    "contacto",
    "persona",
    "paciente",
    "socio",
    "miembro",
    "cuenta",
    "documento",
  ],
]);
/** Somebody beside whoever an answer is about, as a part of it or in one of its fields. */
export const SOMEBODY_ELSE = new Set([
  ...["recipient", "receiver", "guest", "passenger", "attendee", "participant", "friend", "referral", "companion"],
  ...["payer", "holder", "spouse", "child", "children", "relative", "dependent", "beneficiary", "beneficiaries"],
  ...["resident", "emergency", "courier", "driver", "staff", "family"],
  ...["destinatario", "pasajero", "invitado", "titular", "asistente", "acompanante", "conyuge", "esposo", "esposa"],
  ...[
    "hijo",
    "hija",
    "familiar",
    "familia",
    "madre",
    "padre",
    "tutor",
    "mother",
    "father",
    "kin",
    "beneficiario",
    "residente",
    "emergencia",
    "repartidor",
    "recibe",
  ],
  ...["huesped", "amigo", "referido", "pagador", "vecino"],
]);
/** What a part of an answer about somebody has, whatever the part is called. */
export const SOMEONES_PLACE = new Set([
  ...[...PERSONAL, ...SOMEBODY_ELSE],
  ...["address", "street", "birth", "birthday", "firstname", "lastname", "surname"],
  ...["direccion", "domicilio", "calle", "nacimiento", "apellido"],
]);
/** Called so, a name is not a person's. */
export const THINGS = new Set([
  ...["item", "product", "line", "article", "service", "variant", "option", "category", "categories", "tag", "plan"],
  ...["producto", "articulo", "linea", "renglon", "renglones", "servicio", "variante", "opcion", "opciones"],
  ...["categoria", "etiqueta", "plato", "dish", "dishes"],
]);
/** What a row of things has, and one of people does not: "items" may be of anything, and a debt has an amount too. */
export const OF_THINGS = new Set(["sku", "qty", "quantity", "stock", "cantidad"]);
export const NAMED = new Set([
  ...["name", "fullname", "firstname", "lastname", "surname", "nick", "nickname", "alias"],
  ...["nombre", "apellido", "apodo", "nome", "nom"],
]);
/** A language of its own to ask in. */
const LANGUAGES = new Set([
  ...["sql", "graphql", "gql", "jql", "soql", "odata", "cypher", "dialect", "xpath", "regex", "regexp", "glob"],
  ...["shell", "bash", "zsh", "powershell", "python", "javascript", "typescript", "interpreter", "eval"],
]);
/** It says what to run or where to look, in the owner's things or anywhere: nobody outside ever writes one. */
export const RAW = new Set([
  ...LANGUAGES,
  ...["where", "expression", "script", "command", "cmd", "statement", "database"],
  ...["path", "url", "uri", "endpoint", "file", "folder", "ruta", "archivo", "carpeta"],
  ...["dir", "directory", "filepath", "link", "href", "cmdline", "args", "argv", "exec", "comando", "directorio"],
  "enlace",
]);
const SAYS_RAW = new Set(["command", "script", "url", "uri", "comando"]);
const inALanguage = (text: string): boolean =>
  wordsOf(text).some((w) => has(LANGUAGES, w) || w.includes("sql")) || /big ?query/i.test(text);
/** What is said of an input makes it one of those, whatever it is called. */
export const saysRaw = (description: string): boolean =>
  inALanguage(description) || wordsOf(description).some((w) => has(SAYS_RAW, w));

const RUNS = new Set(["query", "execute", "exec", "run", "database", "db", "ejecutar"]);
const RUNS_ON = new Set(["execute", "database"]);
/** Whether a tool runs what it is given: `all` when it says in which language, `asked` when it may. */
export function runsWhat(names: string[], description: string): "all" | "asked" | undefined {
  if ([...names, description].some(inALanguage)) return "all";
  const may =
    names.some((n) => wordsOf(n).some((w) => has(RUNS, w))) || wordsOf(description).some((w) => has(RUNS_ON, w));
  return may ? "asked" : undefined;
}
/** A question written in a language of the service's own: with it, whose data is asked for is not ours to hold. */
export const CODE = new Set([...RAW, "filter", "filtro", "table", "column", "tabla", "columna"]);
/** Words to look for: fine in a catalog, and a way to ask about someone else where people's things are. */
export const SEARCH = new Set([
  ...["query", "search", "q", "keyword", "term", "question", "prompt"],
  ...["consulta", "busqueda", "buscar", "palabra", "pregunta"],
]);
/** It picks out one thing among many. */
export const PICKS = new Set([
  ...[
    "id",
    "identifier",
    "handle",
    "uid",
    "uuid",
    "guid",
    "code",
    "number",
    "num",
    "no",
    "nr",
    "key",
    "ref",
    "reference",
    "token",
    "name",
  ],
  ...["address", "cod", "codigo", "numero", "nro", "clave", "referencia", "nombre", "direccion"],
]);
/** It moves money: it always asks, whatever its service says of it. */
export const MONEY = new Set([
  ...["pay", "payment", "charge", "refund", "invoice", "bill", "purchase", "buy", "checkout", "transfer", "payout"],
  ...["withdraw", "pagar", "pago", "cobrar", "cobro", "reembolsar", "reembolso", "facturar", "factura", "comprar"],
  ...["transferir", "deposit", "wire", "donate", "debit", "credit", "topup", "recharge"],
  ...["depositar", "donar", "debitar", "acreditar", "recargar"],
]);
/** It writes to someone else in the owner's name: it always asks too. */
export const WRITES_TO = new Set([
  ...["send", "email", "mail", "sms", "message", "notify", "publish", "post", "invite", "call", "reply", "share"],
  ...["enviar", "mandar", "mensaje", "correo", "avisar", "notificar", "publicar", "invitar", "llamar", "compartir"],
  ...["dm", "broadcast", "push", "remind", "reminder", "tweet", "whatsapp", "telegram"],
  ...["responder", "contestar", "escribir", "recordar", "recordatorio"],
]);
/** What a tool says it does first, and after each "and": "Cancels the visit and refunds it". */
export const doesFirst = (description: string): string[] =>
  description.split(/[.;\n]|\band\b|\by\b/i).flatMap((part) => wordsOf(part)[0] ?? []);
/** It takes something away: the owner is told so, and decides. */
export const TAKES_AWAY = new Set([
  ...["delete", "remove", "destroy", "erase", "purge", "cancel", "void", "drop", "close", "terminate", "revoke"],
  ...["borrar", "eliminar", "cancelar", "anular", "cerrar", "quitar"],
]);

/** A tool that starts with one of these does it, also when its service says it only reads. */
const DOES = new Set([
  ...["pay", "charge", "refund", "purchase", "buy", "transfer", "send", "notify", "publish", "invite", "delete"],
  ...["remove", "destroy", "erase", "purge", "cancel", "void", "drop", "terminate", "revoke", "pagar", "cobrar"],
  ...["withdraw", "reset", "archive", "clear", "wipe", "disable", "deactivate", "suspend", "block", "retirar"],
  ...["archivar", "desactivar", "restablecer", "vaciar", "suspender", "bloquear"],
  ...["reembolsar", "comprar", "transferir", "enviar", "mandar", "publicar", "invitar", "borrar", "eliminar"],
  ...["cancelar", "anular", "quitar"],
]);

/** What a reading tool about these shows is somebody's, unless its name says it is what is free for anyone. */
export const SOMEONES = new Set([
  ...PERSONAL,
  ...["order", "booking", "appointment", "reservation", "ticket", "invoice", "payment", "debt", "balance", "shipment"],
  ...["delivery", "history", "subscription", "message", "conversation", "purchase", "profile", "lead", "record"],
  ...[
    "holder",
    "insured",
    "case",
    "claim",
    "file",
    "titular",
    "asegurado",
    "expediente",
    "caso",
    "reclamo",
    "siniestro",
  ],
  ...["pedido", "turno", "reserva", "factura", "pago", "deuda", "saldo", "envio", "historial", "compra", "perfil"],
]);
export const FOR_ANYONE = new Set([
  ...["available", "availability", "free", "slot", "hours", "hour", "option", "method", "policy", "type", "price"],
  ...["disponible", "disponibilidad", "libre", "horario", "opcion", "metodo", "politica", "tipo", "precio"],
]);

/** What a business shows to anybody. It only decides where the owner starts from. */
export const CATALOG = new Set([
  ...["product", "catalog", "catalogue", "store", "shop", "branch", "location", "faq", "news", "weather", "menu"],
  ...["producto", "catalogo", "tienda", "local", "sucursal", "carta", "novedad", "clima", "promocion", "promotion"],
]);

const KNOWN = [PERSONAL, PICKS, SOMEONES, MONEY, WRITES_TO, TAKES_AWAY, CODE, SEARCH];
/** The word itself, or stuck to another one known here: "userid", "sendmessage". */
const knows = (w: string, words: ReadonlySet<string>): boolean => {
  if (has(words, w)) return true;
  // Nobody sticks two words together that long, and every split of it would be tried.
  if (w.length > 40) return false;
  for (let i = 2; i <= w.length - 2; i++) {
    const [a, b] = [w.slice(0, i), w.slice(i)];
    if (has(words, a) && KNOWN.some((k) => has(k, b))) return true;
    if (has(words, b) && KNOWN.some((k) => has(k, a))) return true;
  }
  return false;
};
export const hasAny = (name: string, words: ReadonlySet<string>): boolean => wordsOf(name).some((w) => knows(w, words));

/** A name that starts so says what it shows: "get_refund_policy". */
const LOOKS = new Set([
  ...["get", "list", "search", "find", "read", "show", "view", "check", "lookup", "fetch", "describe", "count"],
  ...["ver", "buscar", "listar", "consultar", "obtener", "leer", "mostrar"],
]);
const JOINS = new Set(["and", "or", "then", "y", "e", "o", "u", "luego"]);
/** Whether a tool is named for doing something that asks: each thing it says it does counts, "ver y cancelar" too. */
export const namedForDoing = (name: string): boolean => {
  const said: string[][] = [[]];
  for (const w of wordsOf(name.replace(/[&+,;/]/g, " and "))) {
    if (JOINS.has(w)) said.push([]);
    else said.at(-1)?.push(w);
  }
  return said.some((words) => !has(LOOKS, words[0] ?? "") && words.some((w) => knows(w, DOES)));
};

/** Moments: they narrow what is shown and name nobody. */
export const MOMENTS = new Set([
  ...["day", "date", "week", "month", "year", "time", "hour", "dia", "fecha", "semana", "mes", "hora"],
]);

/** Numbers that measure: how many, how much, which page. Any other number may pick out one thing of somebody's. */
export const AMOUNTS = new Set([
  ...["page", "limit", "offset", "skip", "top", "size", "count", "quantity", "qty", "amount", "total", "min", "max"],
  ...["minimum", "maximum", "price", "budget", "latitude", "longitude", "lat", "lng", "lon", "radius", "distance"],
  ...["minute", "night", "week", "duration", "pax", "adult", "children", "weight", "height", "width", "length"],
  ...["pagina", "limite", "cantidad", "precio", "monto", "presupuesto", "minuto", "noche", "duracion", "distancia"],
  ...["radio", "adulto", "peso", "alto", "ancho", "largo", "minimo", "maximo"],
]);

const LINKS = new Set(["of", "the", "a", "de", "del", "la", "el", "un", "una"]);
/** "Customer ID", "the customer's email", "número de cliente": a description that says the input is a person. */
export function describesSomeone(description: string): boolean {
  const words = wordsOf(description.replace(/['’]s\b/g, "")).filter((w) => !LINKS.has(w));
  const says = (w: string) => has(PICKS, w) || has(MAIL, w) || has(PHONE, w);
  return words.some((w, i) => {
    const next = words[i + 1];
    return !!next && ((has(PERSONAL, w) && says(next)) || (says(w) && has(PERSONAL, next)));
  });
}
