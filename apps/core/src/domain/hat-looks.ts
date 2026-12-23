// What each hat looks like (DECISIONS.md#d-322): a shape and a color taken from its id, stepping past the ones its
// project already uses, so two hats of a project are told apart at a glance.
import { HAT_COLORS, HAT_SHAPES, type HatLook } from "@apx/protocol";

type Row = { id: string; project_id: string | null; created_at: string };

function hash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

/** The look each of these agents has as a hat. The oldest choose first: one added later leaves the others as they were. */
export function hatLooks(hats: readonly Row[]): Map<string, HatLook> {
  const looks = new Map<string, HatLook>();
  const byProject = Map.groupBy(hats, (h) => h.project_id ?? "");
  for (const rows of byProject.values()) {
    const uses = new Map<string, number>();
    const used = (key: string) => uses.get(key) ?? 0;
    const age = (a: Row, b: Row) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);
    for (const { id } of [...rows].sort((a, b) => age(a, b) || (a.id < b.id ? -1 : 1))) {
      const seed = hash(id);
      let best: { look: HatLook; cost: number } | undefined;
      for (let i = 0; i < HAT_SHAPES.length; i++)
        for (let j = 0; j < HAT_COLORS.length; j++) {
          const shape = HAT_SHAPES[(seed + i) % HAT_SHAPES.length];
          const color = HAT_COLORS[(Math.floor(seed / HAT_SHAPES.length) + j) % HAT_COLORS.length];
          if (!shape || !color) continue;
          // The same look twice is worst; after that, a shape says more than a color.
          const cost = used(`${shape}:${color}`) * 10_000 + used(shape) * 100 + used(color);
          if (!best || cost < best.cost) best = { look: { shape, color }, cost };
        }
      if (!best) continue;
      const { shape, color } = best.look;
      for (const key of [`${shape}:${color}`, shape, color]) uses.set(key, used(key) + 1);
      looks.set(id, best.look);
    }
  }
  return looks;
}
