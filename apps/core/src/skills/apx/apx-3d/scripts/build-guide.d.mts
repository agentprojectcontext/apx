export type Guide = {
  title: string;
  parts: Record<string, Record<string, unknown>>;
  views: { id: string; label: string; show?: string[]; labels?: { part: string }[] }[];
};
export type Mesh = { v: string; i: string; s: number; o: number[] };

export function readStl(buf: Buffer): Float64Array;
export function compact(tri: Float64Array, budget: number): { mesh: Mesh; triangles: number; whole: number };
export function problems(guide: Guide): string[];
export function buildGuide(
  guide: Guide,
  viewer: string,
  readFile: (file: string) => Buffer,
): { html: string; report: string[] };
