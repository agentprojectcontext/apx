// What each hat looks like (DECISIONS.md#d-322): the drawing that goes with its job, or one taken from its id when its
// job says nothing, stepping past the ones its project already uses, so two hats of a project are told apart at a glance.
import { HAT_SHAPES, type HatLook } from "@apx/protocol";

type Row = { id: string; name: string; role: string | null; project_id: string | null; created_at: string };
type Shape = (typeof HAT_SHAPES)[number];

/** How a job is said, by the start of its words in English and Spanish without accents, and the drawings that go with it. */
const JOBS: ReadonlyArray<readonly [words: string, shapes: readonly Shape[]]> = [
  ["revis|review|qa|test|prueb|calidad|quality|audit|verific", ["deerstalker", "goggles"]],
  ["disen|design|ux|ui|visual|arte?|ilustr|illustr|marca|brand", ["beret", "bandana"]],
  ["devops|infra|deploy|sistem|system|servidor|server|obra|constru|build|manten|mainten|operac|operat", ["hardhat"]],
  [
    "codig|code|coder|coding|dev|desarroll|program|software|backend|frontend|ingenier|engineer|web",
    ["visor", "propeller"],
  ],
  [
    "dato|data|numer|number|financ|conta|account|anali|analy|metric|presup|budget|factur|invoic|impuest|tax",
    ["bowler", "watchcap"],
  ],
  ["venta|vende|sale|sell|comerc|negoc|business", ["boater", "tophat"]],
  ["salud|health|medic|nurse|enferm", ["medic", "nurse"]],
  ["soport|support|ayuda|help|atenc|client|customer|service", ["cap", "bucket"]],
  ["marketing|social|redes|campan|campaign|difus", ["snapback", "cowboy"]],
  ["idea|estrat|strateg|innov|creativ|imagin", ["wizard", "propeller"]],
  ["escri|writ|copy|edit|redac|text|conten|public|blog|traduc|translat", ["beanie", "watchcap"]],
  ["investig|research|explor|busc|search|scout", ["safari", "headlamp"]],
  ["ensen|teach|educa|docen|tutor|docum|curso|course|capacit|train", ["mortarboard"]],
  ["cocin|cook|chef|recet|recipe|comida|food|gastro|restaur", ["chef"]],
  ["segur|secur|legal|abogad|law|complian|moder", ["police"]],
  ["viaj|travel|envio|ship|logist|pedido|order|deliver|entrega|stock|compra|purchas", ["captain", "garrison"]],
  ["coordin|lead|lider|manag|gerent|direct|jef|head|chief|orques|orchestr|proyect|project|plan", ["tophat", "captain"]],
  ["campo|farm|agro|jardin|garden|plant", ["conical", "cowboy"]],
  ["foto|photo|video|film|audio|music|juego|game", ["goggles", "visor"]],
];
const JOB_WORDS = JOBS.map(([words, shapes]) => ({ said: new RegExp(`(?:^|[^a-z])(?:${words})`), shapes }));
/** Drawings that say nothing about a job, for one nobody described. */
const PLAIN: readonly Shape[] = [
  "cap",
  "beanie",
  "boater",
  "bucket",
  "rain",
  "cowboy",
  "snapback",
  "watchcap",
  "bandana",
  "ski",
  "conical",
  "bowler",
  "garrison",
  "goggles",
];

function hash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

const plain = (text: string | null): string => (text ?? "").normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

/** The drawings that go with a job, best first; none when its words say nothing. */
export function shapesFor(...texts: ReadonlyArray<string | null>): readonly Shape[] {
  for (const text of texts) {
    const words = plain(text);
    const hits = JOB_WORDS.map((job) => ({ job, at: words.search(job.said) })).filter((h) => h.at >= 0);
    // What is said first is the job; the rest is how or for whom.
    const first = hits.sort((a, b) => a.at - b.at)[0];
    if (first) return first.job.shapes;
  }
  return [];
}

/** The look each of these agents has as a hat. The oldest choose first: one added later leaves the others as they were. */
export function hatLooks(hats: readonly Row[], chosen: Readonly<Record<string, string>> = {}): Map<string, HatLook> {
  const looks = new Map<string, HatLook>();
  const byProject = Map.groupBy(hats, (h) => h.project_id ?? "");
  for (const rows of byProject.values()) {
    const uses = new Map<string, number>();
    const take = (id: string, shape: string) => {
      uses.set(shape, (uses.get(shape) ?? 0) + 1);
      looks.set(id, { shape });
    };
    const age = (a: Row, b: Row) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);
    const inOrder = [...rows].sort((a, b) => age(a, b) || (a.id < b.id ? -1 : 1));
    for (const { id } of inOrder) if (chosen[id]) take(id, chosen[id]);
    for (const { id, role, name } of inOrder) {
      if (looks.has(id)) continue;
      const seed = hash(id) % PLAIN.length;
      const order = [...shapesFor(role, name), ...PLAIN.slice(seed), ...PLAIN.slice(0, seed), ...HAT_SHAPES];
      let best = order[0] as Shape;
      for (const shape of order) if ((uses.get(shape) ?? 0) < (uses.get(best) ?? 0)) best = shape;
      take(id, best);
    }
  }
  return looks;
}
