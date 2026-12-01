// Bundles main (ESM) and the panel preload (CJS: sandboxed preloads cannot be ESM) into dist/.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { type BuildOptions, build } from "esbuild";
import { buildVersion } from "../../../scripts/version.ts";
import { prepareDesktopObserver } from "./prepare-computer-observer.ts";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "dist");
prepareDesktopObserver({ output: out, platform: process.platform, arch: process.arch, target: process.env.APX_TARGET });
fs.mkdirSync(out, { recursive: true });
if (process.platform === "darwin" && (!process.env.APX_TARGET || process.env.APX_TARGET.startsWith("mac-"))) {
  const arch = process.env.APX_TARGET?.endsWith("x64") ? "x86_64" : process.arch === "arm64" ? "arm64" : "x86_64";
  execFileSync(
    "/usr/bin/clang",
    [
      "-arch",
      arch,
      "-fobjc-arc",
      "-fmodules",
      "-Wall",
      "-Wextra",
      "-Werror",
      "-framework",
      "AppKit",
      path.join(root, "native/app-shim/loader.m"),
      "-o",
      path.join(out, "app-shim-loader"),
    ],
    { stdio: "inherit" },
  );
}

const common: BuildOptions = {
  bundle: true,
  platform: "node",
  target: "node22",
  external: ["electron"],
  sourcemap: true,
  logLevel: "warning",
  define: {
    APX_VERSION: JSON.stringify(
      buildVersion(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version, root),
    ),
  },
};
await build({
  ...common,
  entryPoints: [path.join(root, "src/main/main.ts")],
  outfile: path.join(out, "main.js"),
  format: "esm",
  banner: {
    js: 'import { createRequire as apxCreateRequire } from "node:module"; const require = apxCreateRequire(import.meta.url);',
  },
});
await build({
  ...common,
  entryPoints: [path.join(root, "src/panel/preload.ts")],
  outfile: path.join(out, "panel-preload.cjs"),
  format: "cjs",
});
// The menu-bar icon (a macOS template image: black on transparent, tinted by the system).
for (const f of fs.readdirSync(path.join(root, "assets"))) {
  if (/\.(png|svg)$/.test(f)) fs.copyFileSync(path.join(root, "assets", f), path.join(out, f));
}
console.log("built apps/desktop/dist");
