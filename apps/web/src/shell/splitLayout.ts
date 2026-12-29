// How chat windows share the chat area: a tree of rows and columns, pure so it is tested without a screen.
// See rules/DECISIONS.md#d-342.

type SplitDir = "row" | "col";
export type SplitNode = { id: string } | { dir: SplitDir; kids: SplitNode[]; sizes: number[] };
export type DropSide = "left" | "right" | "top" | "bottom";
export type DropZone = DropSide | "center";
export type Rect = { x: number; y: number; w: number; h: number };
export type Divider = {
  path: number[];
  index: number;
  dir: SplitDir;
  rect: Rect;
  before: Rect;
  after: Rect;
  /** The least the windows on each side may be given. */
  min: [number, number];
  /** The share each child of this split is drawn at, after minimums: what a resize starts from. */
  shares: number[];
};

/** Never more windows than this, whatever the room; each also keeps the size below. */
export const MAX_WINDOWS = 6;
const WINDOW_MIN = { w: 360, h: 300 };
/** Only the line between two windows: its handle reaches over both of them (styles/split-chats.css). */
const GAP = 1;
const MIN_SHARE = 0.1;

const isLeaf = (n: SplitNode): n is { id: string } => "id" in n;

export function leaves(n: SplitNode | undefined): string[] {
  if (!n) return [];
  return isLeaf(n) ? [n.id] : n.kids.flatMap(leaves);
}

/** Merges a lone child into its parent and a child split the same way into it, so the tree stays flat. */
function tidy(n: SplitNode): SplitNode {
  if (isLeaf(n)) return n;
  const kids: SplitNode[] = [];
  const sizes: number[] = [];
  n.kids.forEach((raw, i) => {
    const kid = tidy(raw);
    const size = n.sizes[i] ?? 1 / n.kids.length;
    if (!isLeaf(kid) && kid.dir === n.dir) {
      kid.kids.forEach((k, j) => {
        kids.push(k);
        sizes.push(size * (kid.sizes[j] ?? 0));
      });
    } else {
      kids.push(kid);
      sizes.push(size);
    }
  });
  if (kids.length === 1) return kids[0] as SplitNode;
  const total = sizes.reduce((a, b) => a + b, 0) || 1;
  return { dir: n.dir, kids, sizes: sizes.map((s) => s / total) };
}

function map(n: SplitNode, leaf: (id: string) => SplitNode | undefined): SplitNode | undefined {
  if (isLeaf(n)) return leaf(n.id);
  const kids: SplitNode[] = [];
  const sizes: number[] = [];
  n.kids.forEach((k, i) => {
    const next = map(k, leaf);
    if (next) {
      kids.push(next);
      sizes.push(n.sizes[i] ?? 0);
    }
  });
  if (!kids.length) return undefined;
  return tidy({ dir: n.dir, kids, sizes });
}

export function remove(tree: SplitNode | undefined, id: string): SplitNode | undefined {
  return tree && map(tree, (leaf) => (leaf === id ? undefined : { id: leaf }));
}

export function replace(tree: SplitNode, before: string, after: string): SplitNode {
  return map(tree, (leaf) => ({ id: leaf === before ? after : leaf })) as SplitNode;
}

function swap(tree: SplitNode, a: string, b: string): SplitNode {
  return map(tree, (leaf) => ({ id: leaf === a ? b : leaf === b ? a : leaf })) as SplitNode;
}

/** `id` beside `target` on that side; it takes half of the target's room. */
export function insert(tree: SplitNode, target: string, id: string, side: DropSide): SplitNode {
  const dir: SplitDir = side === "left" || side === "right" ? "row" : "col";
  const before = side === "left" || side === "top";
  return tidy(
    map(tree, (leaf) =>
      leaf === target
        ? { dir, kids: before ? [{ id }, { id: leaf }] : [{ id: leaf }, { id }], sizes: [0.5, 0.5] }
        : { id: leaf },
    ) as SplitNode,
  );
}

/** A window dropped elsewhere: taken out, then put beside the target (or in its place, `center`, trading places). */
export function place(tree: SplitNode | undefined, id: string, target: string, zone: DropZone): SplitNode {
  if (!tree) return { id };
  const open = leaves(tree).includes(id);
  if (zone === "center") return open ? swap(tree, id, target) : replace(tree, target, id);
  if (id === target) return tree;
  const rest = open ? remove(tree, id) : tree;
  return rest ? insert(rest, target, id, zone) : { id };
}

/** Width a window needs beyond its own minimum, for the side panel open beside it. */
export type Extra = Readonly<Record<string, number>>;
type Room = { w: number; h: number };

