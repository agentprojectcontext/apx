// Synced from packages/ui/src/hats/art.ts by scripts/sync-design-assets.mjs.
// The hats an agent puts on, in the blobs' silicone. Drawn as data, so the panel and the phone (npm run sync:design in
// apps/mobile) draw the same ones. The hat's opening is centred on 0,0 and 100 wide; it all goes up from there.

/** An SVG tag and its attributes. A `fill` or `stroke` may be a HatPaint, which the color decides. */
type HatNode = readonly [tag: "path" | "circle" | "ellipse" | "rect", attrs: Record<string, string | number>];
/** Lit sides, sides in shade, a pompom, the band, its little lights, a band or a tassel with a color of its own, a shine. */
type HatPaint = "body" | "under" | "pom" | "dark" | "led" | "trim" | "tassel" | "shine";
export type HatArt = {
  /** How it sits on a head: degrees, and how much bigger than its opening. */
  tilt: number;
  scale: number;
  /** The space it takes drawn on its own, tilted: x, y, width, height. */
  box: readonly [number, number, number, number];
  nodes: readonly HatNode[];
};
export type HatTone = { light: string; base: string; deep: string; led: string; trim?: string };

const HAT_DARK = "#26262a";

const fill = (paint: HatPaint, d: string): HatNode => ["path", { d, fill: paint }];
const led = (cx: number, cy: number, r: number): HatNode => ["circle", { cx, cy, r, fill: "led" }];
const seam = (d: string): HatNode => [
  "path",
  { d, fill: "none", stroke: "#000", strokeOpacity: 0.22, strokeWidth: 1.3, strokeLinecap: "round" },
];
const shine = (cx: number, cy: number, rx: number, ry: number, turn = -20): HatNode => [
  "ellipse",
  { cx, cy, rx: rx * 1.5, ry: ry * 1.5, transform: `rotate(${turn} ${cx} ${cy})`, fill: "shine" },
];

export const HAT_TONES: Record<string, HatTone> = {
  red: { light: "#ff8a74", base: "#f0432f", deep: "#9d1a12", led: "#5ff0c0" },
  orange: { light: "#ffb45e", base: "#fb7d16", deep: "#a94605", led: "#fff0b0" },
  amber: { light: "#ffe08a", base: "#f7b21f", deep: "#a96a05", led: "#fff6cf" },
  green: { light: "#7df2c0", base: "#17c98a", deep: "#077a53", led: "#c9ffe6" },
  aqua: { light: "#86f1f1", base: "#17c3cc", deep: "#077680", led: "#d5ffff" },
  blue: { light: "#79b0ff", base: "#1f6dfb", deep: "#0b3aa3", led: "#a9f3ff" },
  violet: { light: "#b79bff", base: "#7a3cf5", deep: "#42169f", led: "#f0c8ff" },
  pink: { light: "#ffb3d1", base: "#f2559a", deep: "#9a1f59", led: "#ffe0ee" },
  graphite: { light: "#9a9aa4", base: "#5c5c66", deep: "#33333a", led: "#3ae7b0", trim: "#0fbf85" },
  bone: { light: "#f7f5f0", base: "#d9d5cb", deep: "#8d887d", led: "#3ae7b0" },
};

