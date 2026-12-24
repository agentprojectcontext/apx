// Synced from apps/web/src/tasks/taskIcon.ts by scripts/sync-design-assets.mjs.
import type { TaskIcon } from "../../../../packages/protocol/src/index.ts";

/** How words about each thing begin, in English and Spanish, without accents; `$` ends the short ones. */
const ABOUT: [TaskIcon, RegExp][] = [
  ["mail", /^(mails?$|e?mail|gmail|correo|newsletter|inbox)/],
  ["phone", /^(call(s|ing)?$|llam(ar|ada|ado)|phone|telefon|whatsapp|sms$)/],
  [
    "money",
    /^(price|pricing|precio|invoice|factura|pay(s|ing|ments?)?$|pag(o|os|ar|ue)$|cobr|budget|presupuest|expense|gasto|tax(es)?$|impuesto|costs?$|costos?$|money$|plata$)/,
  ],
  ["travel", /^(travel|trips?$|viaj|flights?$|vuelo|hotel|pasaje|itinera|airport|aeropuerto)/],
  [
    "calendar",
    /^(meeting|reunion|agenda|calendar|appointment|turnos?$|citas?$|events?$|evento|schedul|horario|remind|recorda)/,
  ],
  [
    "chart",
    /^(metric|statistic|estadistic|analytic|analis|analy[sz]|sales$|ventas?$|dashboard|tablero|survey|encuesta|kpis?$|data$|datos$)/,
  ],
  [
    "code",
    /^(code$|codigo|bugs?$|errors?$|errores$|deploy|apis?$|script|repos?$|repositor|refactor|server|servidor|release$|migrat|migrac|webhook)/,
  ],
  ["image", /^(photo|foto|imag|logos?$|design|disen|poster|afiche|flyer|banner|videos?$|illustrat|ilustra|dibuj)/],
  ["cart", /^(buy$|purchas|compras?$|comprar|shop|store$|tiendas?$|supermercad|grocer|orders$|pedidos?$|stock$)/],
  ["box", /^(gifts?$|regal|parcel|paquete|shipping|shipment|envios?$|deliver|entregas?$)/],
  ["home", /^(house$|casas?$|hogar|rent$|alquil|mudanza|kitchen|cocina|garden|jardin|plumb|plomer)/],
  [
    "document",
    /^(document|report|informe|contract|contrato|proposal|propuesta|text(o|os|s)?$|articul|article|writ(e|ing)$|escrib|redact|drafts?$|borrador|summar|resum|notas?$|notes?$|catalog|pdfs?$|manual|guias?$|guides?$|present(ation|acion)|slides?$)/,
  ],
  [
    "people",
    /^(team|equipos?$|clients?$|cliente|customer|candidat|hiring|interview|entrevista|contact|supplier|proveedor|people$|persona|onboard)/,
  ],
  [
    "globe",
    /^(web$|website|sitios?$|sites?$|pages?$|paginas?$|landing|domain|dominio|seo$|blog|internet|instagram|social|translat|traduc)/,
  ],
];
/** What is done rather than what it is about: only when nothing says that. */
const LOOKS =
  /^(search|busca|find$|research|investig|compar|averigu|review|revis|check$|look$|mira|watch|monitor|track)/;
/** An entry of the owner's with none of those words. */
const OF_KIND: Partial<Record<string, TaskIcon>> = { errand: "travel", commitment: "people" };

const wordsOf = (text: string | undefined): string[] =>
  (text ?? "")
    .slice(0, 240)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .match(/[a-z]+/g) ?? [];

const about = (words: string[]): TaskIcon | undefined => {
  for (const word of words) {
    const icon = ABOUT.find(([, begins]) => begins.test(word))?.[0];
    if (icon) return icon;
  }
  return undefined;
};

/**
 * What a task is about: the icon its agent gave it, else one read from its own words, the title before the rest. The
 * same words always give the same icon, and nothing is kept.
 */
export function iconOf(task: {
  icon?: string | undefined;
  kind?: string | undefined;
  title: string;
  goal?: string | undefined;
  description?: string | undefined;
}): string {
  if (task.icon) return task.icon;
  const title = wordsOf(task.title);
  const rest = [...wordsOf(task.goal), ...wordsOf(task.description)];
  return (
    about(title) ??
    about(rest) ??
    ([...title, ...rest].some((w) => LOOKS.test(w)) ? "search" : undefined) ??
    OF_KIND[task.kind ?? ""] ??
    "list"
  );
}
