// Synced from packages/ui/src/hats/art.ts by scripts/sync-design-assets.mjs.
// The hats an agent puts on, as measured from their drawings (images/*.webp), and where each goes on each face. Data and
// sums only, so the panel and the phone (npm run sync:design in apps/mobile) seat them the same.

type HatArt = {
  /** The middle of its opening, as parts of the drawing's width and height, and how wide that opening is. */
  at: readonly [x: number, y: number, opening: number];
  /** Height over width. */
  ratio: number;
  /** Where it ends below, in hundredths of its height, in twenty steps from left to right: what may cover the eyes. */
  low: readonly number[];
};
type Head = {
  /** Where a hat rests on it, in the face's 256 units, and how wide (100 = 1). Move these to seat hats elsewhere. */
  at: readonly [x: number, y: number, width: number];
  /** How wide the head is there and every 5 units below. */
  wide: readonly number[];
};
export type HatEye = { x: number; y: number; w: number };

export const HAT_ART: Record<string, HatArt> = {
  bowler: {
    at: [0.5, 0.84, 0.7],
    ratio: 0.69,
    low: [79, 85, 90, 92, 95, 96, 97, 98, 99, 99, 99, 99, 98, 97, 96, 95, 92, 90, 86, 80],
  },
  hardhat: {
    at: [0.5, 0.84, 0.9],
    ratio: 0.75,
    low: [78, 81, 83, 86, 88, 91, 94, 96, 98, 98, 99, 99, 98, 98, 98, 96, 95, 94, 92, 89],
  },
  beret: {
    at: [0.46, 0.93, 0.76],
    ratio: 0.64,
    low: [60, 79, 88, 91, 94, 95, 96, 97, 98, 98, 99, 98, 98, 97, 96, 95, 93, 89, 86, 81],
  },
  cap: {
    at: [0.42, 0.76, 0.82],
    ratio: 0.73,
    low: [74, 76, 77, 80, 86, 91, 95, 98, 99, 99, 98, 96, 93, 91, 88, 87, 85, 87, 90, 90],
  },
  tophat: {
    at: [0.5, 0.88, 0.68],
    ratio: 0.89,
    low: [82, 87, 91, 93, 95, 96, 98, 98, 99, 99, 99, 99, 98, 98, 97, 95, 94, 91, 88, 83],
  },
  beanie: {
    at: [0.5, 0.92, 0.95],
    ratio: 1.03,
    low: [90, 93, 95, 96, 97, 97, 98, 99, 99, 99, 99, 99, 99, 98, 98, 97, 96, 95, 93, 90],
  },
  deerstalker: {
    at: [0.5, 0.78, 0.74],
    ratio: 0.78,
    low: [78, 78, 77, 78, 80, 81, 82, 85, 91, 95, 97, 99, 99, 99, 99, 98, 97, 95, 94, 91],
  },
  cowboy: {
    at: [0.494, 0.74, 0.612],
    ratio: 0.65,
    low: [68, 72, 75, 78, 81, 85, 87, 91, 93, 95, 97, 98, 99, 99, 99, 98, 96, 94, 89, 82],
  },
  mortarboard: {
    at: [0.52, 0.84, 0.58],
    ratio: 0.66,
    low: [38, 41, 97, 99, 99, 82, 85, 89, 92, 96, 96, 94, 90, 86, 83, 80, 76, 45, 42, 39],
  },
  wizard: {
    at: [0.5, 0.86, 0.62],
    ratio: 0.85,
    low: [88, 91, 93, 95, 96, 97, 98, 99, 99, 99, 99, 99, 99, 98, 97, 96, 95, 93, 91, 88],
  },
  chef: {
    at: [0.5, 0.94, 0.7],
    ratio: 0.88,
    low: [49, 54, 57, 93, 95, 97, 98, 99, 99, 99, 99, 99, 99, 98, 97, 95, 92, 57, 54, 49],
  },
  boater: {
    at: [0.512, 0.8, 0.648],
    ratio: 0.57,
    low: [82, 87, 90, 93, 95, 96, 97, 98, 98, 98, 98, 98, 98, 97, 96, 95, 93, 91, 87, 83],
  },
  bucket: {
    at: [0.5, 0.78, 0.72],
    ratio: 0.67,
    low: [84, 89, 91, 94, 96, 97, 98, 98, 99, 99, 99, 99, 98, 98, 97, 96, 94, 92, 89, 84],
  },
  safari: {
    at: [0.5, 0.8, 0.76],
    ratio: 0.67,
    low: [85, 89, 92, 94, 95, 97, 98, 98, 99, 99, 99, 98, 98, 98, 97, 95, 94, 92, 89, 85],
  },
  headlamp: {
    at: [0.5, 0.8, 0.76],
    ratio: 0.67,
    low: [85, 89, 92, 94, 95, 97, 98, 98, 99, 99, 99, 99, 98, 98, 97, 96, 94, 92, 89, 85],
  },
  rain: {
    at: [0.5, 0.8, 0.74],
    ratio: 0.77,
    low: [82, 88, 92, 94, 96, 98, 99, 99, 99, 99, 99, 98, 97, 96, 94, 92, 90, 87, 83, 78],
  },
  conical: {
    at: [0.491, 0.84, 0.727],
    ratio: 0.59,
    low: [80, 86, 89, 92, 94, 96, 97, 98, 98, 99, 99, 98, 98, 97, 96, 94, 92, 89, 86, 81],
  },
  captain: {
    at: [0.52, 0.78, 0.78],
    ratio: 0.69,
    low: [54, 58, 76, 78, 79, 81, 87, 91, 94, 96, 97, 98, 99, 99, 99, 98, 97, 95, 93, 90],
  },
  police: {
    at: [0.52, 0.76, 0.78],
    ratio: 0.71,
    low: [51, 55, 74, 77, 78, 80, 86, 90, 93, 96, 98, 98, 99, 99, 99, 98, 97, 96, 93, 89],
  },
  garrison: {
    at: [0.5, 0.9, 0.92],
    ratio: 0.82,
    low: [73, 81, 85, 88, 90, 92, 93, 95, 96, 97, 98, 98, 98, 98, 98, 98, 98, 97, 92, 85],
  },
  medic: {
    at: [0.42, 0.76, 0.82],
    ratio: 0.71,
    low: [74, 76, 77, 81, 87, 92, 96, 98, 98, 98, 98, 96, 93, 90, 88, 86, 85, 85, 88, 89],
  },
  nurse: {
    at: [0.5, 0.92, 0.8],
    ratio: 0.69,
    low: [60, 84, 89, 92, 95, 96, 97, 98, 99, 99, 99, 99, 98, 97, 96, 94, 92, 89, 84, 64],
  },
  snapback: {
    at: [0.42, 0.8, 0.82],
    ratio: 0.72,
    low: [74, 78, 80, 84, 88, 92, 95, 97, 98, 99, 99, 99, 98, 98, 97, 95, 93, 91, 89, 86],
  },
  propeller: {
    at: [0.42, 0.8, 0.82],
    ratio: 0.86,
    low: [78, 80, 81, 83, 88, 93, 96, 99, 99, 99, 98, 97, 95, 92, 90, 89, 88, 90, 92, 92],
  },
  visor: {
    at: [0.42, 0.72, 0.78],
    ratio: 0.68,
    low: [77, 81, 81, 81, 79, 85, 91, 96, 98, 99, 99, 98, 95, 92, 89, 86, 84, 84, 87, 87],
  },
  goggles: {
    at: [0.47, 0.88, 0.9],
    ratio: 0.76,
    low: [86, 92, 95, 97, 98, 99, 99, 99, 99, 98, 98, 97, 96, 94, 92, 90, 88, 86, 82, 73],
  },
  ski: {
    at: [0.5, 0.88, 0.92],
    ratio: 0.96,
    low: [91, 94, 96, 97, 98, 98, 99, 99, 99, 99, 99, 99, 98, 97, 97, 96, 94, 92, 90, 76],
  },
  watchcap: {
    at: [0.5, 0.9, 0.95],
    ratio: 0.78,
    low: [87, 91, 93, 95, 96, 97, 98, 98, 99, 99, 99, 99, 98, 98, 98, 96, 95, 94, 91, 87],
  },
  bandana: {
    at: [0.6, 0.84, 0.74],
    ratio: 0.64,
    low: [68, 99, 99, 97, 92, 79, 82, 84, 86, 86, 87, 87, 87, 87, 87, 86, 85, 83, 80, 77],
  },
  pirate: {
    at: [0.6, 0.86, 0.76],
    ratio: 0.64,
    low: [89, 89, 88, 84, 87, 91, 94, 96, 98, 99, 99, 99, 99, 98, 97, 96, 94, 91, 88, 82],
  },
  crown: {
    at: [0.5, 0.92, 0.84],
    ratio: 0.77,
    low: [32, 86, 91, 93, 95, 96, 98, 98, 99, 99, 99, 99, 98, 98, 97, 95, 93, 91, 86, 34],
  },
  mushroom: {
    at: [0.5, 0.8, 0.6],
    ratio: 0.69,
    low: [83, 88, 91, 93, 95, 96, 97, 98, 98, 99, 99, 98, 98, 97, 96, 95, 93, 90, 88, 83],
  },
  party: {
    at: [0.5, 0.95, 0.98],
    ratio: 1.35,
    low: [90, 93, 95, 96, 97, 98, 98, 99, 99, 99, 99, 99, 99, 98, 98, 97, 96, 95, 93, 90],
  },
  jester: {
    at: [0.533, 0.92, 0.622],
    ratio: 0.58,
    low: [79, 80, 78, 53, 90, 94, 96, 97, 98, 99, 99, 99, 98, 97, 96, 93, 90, 61, 62, 62],
  },
  santa: {
    at: [0.6, 0.9, 0.74],
    ratio: 0.73,
    low: [72, 75, 75, 75, 89, 95, 97, 97, 99, 99, 99, 98, 98, 98, 97, 95, 93, 92, 89, 86],
  },
};