export const HAT_ART: Record<string, HatArt> = {
  bowler: {
    tilt: -9,
    scale: 1,
    box: [-74, -63, 147, 86],
    nodes: [
      fill("under", "M-72,-9 C-74,-16 -64,-17 -58,-10 L58,-10 C64,-17 74,-16 72,-9 C62,18 -62,18 -72,-9Z"),
      fill("body", "M-48,-4 C-56,-74 56,-74 48,-4 C30,7 -30,7 -48,-4Z"),
      fill("dark", "M-49.5,-17 C-28,-7 28,-7 49.5,-17 L48,-3 C28,8 -28,8 -48,-3Z"),
      led(-11, -4.19, 2.6),
      led(0, -4, 2.6),
      led(11, -4.19, 2.6),
      shine(-19, -42, 15, 8),
    ],
  },
  hardhat: {
    tilt: -4,
    scale: 1.03,
    box: [-65, -67, 130, 86],
    nodes: [
      fill("under", "M-64,0 C-66,-8 -58,-9 -54,-8 L54,-8 C58,-9 66,-8 64,0 C50,19 -50,19 -64,0Z"),
      fill("body", "M-54,-2 C-62,-74 62,-74 54,-2 C34,8 -34,8 -54,-2Z"),
      fill("body", "M-12,2 C-16,-30 -15,-52 -10,-63 C-5,-67 5,-67 10,-63 C15,-52 16,-30 12,2Z"),
      seam("M-12.5,1 C-16,-30 -15,-50 -10.5,-61"),
      seam("M12.5,1 C16,-30 15,-50 10.5,-61"),
      ["circle", { cx: 0, cy: -16, r: 11.5, fill: "dark" }],
      ["circle", { cx: 0, cy: -16, r: 6, fill: "none", stroke: "led", strokeWidth: 3 }],
      shine(-32, -36, 9, 14, 20),
    ],
  },
  beret: {
    tilt: 5,
    scale: 1.02,
    box: [-71, -63, 144, 77],
    nodes: [
      [
        "path",
        { d: "M8,-50 C7,-58 10,-63 15,-64", fill: "none", stroke: "dark", strokeWidth: 6, strokeLinecap: "round" },
      ],
      fill("body", "M-44,1 C-78,-4 -80,-34 -46,-44 C-10,-57 58,-56 68,-29 C73,-12 58,0 44,1 C20,9 -20,9 -44,1Z"),
      fill("dark", "M-47,-7 C-24,3 24,3 47,-7 L46,3 C26,12 -26,12 -46,3Z"),
      seam("M8,-50 C-2,-38 -14,-24 -38,-12"),
      seam("M12,-50 C24,-38 34,-26 44,-12"),
      led(22, 3.23, 2.3),
      led(31, 2.46, 2.3),
      shine(-30, -31, 18, 8, -14),
    ],
  },
  cap: {
    tilt: -5,
    scale: 1,
    box: [-55, -61, 155, 71],
    nodes: [
      fill("under", "M8,-10 C40,-16 84,-12 98,0 C103,6 96,11 88,9 C60,5 30,8 0,8Z"),
      fill("body", "M-50,-1 C-56,-72 52,-74 50,-5 C30,7 -30,8 -50,-1Z"),
      ["ellipse", { cx: -2, cy: -57, rx: 7, ry: 4, fill: "dark" }],
      seam("M-2,-54 C-22,-44 -30,-22 -30,2"),
      seam("M-2,-54 C18,-44 26,-24 26,2"),
      ["rect", { x: -13, y: -31, width: 24, height: 17, rx: 7, fill: "dark" }],
      [
        "path",
        {
          d: "M-7,-24.5h2.5M-2,-24.5h2.5M3,-24.5h2.5",
          fill: "none",
          stroke: "led",
          strokeWidth: 4,
          strokeLinecap: "round",
          transform: "translate(0,2)",
        },
      ],
      shine(-34, -30, 7, 13, 18),
    ],
  },
  tophat: {
    tilt: 8,
    scale: 0.92,
    box: [-77, -97, 155, 117],
    nodes: [
      fill("under", "M-76,-12 C-78,-20 -66,-20 -60,-11 L60,-11 C66,-20 78,-20 76,-12 C64,17 -64,17 -76,-12Z"),
      fill("body", "M-42,-2 L-49,-80 C-46,-94 46,-94 49,-80 L42,-2 C28,8 -28,8 -42,-2Z"),
      ["ellipse", { cx: 0, cy: -82, rx: 48, ry: 9, fill: "#fff", opacity: 0.12 }],
      fill("trim", "M-44,-24 C-26,-15 26,-15 44,-24 L42.5,-5 C26,5 -26,5 -42.5,-5Z"),
      led(-10, -9.16, 2.6),
      led(0, -9, 2.6),
      led(10, -9.16, 2.6),
      shine(-28, -50, 6, 22, 4),
    ],
  },
  beanie: {
    tilt: -6,
    scale: 1,
    box: [-55, -83, 110, 103],
    nodes: [
      ["circle", { cx: 0, cy: -67, r: 15, fill: "pom" }],
      fill("body", "M-48,-6 C-52,-74 52,-74 48,-6Z"),
      seam("M-20,-14 C-22,-38 -14,-52 -6,-58"),
      seam("M20,-14 C22,-38 14,-52 6,-58"),
      seam("M0,-14 V-58"),
      fill(
        "under",
        "M-53,-16 C-55,-22 -48,-24 -44,-22 C-20,-14 20,-14 44,-22 C48,-24 55,-22 53,-16 L52,2 C51,8 46,9 42,9 C20,16 -20,16 -42,9 C-46,9 -51,8 -52,2Z",
      ),
      seam("M-38,-15 v20"),
      seam("M-25,-13.57 v20"),
      seam("M-12,-12.14 v20"),
      seam("M0,-10.82 v20"),
      seam("M12,-12.14 v20"),
      seam("M25,-13.57 v20"),
      seam("M38,-15 v20"),
      shine(-24, -40, 8, 13, 24),
    ],
  },
  deerstalker: {
    tilt: -3,
    scale: 0.98,
    box: [-86, -74, 173, 91],
    nodes: [
      fill("under", "M-40,-10 C-62,-14 -84,-2 -86,8 C-86,15 -76,14 -68,11 C-54,7 -44,8 -36,6Z"),
      fill("under", "M40,-10 C62,-14 84,-2 86,8 C86,15 76,14 68,11 C54,7 44,8 36,6Z"),
      fill("body", "M-50,-1 C-58,-72 58,-72 50,-1 C32,9 -32,9 -50,-1Z"),
      seam("M-41,-27 C-18,-17 18,-17 41,-27"),
      seam("M-29,-46 C-13,-39 13,-39 29,-46"),
      seam("M-22,3 C-26,-22 -20,-46 -10,-56"),
      seam("M22,3 C26,-22 20,-46 10,-56"),
      fill(
        "under",
        "M0,-58 C-10,-76 -30,-76 -27,-63 C-25,-54 -10,-54 0,-58 C10,-54 25,-54 27,-63 C30,-76 10,-76 0,-58Z",
      ),
      ["circle", { cx: 0, cy: -59, r: 5.5, fill: "dark" }],
      fill("dark", "M-50.5,-9 C-30,1 30,1 50.5,-9 L50,1 C32,11 -32,11 -50,1Z"),
      led(-7, 1.92, 2.2),
      led(0, 2, 2.2),
      led(7, 1.92, 2.2),
      shine(-28, -38, 8, 11, 24),
    ],
  },
  gaucho: {
    tilt: -4,
    scale: 0.98,
    box: [-96, -50, 191, 70],
    nodes: [
      fill("under", "M-94,-7 C-98,-15 -88,-17 -78,-14 C-40,-6 40,-6 78,-14 C88,-17 98,-15 94,-7 C72,20 -72,20 -94,-7Z"),
      seam("M-82,-5 C-50,13 50,13 82,-5"),
      fill("body", "M-46,-5 L-43,-38 C-42,-50 42,-50 43,-38 L46,-5 C28,6 -28,6 -46,-5Z"),
      ["ellipse", { cx: 0, cy: -41, rx: 40, ry: 6, fill: "#fff", opacity: 0.16 }],
      fill("dark", "M-45,-20 C-28,-11 28,-11 45,-20 L46,-7 C28,4 -28,4 -46,-7Z"),
      fill("led", "M28,-13 l8,4 l-9,5z M28,-13 l-8,5 l8,4z"),
      shine(-24, -31, 9, 6),
    ],
  },
  mortarboard: {
    tilt: -5,
    scale: 1,
    box: [-91, -83, 174, 93],
    nodes: [
      fill("under", "M-46,-1 C-48,-20 -46,-34 -42,-40 L42,-40 C46,-34 48,-20 46,-1 C30,9 -30,9 -46,-1Z"),
      fill(
        "under",
        "M-6,-70 C-2,-72 2,-72 6,-70 L80,-47 C86,-45 86,-41 80,-39 L6,-16 C2,-14 -2,-14 -6,-16 L-80,-39 C-86,-41 -86,-45 -80,-47Z",
      ),
      fill(
        "body",
        "M-6,-74 C-2,-76 2,-76 6,-74 L80,-51 C86,-49 86,-46 80,-44 L6,-21 C2,-19 -2,-19 -6,-21 L-80,-44 C-86,-46 -86,-49 -80,-51Z",
      ),
      ["ellipse", { cx: 0, cy: -48, rx: 6, ry: 3.5, fill: "dark" }],
      [
        "path",
        {
          d: "M0,-48 C28,-44 52,-42 61,-36 V-14",
          fill: "none",
          stroke: "tassel",
          strokeWidth: 3.5,
          strokeLinecap: "round",
        },
      ],
      ["rect", { x: 55.5, y: -18, width: 11, height: 17, rx: 5, fill: "tassel" }],
      shine(-30, -52, 20, 5, -16),
    ],
  },
  pointed: {
    tilt: 6,
    scale: 0.96,
    box: [-81, -104, 164, 123],
    nodes: [
      fill("under", "M-80,-10 C-84,-20 -70,-20 -62,-13 L62,-13 C70,-20 84,-20 80,-10 C66,18 -66,18 -80,-10Z"),
      fill(
        "body",
        "M-46,-4 C-36,-34 -26,-66 -8,-88 C6,-104 34,-102 44,-88 C48,-80 38,-78 32,-80 C20,-82 20,-72 24,-62 C32,-42 40,-24 46,-4 C28,6 -28,6 -46,-4Z",
      ),
      fill("dark", "M-51,-19 C-28,-9 28,-9 41,-17 L46,-3 C28,8 -28,8 -46,-3Z"),
      led(-8, -34, 3.6),
      led(12, -48, 2.6),
      led(-3, -62, 2),
      seam("M24,-62 C16,-60 8,-62 4,-68"),
      shine(-20, -48, 5, 15, 24),
    ],
  },
  chef: {
    tilt: -6,
    scale: 0.95,
    box: [-76, -93, 140, 103],
    nodes: [
      fill("body", "M-42,-22 C-74,-26 -76,-66 -44,-68 C-38,-92 38,-92 44,-68 C76,-66 74,-26 42,-22Z"),
      seam("M-18,-26 C-20,-40 -26,-48 -34,-52"),
      seam("M18,-26 C20,-40 26,-48 34,-52"),
      fill("under", "M-45,-28 C-28,-20 28,-20 45,-28 L45,-2 C28,9 -28,9 -45,-2Z"),
      fill("dark", "M-45,-13 C-28,-4 28,-4 45,-13 L45,-3 C28,8 -28,8 -45,-3Z"),
      led(-7, -0.58, 2.2),
      led(0, -0.5, 2.2),
      led(7, -0.58, 2.2),
      shine(-30, -58, 14, 8),
    ],
  },
};

