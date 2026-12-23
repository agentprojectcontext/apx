// The words that tell what a service's tool and its inputs are about, in English and Spanish
// (DECISIONS.md#d-331). A word too many asks the owner once more; one too few could show someone's data.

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
  ...["ssn", "cliente", "usuario", "contacto", "persona", "paciente", "socio", "miembro", "cuenta", "documento"],
]);
/** A question written in a language of the service's own: with it, whose data is asked for is not ours to hold. */
export const CODE = new Set([
  ...["sql", "graphql", "gql", "jql", "soql", "odata", "where", "expression", "script", "command", "cmd"],
  ...["filter", "filtro"],
]);
/** Words to look for: fine in a catalog, and a way to ask about someone else where people's things are. */
export const SEARCH = new Set([
  ...["query", "search", "q", "keyword", "term", "question", "prompt"],
  ...["consulta", "busqueda", "buscar", "palabra", "pregunta"],
]);
/** It picks out one thing among many. */
export const PICKS = new Set([
  ...["id", "uid", "uuid", "guid", "code", "number", "num", "no", "nr", "key", "ref", "reference", "token", "name"],
  ...["address", "cod", "codigo", "numero", "nro", "clave", "referencia", "nombre", "direccion"],
]);
/** It moves money, writes to someone or takes something away: it always asks, whatever its service says of it. */
export const ALWAYS_ASKS = new Set([
  ...["pay", "payment", "charge", "refund", "invoice", "bill", "purchase", "buy", "checkout", "transfer", "payout"],
  ...["send", "email", "mail", "sms", "message", "notify", "publish", "post", "invite", "call", "reply", "share"],
  ...["delete", "remove", "destroy", "erase", "purge", "cancel", "void", "drop", "close", "terminate", "revoke"],
  ...["pagar", "pago", "cobrar", "cobro", "reembolsar", "reembolso", "facturar", "factura", "comprar", "transferir"],
  ...["enviar", "mandar", "mensaje", "correo", "avisar", "notificar", "publicar", "invitar", "llamar", "compartir"],
  ...["borrar", "eliminar", "cancelar", "anular", "cerrar", "quitar"],
]);

/** A tool that starts with one of these does it, also when its service says it only reads. */
const DOES = new Set([
  ...["pay", "charge", "refund", "purchase", "buy", "transfer", "send", "notify", "publish", "invite", "delete"],
  ...["remove", "destroy", "erase", "purge", "cancel", "void", "drop", "terminate", "revoke", "pagar", "cobrar"],
  ...["reembolsar", "comprar", "transferir", "enviar", "mandar", "publicar", "invitar", "borrar", "eliminar"],
  ...["cancelar", "anular", "quitar"],
]);

/** What a reading tool about these shows is somebody's, unless its name says it is what is free for anyone. */
export const SOMEONES = new Set([
  ...PERSONAL,
  ...["order", "booking", "appointment", "reservation", "ticket", "invoice", "payment", "debt", "balance", "shipment"],
  ...["delivery", "history", "subscription", "message", "conversation", "purchase", "profile", "lead", "record"],
  ...["pedido", "turno", "reserva", "factura", "pago", "deuda", "saldo", "envio", "historial", "compra", "perfil"],
]);
export const FOR_ANYONE = new Set([
  ...["available", "availability", "free", "slot", "hours", "hour", "option", "method", "policy", "type", "price"],
  ...["disponible", "disponibilidad", "libre", "horario", "opcion", "metodo", "politica", "tipo", "precio"],
]);

const KNOWN = [PERSONAL, PICKS, SOMEONES, ALWAYS_ASKS];
/** The word itself, or stuck to another one known here: "userid", "sendmessage". */
const knows = (w: string, words: ReadonlySet<string>): boolean => {
  if (has(words, w)) return true;
  for (let i = 2; i <= w.length - 2; i++) {
    const [a, b] = [w.slice(0, i), w.slice(i)];
    if (has(words, a) && KNOWN.some((k) => has(k, b))) return true;
    if (has(words, b) && KNOWN.some((k) => has(k, a))) return true;
  }
  return false;
};
export const hasAny = (name: string, words: ReadonlySet<string>): boolean => wordsOf(name).some((w) => knows(w, words));

/** Whether a tool's name starts by doing something that asks. */
export const namedForDoing = (name: string): boolean => knows(wordsOf(name)[0] ?? "", DOES);

const LINKS = new Set(["of", "the", "a", "de", "del", "la", "el", "un", "una"]);
/** "Customer ID", "the number of the client", "número de cliente": a description that says the input is a person. */
export function describesSomeone(description: string): boolean {
  const words = wordsOf(description).filter((w) => !LINKS.has(w));
  return words.some((w, i) => {
    const next = words[i + 1];
    return !!next && ((has(PERSONAL, w) && has(PICKS, next)) || (has(PICKS, w) && has(PERSONAL, next)));
  });
}