export const HAT_HEADS: Record<string, Head> = {
  amatista: { at: [134, 64, 1.4], wide: [166, 174, 178, 183, 191, 198, 204] },
  aqua: { at: [129, 87.8, 0.998], wide: [93, 101, 108, 114, 119, 123, 126] },
  brasa: { at: [123, 66, 1.36], wide: [151, 160, 168, 173, 179, 184, 187] },
  campana: { at: [127, 66.5, 1.123], wide: [17, 38, 44, 60, 78, 88, 100] },
  caracol: { at: [122, 87.2, 1.28], wide: [142, 149, 154, 157, 163, 170, 176] },
  carbon: { at: [128, 75.6, 1.38], wide: [111, 126, 139, 149, 157, 166, 175] },
  cobalto: { at: [128, 71.6, 1.38], wide: [98, 114, 129, 142, 151, 159, 166] },
  cometa: { at: [123, 75, 1.123], wide: [76, 88, 97, 108, 116, 124, 132] },
  coral: { at: [136, 116, 0.92], wide: [90, 93, 96, 99, 102, 105, 111] },
  cubi: { at: [128, 72.3, 1.186], wide: [104, 114, 126, 134, 144, 152, 160] },
  eclipse: { at: [128, 50, 1.24], wide: [125, 133, 142, 148, 156, 160, 165] },
  faro: { at: [127, 78.3, 1.248], wide: [17, 38, 51, 63, 83, 97, 110] },
  gajo: { at: [127, 73.6, 1.248], wide: [88, 104, 112, 122, 130, 137, 144] },
  iris: { at: [131, 88.9, 0.98], wide: [64, 72, 80, 87, 93, 101, 114] },
  kiwi: { at: [127, 66.1, 0.998], wide: [61, 75, 85, 94, 101, 107, 112] },
  laguna: { at: [132, 61.6, 1.28], wide: [127, 137, 145, 151, 159, 165, 170] },
  lila: { at: [126, 86.6, 0.98], wide: [78, 86, 93, 99, 106, 110, 114] },
  menta: { at: [131, 70.1, 1.331], wide: [131, 138, 148, 154, 161, 165, 170] },
  nimbo: { at: [127, 69.5, 1.373], wide: [113, 126, 137, 147, 155, 162, 168] },
  noche: { at: [129, 86, 1.248], wide: [125, 132, 137, 142, 146, 148, 150] },
  onyx: { at: [135, 100, 0.98], wide: [92, 100, 106, 112, 119, 124, 129] },
  orbita: { at: [125, 78.7, 0.998], wide: [58, 68, 77, 85, 93, 99, 107] },
  ovni: { at: [128, 85.2, 1.12], wide: [15, 15, 19, 46, 66, 106, 130] },
  papa: { at: [127, 60, 1.29], wide: [139, 147, 155, 161, 167, 173, 178] },
  parche: { at: [125, 64.9, 1.38], wide: [103, 117, 136, 144, 150, 156, 162] },
  peon: { at: [127, 67, 1.04], wide: [55, 73, 84, 93, 100, 104, 106] },
  perla: { at: [125, 87.3, 1.206], wide: [109, 119, 129, 136, 142, 148, 152] },
  pino: { at: [128, 100, 1.061], wide: [106, 112, 118, 124, 131, 136, 140] },
  quad: { at: [127, 46.9, 1.22], wide: [89, 192, 196, 201, 204, 207, 208] },
  rubi: { at: [129, 66.4, 0.98], wide: [75, 81, 90, 97, 105, 111, 118] },
  saturno: { at: [131, 88, 1.165], wide: [116, 125, 132, 140, 145, 150, 154] },
  trebol: { at: [130, 96, 1.061], wide: [106, 110, 114, 114, 117, 122, 135] },
  trino: { at: [127, 86, 0.96], wide: [103, 109, 114, 120, 126, 131, 137] },
  volcan: { at: [125, 76.3, 1.206], wide: [81, 97, 108, 116, 121, 124, 126] },
  zafiro: { at: [130, 92, 1.019], wide: [104, 109, 117, 122, 128, 138, 147] },
};