/** Where a hat sits on each blob, in its 256-unit canvas: x, y and how wide its head is over 100. */
export const HAT_FIT: Record<string, readonly [x: number, y: number, width: number]> = {
  amatista: [134, 64, 1.4],
  aqua: [129, 87.8, 0.998],
  brasa: [123, 66, 1.36],
  campana: [127, 66.5, 1.123],
  caracol: [122, 87.2, 1.28],
  carbon: [128, 75.6, 1.38],
  cobalto: [128, 71.6, 1.38],
  cometa: [123, 75, 1.123],
  coral: [136, 116, 0.92],
  cubi: [128, 72.3, 1.186],
  eclipse: [128, 50, 1.24],
  faro: [127, 78.3, 1.248],
  gajo: [127, 73.6, 1.248],
  iris: [131, 88.9, 0.98],
  kiwi: [127, 66.1, 0.998],
  laguna: [132, 61.6, 1.28],
  lila: [126, 86.6, 0.98],
  menta: [131, 70.1, 1.331],
  nimbo: [127, 69.5, 1.373],
  noche: [129, 86, 1.248],
  onyx: [135, 100, 0.98],
  orbita: [125, 78.7, 0.998],
  ovni: [128, 85.2, 1.12],
  papa: [127, 60, 1.29],
  parche: [125, 64.9, 1.38],
  peon: [127, 67, 1.04],
  perla: [125, 87.3, 1.206],
  pino: [128, 100, 1.061],
  quad: [127, 46.9, 1.22],
  rubi: [129, 66.4, 0.98],
  saturno: [131, 88, 1.165],
  trebol: [130, 96, 1.061],
  trino: [127, 86, 0.96],
  volcan: [125, 76.3, 1.206],
  zafiro: [130, 92, 1.019],
};
/** On a blob with no place of its own. */
export const HAT_FIT_ANY: readonly [number, number, number] = [128, 84, 1.15];

/** A shape or color this app does not know (a newer core's) is drawn as the first one. */
export const hatArt = (shape: string): HatArt => HAT_ART[shape] ?? (HAT_ART.bowler as HatArt);
export const hatTone = (color: string): HatTone => HAT_TONES[color] ?? (HAT_TONES.red as HatTone);

/** What a paint is in a color: a plain one, or the id of a gradient. */
export function hatPaint(value: string | number | undefined, tone: HatTone, gradient: (name: string) => string) {
  if (value === "body" || value === "under" || value === "pom" || value === "shine") return gradient(value);
  if (value === "dark") return HAT_DARK;
  if (value === "led") return tone.led;
  if (value === "trim") return tone.trim ?? HAT_DARK;
  if (value === "tassel") return tone.trim ?? tone.led;
  return value;
}
