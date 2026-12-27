import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildGuide, compact, problems, readStl } from "./apx/apx-3d/scripts/build-guide.mjs";

const viewer = fs.readFileSync(new URL("./apx/apx-3d/assets/viewer.html", import.meta.url), "utf8");

/** A bumpy sheet of n × n squares as a binary STL. */
function sheet(n: number): Buffer {
  const at = (x: number, y: number) => [x, y, Math.sin(x) * Math.cos(y)];
  const triangles: number[][] = [];
  for (let x = 0; x < n; x++)
    for (let y = 0; y < n; y++) {
      triangles.push([...at(x, y), ...at(x + 1, y), ...at(x, y + 1)]);
      triangles.push([...at(x + 1, y), ...at(x + 1, y + 1), ...at(x, y + 1)]);
    }
  const buf = Buffer.alloc(84 + triangles.length * 50);
  buf.writeUInt32LE(triangles.length, 80);
  triangles.forEach((t, i) => {
    t.forEach((v, k) => {
      buf.writeFloatLE(v, 84 + i * 50 + 12 + k * 4);
    });
  });
  return buf;
}

const guide = {
  title: "Lamp </script><b>",
  parts: { arm: { name: "Arm", stl: "arm.stl" }, post: { name: "Post", box: { size: [1, 1, 9] } } },
  views: [{ id: "whole", label: "Whole", labels: [{ part: "arm" }] }],
};

test("an STL reads the same as binary and as text, and anything else is refused", () => {
  assert.equal(readStl(sheet(3)).length, 18 * 9);
  const text =
    "solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1e1 0 0\nvertex 0 -2.5 0\nendloop\nendfacet";
  assert.deepEqual([...readStl(Buffer.from(text))], [0, 0, 0, 10, 0, 0, 0, -2.5, 0]);
  assert.throws(() => readStl(Buffer.from("<html>")), /not an STL/);
});

test("a mesh that fits stays whole; one that does not is simplified under its budget", () => {
  const tri = readStl(sheet(20));
  const kept = compact(tri, 1000);
  assert.equal(kept.triangles, 800);
  const small = compact(tri, 300);
  assert.ok(small.triangles > 0 && small.triangles <= 300);
  assert.equal(small.whole, 800);
});

test("a guide says what is wrong with it before it is built", () => {
  assert.deepEqual(problems(guide), []);
  const wrong = problems({ ...guide, views: [...guide.views, { id: "whole", label: "Again", show: ["leg"] }] });
  assert.equal(wrong.length, 2);
  assert.match(wrong.join(), /two views are called whole.*part leg/);
});

test("the page fits what an artifact takes, however fine the parts, and its texts cannot end the data early", () => {
  const { html, report } = buildGuide(guide, viewer, () => sheet(180));
  assert.ok(html.length < 400_000, String(html.length));
  assert.match(report.join(), /simplified from 64800/);
  const data = /<script type="application\/json" id="guide">(.*?)<\/script>/s.exec(html)?.[1] ?? "";
  assert.equal(JSON.parse(data).title, guide.title);
  assert.match(html, /<title>Lamp \/scriptb<\/title>/);
});
