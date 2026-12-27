#!/usr/bin/env node
// Builds a 3D guide: node build-guide.mjs guide.json index.html
// Reads the guide, turns each part's STL into a compact mesh and writes the viewer with all of it inside.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** An artifact takes 400,000 characters; the rest is room for a later edit. */
const MAX_CHARS = 390_000;
const SHAPES = ["box", "cylinder", "extrude", "path", "mesh"];

/** An STL's triangles as a flat list of numbers, binary or text. */
export function readStl(buf) {
  const n = buf.length >= 84 ? buf.readUInt32LE(80) : -1;
  if (n >= 0 && buf.length === 84 + n * 50) {
    const out = new Float64Array(n * 9);
    for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) out[t * 9 + k] = buf.readFloatLE(84 + t * 50 + 12 + k * 4);
    return out;
  }
  const num = "([-+]?[\\d.]+(?:[eE][-+]?\\d+)?)";
  const found = [...buf.toString("utf8").matchAll(new RegExp(`vertex\\s+${num}\\s+${num}\\s+${num}`, "g"))];
  if (!found.length || found.length % 3) throw new Error("not an STL file");
  return Float64Array.from(found.flatMap((m) => [Number(m[1]), Number(m[2]), Number(m[3])]));
}

/** Points closer than `cell` become one; triangles that collapse go. */
function weld(tri, cell) {
  const at = new Map();
  const points = [];
  const index = [];
  for (let i = 0; i < tri.length; i += 9) {
    const ids = [0, 3, 6].map((k) => {
      const p = [tri[i + k], tri[i + k + 1], tri[i + k + 2]];
      const key = p.map((x) => Math.round(x / cell)).join();
      if (!at.has(key)) {
        at.set(key, points.length);
        points.push(p);
      }
      return at.get(key);
    });
    if (ids[0] !== ids[1] && ids[1] !== ids[2] && ids[0] !== ids[2]) index.push(...ids);
  }
  return { points, index };
}

/** A mesh of at most `budget` triangles: whole when it fits, else its detail is merged until it does. */
export function compact(tri, budget) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i++) {
    min[i % 3] = Math.min(min[i % 3], tri[i]);
    max[i % 3] = Math.max(max[i % 3], tri[i]);
  }
  const size = Math.max(...max.map((x, k) => x - min[k])) || 1;
  let cell = size / 60_000;
  let mesh = weld(tri, cell);
  const whole = mesh.index.length / 3;
  for (cell = size / 1000; mesh.index.length / 3 > budget || mesh.points.length > 65_535; cell *= 1.2)
    mesh = weld(tri, cell);
  const o = max.map((x, k) => (x + min[k]) / 2);
  const s = size / 2 / 32_767;
  const v = Int16Array.from(mesh.points.flatMap((p) => p.map((x, k) => Math.round((x - o[k]) / s))));
  const b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
  return { mesh: { v: b64(v), i: b64(Uint16Array.from(mesh.index)), s, o }, triangles: mesh.index.length / 3, whole };
}

/** What a guide gets wrong before anything is drawn: a view that names a part it does not have, two tabs alike. */
export function problems(guide) {
  const out = [];
  const parts = guide.parts ?? {};
  if (!guide.title) out.push("title is missing");
  if (!Object.keys(parts).length) out.push("parts is empty");
  if (!guide.views?.length) out.push("views is empty: each one is a tab");
  for (const [id, p] of Object.entries(parts))
    if (!p.stl && !SHAPES.some((k) => p[k])) out.push(`part ${id} has no stl, ${SHAPES.slice(0, -1).join(", ")}`);
  const seen = new Set();
  for (const v of guide.views ?? []) {
    if (!v.id || !v.label) out.push("every view needs id and label");
    if (seen.has(v.id)) out.push(`two views are called ${v.id}`);
    seen.add(v.id);
    const named = [...(v.show ?? []), ...(v.ghost ?? []), ...(v.focus ?? []), ...(v.labels ?? []).map((l) => l.part)];
    for (const id of named) if (!parts[id]) out.push(`view ${v.id} names the part ${id}, which does not exist`);
  }
  return out;
}

/** The page: the viewer with the guide inside, its meshes within the room an artifact has. */
export function buildGuide(guide, viewer, readFile) {
  const wrong = problems(guide);
  if (wrong.length) throw new Error(wrong.join("\n"));
  const stl = Object.entries(guide.parts)
    .filter(([, p]) => p.stl)
    .map(([id, p]) => [id, readStl(readFile(p.stl))]);
  const total = stl.reduce((n, [, t]) => n + t.length / 9, 0);
  const report = [];
  const page = (budget) => {
    report.length = 0;
    const parts = { ...guide.parts };
    for (const [id, tri] of stl) {
      const { stl: _, ...rest } = parts[id];
      const share = Math.max(200, Math.floor((budget * tri.length) / 9 / Math.max(total, 1)));
      const { mesh, triangles, whole } = compact(tri, share);
      parts[id] = { ...rest, mesh };
      report.push(`${id}: ${triangles} triangles${triangles < whole ? ` (simplified from ${whole})` : ""}`);
    }
    const json = JSON.stringify({ ...guide, parts }).replace(/</g, "\\u003c");
    const name = String(guide.title).replace(/[<>&]/g, "").slice(0, 120);
    return viewer
      .replace(/(<script type="application\/json" id="guide">).*?(<\/script>)/s, (_, a, b) => a + json + b)
      .replace(/<title>.*?<\/title>/, () => `<title>${name}</title>`);
  };
  let budget = 60_000;
  let html = page(budget);
  while (html.length > MAX_CHARS && budget > 1000) {
    budget = Math.floor(budget * 0.8);
    html = page(budget);
  }
  if (html.length > MAX_CHARS)
    throw new Error(`the page takes ${html.length} characters of ${MAX_CHARS}: use fewer parts`);
  return { html, report: [...report] };
}

function main([input, output]) {
  if (!input || !output) throw new Error("usage: node build-guide.mjs guide.json index.html");
  const from = path.dirname(path.resolve(input));
  const viewer = fs.readFileSync(path.join(import.meta.dirname, "..", "assets", "viewer.html"), "utf8");
  const guide = JSON.parse(fs.readFileSync(input, "utf8"));
  const { html, report } = buildGuide(guide, viewer, (f) => fs.readFileSync(path.resolve(from, f)));
  // Whole or not at all: a page open on it never reads half a file.
  const temp = `${output}.tmp`;
  fs.writeFileSync(temp, html);
  fs.renameSync(temp, output);
  console.log([...report, `${output}: ${html.length} characters, ${guide.views.length} tabs`].join("\n"));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