/** The least room an arrangement needs with every window at its minimum. */
function minSize(n: SplitNode, extra: Extra = {}): Room {
  if (isLeaf(n)) return { w: WINDOW_MIN.w + (extra[n.id] ?? 0), h: WINDOW_MIN.h };
  const kids = n.kids.map((k) => minSize(k, extra));
  const gaps = GAP * (kids.length - 1);
  return n.dir === "row"
    ? { w: kids.reduce((a, k) => a + k.w, 0) + gaps, h: Math.max(...kids.map((k) => k.h)) }
    : { w: Math.max(...kids.map((k) => k.w)), h: kids.reduce((a, k) => a + k.h, 0) + gaps };
}

export function fits(n: SplitNode, room: Room, extra: Extra = {}): boolean {
  const need = minSize(n, extra);
  return need.w <= room.w && need.h <= room.h;
}

/** Whether another window fits on that side of `target` (or `id`, already open, moved there). */
export function canPlace(
  tree: SplitNode | undefined,
  id: string,
  target: string,
  zone: DropZone,
  room: Room,
  extra: Extra = {},
): boolean {
  if (!tree || zone === "center") return Boolean(tree) && id !== target;
  if (id === target) return false;
  const next = place(tree, id, target, zone);
  return leaves(next).length <= MAX_WINDOWS && fits(next, room, extra);
}

/** Where the menu's "open beside" puts a chat: right of the focused window, else under it, else beside any other. */
export function besideSpot(tree: SplitNode | undefined, id: string, focused: string, room: Room, extra: Extra = {}) {
  const ids = leaves(tree);
  for (const target of [focused, ...ids.filter((x) => x !== focused)])
    for (const side of ["right", "bottom"] as const)
      if (ids.includes(target) && canPlace(tree, id, target, side, room, extra)) return { target, side };
  return undefined;
}

/** Lengths by share, each raised to its minimum with the room taken from the others. */
function share(space: number, sizes: number[], mins: number[]): number[] {
  const fixed = new Set<number>();
  let lens = sizes.map((s) => s * space);
  for (let round = 0; round < sizes.length; round++) {
    const short = lens.findIndex((len, i) => !fixed.has(i) && len < (mins[i] ?? 0) - 0.5);
    if (short < 0) break;
    for (const [i, len] of lens.entries()) if (len < (mins[i] ?? 0) - 0.5) fixed.add(i);
    const left = space - [...fixed].reduce((a, i) => a + (mins[i] ?? 0), 0);
    const free = sizes.reduce((a, s, i) => (fixed.has(i) ? a : a + s), 0) || 1;
    lens = sizes.map((s, i) => (fixed.has(i) ? (mins[i] ?? 0) : Math.max(0, (s / free) * left)));
  }
  return lens.map((len) => Math.round(len));
}

/** Each window's box and each divider, for a container of that size. */
export function layout(tree: SplitNode, room: Room, extra: Extra = {}) {
  const boxes = new Map<string, Rect>();
  const dividers: Divider[] = [];
  const walk = (n: SplitNode, r: Rect, path: number[]) => {
    if (isLeaf(n)) {
      boxes.set(n.id, r);
      return;
    }
    const row = n.dir === "row";
    const space = Math.max(0, (row ? r.w : r.h) - GAP * (n.kids.length - 1));
    const mins = n.kids.map((k) => (row ? minSize(k, extra).w : minSize(k, extra).h));
    const lens = share(
      space,
      n.kids.map((_, i) => n.sizes[i] ?? 0),
      mins,
    );
    let at = row ? r.x : r.y;
    const rects = lens.map((len) => {
      const box = row ? { x: at, y: r.y, w: len, h: r.h } : { x: r.x, y: at, w: r.w, h: len };
      at += len + GAP;
      return box;
    });
    // The last one takes what rounding left.
    const last = rects.at(-1) as Rect;
    if (row) last.w = r.x + r.w - last.x;
    else last.h = r.y + r.h - last.y;
    rects.forEach((box, i) => {
      walk(n.kids[i] as SplitNode, box, [...path, i]);
      const next = rects[i + 1];
      if (!next) return;
      const rect = row ? { x: box.x + box.w, y: r.y, w: GAP, h: r.h } : { x: r.x, y: box.y + box.h, w: r.w, h: GAP };
      dividers.push({
        path,
        index: i,
        dir: n.dir,
        rect,
        before: box,
        after: next,
        min: [mins[i] ?? 0, mins[i + 1] ?? 0],
        shares: lens.map((len) => len / (space || 1)),
      });
    });
  };
  walk(tree, { x: 0, y: 0, w: room.w, h: room.h }, []);
  return { boxes, dividers };
}

/**
 * Moves the divider after child `index` of the split at `path` so the child before it is `share` of the pair.
 * `drawn` (a divider's `shares`) starts from the sizes on screen, so a window raised to its minimum moves at once.
 */