/** Drawings of earlier versions, still named in old chats. */
const BEFORE: Record<string, string> = { gaucho: "cowboy", pointed: "wizard" };

/** The drawing a name stands for; one this app does not know yet is drawn as the first. */
export function hatName(shape: string): string {
  const name = BEFORE[shape] ?? shape;
  return Object.hasOwn(HAT_ART, name) ? name : "bowler";
}

export const hatRatio = (shape: string): number => HAT_ART[hatName(shape)]?.ratio ?? 1;

export type HatSeat = {
  /** The drawing's corner and size, in the face's 256 units. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** How far down the eyes move to stay in sight. */
  eyes: number;
  /** How much the head shrinks, towards its feet, for the hat to fit in the face's square. */
  room: number;
};

const FACE = 256;
/** Deepest a hat goes on a head, and the most it may cover before the eyes move out of its way. */
const DEEPEST = 30;
const COVERS = 9;
const between = (min: number, n: number, max: number) => Math.min(max, Math.max(min, n));

/** Where a hat goes on a face: as deep and as wide as the head takes it without hiding its eyes. */
export function seatHat(shape: string, blob: string | undefined, eyes: readonly HatEye[]): HatSeat {
  const art = HAT_ART[hatName(shape)] as HatArt;
  // The robot's eyes are baked in at y=132. Cover the antenna base (y=67) without moving the eyes.
  if (blob === "base-robot") {
    const [cx, cy, opening] = art.at;
    const width = 136 / opening;
    const height = width * art.ratio;
    const x = FACE / 2 - cx * width;
    const y = Math.min(78 - cy * height, 122 - height);
    const room = Math.min(FACE / (FACE - y), 0.94);
    return { x, y, width, height, room, eyes: 0 };
  }
  const head = HAT_HEADS[blob ?? ""] ?? (HAT_HEADS.menta as Head);
  const [cx, cy, opening] = art.at;
  const [hx, hy, size] = head.at;
  const own = (100 * size) / opening;
  let seat: Omit<HatSeat, "room"> | undefined;
  for (let deep = 0; deep <= DEEPEST; deep++) {
    const step = Math.min(head.wide.length - 2, Math.floor(deep / 5));
    const from = head.wide[step] ?? 0;
    const here = from + ((head.wide[step + 1] ?? from) - from) * (deep / 5 - step);
    const width = between(own * 1.12, (here * 1.05) / opening, own * 1.32);
    const height = width * art.ratio;
    const x = hx - cx * width;
    const y = hy + deep - cy * height;
    let covers = 0;
    for (const eye of eyes)
      for (const at of [eye.x, eye.x + eye.w / 2, eye.x + eye.w]) {
        const low = art.low[Math.floor(((at - x) / width) * art.low.length)];
        if (low !== undefined) covers = Math.max(covers, y + (low / 100) * height + 4 - eye.y);
      }
    if (seat && covers > COVERS) break;
    seat = { x, y, width, height, eyes: Math.min(covers, 12) };
  }
  const { x, y, width } = seat as Omit<HatSeat, "room">;
  const half = FACE / 2;
  const room = Math.min(FACE / (FACE - y), half / Math.max(half - x, x + width - half), 0.94);
  return { ...(seat as Omit<HatSeat, "room">), room };
}
