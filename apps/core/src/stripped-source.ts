// The core's TypeScript with its types already blanked, kept on disk by APX and handed to Node as plain JavaScript.
// Node's own compile cache does the same but holds every stripped file in memory for as long as the process lives.
// See HISTORY.md#stripped-source
import { createHash } from "node:crypto";
import fs from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** `file`'s JavaScript: from `dir` while the file is the one it was made from, else stripped now and kept there. */
export function strippedSource(dir: string, file: string, strip = stripTypeScriptTypes): string {
  const kept = path.join(dir, `${createHash("sha256").update(file).digest("hex")}.js`);
  // Its dates and size say whether it changed without reading it: what is read at start stays in an idle core's
  // memory. `ctime` moves even when a copy keeps the old date. Another Node may strip differently.
  const { size, mtimeMs, ctimeMs } = fs.statSync(file);
  const mark = Buffer.from(`//${process.version} ${size} ${mtimeMs} ${ctimeMs}\n`);
  try {
    const bytes = fs.readFileSync(kept);
    if (bytes.subarray(0, mark.length).equals(mark)) return bytes.toString("utf8", mark.length);
  } catch {}
  const code = strip(fs.readFileSync(file, "utf8"));
  const partial = `${kept}.${process.pid}`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    // Whole or not at all: another core starting now may read it.
    fs.writeFileSync(partial, Buffer.concat([mark, Buffer.from(code)]));
    fs.renameSync(partial, kept);
  } catch {
    // Only a cache: the next start strips it again.
    try {
      fs.rmSync(partial, { force: true });
    } catch {}
  }
  return code;
}

/** From here on, every TypeScript module loads through `dir`. Without a compile cache Node strips as it always does. */
export function keepStrippedSource(cacheDir = process.env.NODE_COMPILE_CACHE) {
  if (!cacheDir) return;
  const dir = path.join(cacheDir, "stripped");
  return registerHooks({
    load(url, context, next) {
      if (context.format !== "module-typescript" || !url.startsWith("file:")) return next(url, context);
      return { format: "module", source: strippedSource(dir, fileURLToPath(url)), shortCircuit: true };
    },
  });
}