export function resize(tree: SplitNode, path: number[], index: number, share: number, drawn?: number[]): SplitNode {
  if (isLeaf(tree)) return tree;
  if (path.length) {
    const [head, ...rest] = path as [number, ...number[]];
    return { ...tree, kids: tree.kids.map((k, i) => (i === head ? resize(k, rest, index, share, drawn) : k)) };
  }
  const sizes = drawn?.length === tree.kids.length ? drawn : tree.sizes;
  const a = sizes[index] ?? 0;
  const b = sizes[index + 1] ?? 0;
  const pair = a + b;
  const left = Math.min(pair - MIN_SHARE * pair, Math.max(MIN_SHARE * pair, share * pair));
  return { ...tree, sizes: sizes.map((s, i) => (i === index ? left : i === index + 1 ? pair - left : s)) };
}

/** Navigation replaces only the focused window; a chat already open just takes focus. */
export function navigate(tree: SplitNode | undefined, focused: string | undefined, next: string | undefined) {
  if (!next) return tree;
  const ids = leaves(tree);
  if (ids.includes(next)) return tree;
  if (!tree || ids.length < 2 || !focused || !ids.includes(focused)) return { id: next };
  return replace(tree, focused, next);
}

/** The window nearest on that side of `id`, for moving it from the keyboard. */
export function neighbour(tree: SplitNode, id: string, side: DropSide, room = { w: 1200, h: 900 }) {
  const { boxes } = layout(tree, room);
  const from = boxes.get(id);
  if (!from) return undefined;
  const cx = (r: Rect) => r.x + r.w / 2;
  const cy = (r: Rect) => r.y + r.h / 2;
  let best: { id: string; d: number } | undefined;
  for (const [other, r] of boxes) {
    if (other === id) continue;
    const ahead =
      side === "left"
        ? r.x + r.w <= from.x
        : side === "right"
          ? r.x >= from.x + from.w
          : side === "top"
            ? r.y + r.h <= from.y
            : r.y >= from.y + from.h;
    if (!ahead) continue;
    const d = Math.abs(cx(r) - cx(from)) + Math.abs(cy(r) - cy(from));
    if (!best || d < best.d) best = { id: other, d };
  }
  return best?.id;
}

/** Which zone of a window a point falls in: its edges, or its middle to take its place. */
export function zoneAt(r: Rect, x: number, y: number): DropZone {
  const fx = (x - r.x) / Math.max(1, r.w);
  const fy = (y - r.y) / Math.max(1, r.h);
  const edges: [DropSide, number][] = [
    ["left", fx],
    ["right", 1 - fx],
    ["top", fy],
    ["bottom", 1 - fy],
  ];
  const [side, d] = edges.reduce((a, b) => (b[1] < a[1] ? b : a));
  return d < 0.3 ? side : "center";
}

/** What is kept between visits: the arrangement and, per window, the side panel it had open. */
export type SavedSplit = { tree: SplitNode; sides: Record<string, { panel: string; wide?: boolean }> };

function parseNode(raw: unknown, depth = 0): SplitNode | undefined {
  if (depth > 8 || !raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.id === "string" && o.id) return { id: o.id };
  if ((o.dir !== "row" && o.dir !== "col") || !Array.isArray(o.kids) || !Array.isArray(o.sizes)) return undefined;
  const kids = o.kids.map((k) => parseNode(k, depth + 1));
  const sizes = o.sizes.map((s) => (typeof s === "number" && s > 0 && Number.isFinite(s) ? s : 0));
  if (!kids.length || kids.some((k) => !k) || sizes.length !== kids.length) return undefined;
  return tidy({ dir: o.dir, kids: kids as SplitNode[], sizes: sizes.some((s) => s) ? sizes : kids.map(() => 1) });
}

/** Reads what was kept; a plain list of chats (side by side, the first version's shape) is read as one row. */
export function parseSaved(text: string | null): SavedSplit | undefined {
  if (!text) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (Array.isArray(raw)) {
    const ids = [...new Set(raw.filter((x): x is string => typeof x === "string" && x.length > 0))];
    if (!ids.length) return undefined;
    return {
      tree: tidy({ dir: "row", kids: ids.map((id) => ({ id })), sizes: ids.map(() => 1 / ids.length) }),
      sides: {},
    };
  }
  const o = raw as { tree?: unknown; sides?: unknown } | null;
  const tree = parseNode(o?.tree);
  if (!tree) return undefined;
  const ids = leaves(tree);
  if (new Set(ids).size !== ids.length || ids.length > MAX_WINDOWS) return undefined;
  const sides: SavedSplit["sides"] = {};
  if (o?.sides && typeof o.sides === "object")
    for (const [id, side] of Object.entries(o.sides as Record<string, unknown>)) {
      const s = side as { panel?: unknown; wide?: unknown } | null;
      if (ids.includes(id) && typeof s?.panel === "string") sides[id] = { panel: s.panel, wide: s.wide === true };
    }
  return { tree, sides };
}
