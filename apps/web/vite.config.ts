import fs from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { COVERAGE_CHUNKS_FILE } from "../../scripts/coverage-maps.ts";
import { buildVersion } from "../../scripts/version.ts";

const core = process.env.APX_URL ?? "http://127.0.0.1:7440";

const coverageProvenance: Plugin = {
  name: "coverage-chunk-provenance",
  apply: "build",
  generateBundle(_options, bundle) {
    if (process.env.APX_TEST_COVERAGE !== "1") return;
    const chunks = Object.fromEntries(
      Object.values(bundle).flatMap((entry) => (entry.type === "chunk" ? [[entry.fileName, entry.moduleIds]] : [])),
    );
    this.emitFile({ type: "asset", fileName: COVERAGE_CHUNKS_FILE, source: JSON.stringify(chunks) });
  },
};

// A page still open on the previous build fetches its lazy parts by their old names: keep that build's chunks one more
// build, so a rebuild doesn't reload the panel under someone mid-work. Never in a packaged build (APX_VERSION).
function keepPreviousChunks(): Plugin {
  let out = "";
  const kept = new Map<string, Buffer>();
  const list = () => path.join(out, ".chunks.json");
  return {
    name: "keep-previous-chunks",
    apply: "build",
    configResolved(config) {
      out = path.resolve(config.root, config.build.outDir);
    },
    buildStart() {
      kept.clear();
      if (process.env.APX_VERSION || process.env.APX_TEST_COVERAGE === "1") return;
      let previous: string[] = [];
      try {
        previous = JSON.parse(fs.readFileSync(list(), "utf8")) as string[];
      } catch {
        return;
      }
      // The entry is found by its index-*.js name: only the newest one may be on disk.
      for (const file of previous)
        if (file.startsWith("assets/") && !/^assets\/index-/.test(file))
          try {
            kept.set(file, fs.readFileSync(path.join(out, file)));
          } catch {}
    },
    writeBundle(_options, bundle) {
      for (const [file, body] of kept) if (!(file in bundle)) fs.writeFileSync(path.join(out, file), body);
      fs.writeFileSync(list(), JSON.stringify(Object.keys(bundle)));
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, "VITE_");
  // Opt-in local builds only. Model assets are never part of the initial page or a release.
  const pack = "c2e03f26";
  const local = path.join(import.meta.dirname, "node_modules/.cache/apx-tiny", pack);
  const tiny = !process.env.APX_VERSION && !process.env.CI && fs.existsSync(path.join(local, "decoder.wasm"));
  const speechAssets: Plugin = {
    name: "local-dictation",
    apply: "build",
    generateBundle() {
      if (!tiny) return;
      for (const file of ["model.bin", "vad.bin", "decoder.wasm", "LICENSE-Apache.txt", "LICENSE-Silero.txt"]) {
        this.emitFile({
          type: "asset",
          fileName: `speech/${pack}/${file}`,
          source: fs.readFileSync(path.join(local, file)),
        });
      }
    },
  };
  return {
    plugins: [react(), coverageProvenance, keepPreviousChunks(), speechAssets],
    define: {
      "import.meta.env.VITE_LOCAL_SPEECH": JSON.stringify(tiny && mode === "production" ? `/speech/${pack}` : ""),
      // The build's own version when pnpm package names it (APX_VERSION), else the last tag and the commits past it.
      "import.meta.env.VITE_APX_VERSION": JSON.stringify(
        process.env.APX_VERSION ||
          buildVersion(
            JSON.parse(fs.readFileSync(new URL("../desktop/package.json", import.meta.url), "utf8")).version,
            import.meta.dirname,
          ),
      ),
      // "beta" while v2 is not yet the release people get by default (release.yml sets it).
      "import.meta.env.VITE_APX_CHANNEL": JSON.stringify(process.env.APX_CHANNEL ?? ""),
    },
    build: {
      sourcemap: process.env.APX_TEST_COVERAGE === "1",
      // Agent avatars stay files: fetched and cached as images, never inlined as base64 into the first script.
      assetsInlineLimit: (file) => (file.endsWith(".webp") ? false : undefined),
      // What the first page imports is one chunk: otherwise each module a lazy screen also uses becomes a small chunk
      // of its own, fetched and compressed apart (the perf budget's initial bundle). The rest of the data layer is one
      // chunk too, not a dozen tiny ones the screens fetch one by one.
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              // The panel updater identifies its entry through the shared index-*.js contract.
              { name: "index", tags: ["$initial"] },
              { name: "data", test: /apps\/web\/src\/data\//, minShareCount: 2 },
            ],
          },
        },
      },
    },
    server: {
      port: 7441,
      proxy:
        env.VITE_APX_INBOX_PREVIEW === "1"
          ? undefined
          : {
              "/rpc": core,
              "/health": core,
              // Published surfaces (surfaces.share → /a/<token>).
              "/a/": core,
              // The APX Kit, for pages opened outside a widget frame (inside one it is already inline).
              "/_apx/": core,
              "/ws": { target: core.replace(/^http/, "ws"), ws: true },
              // A voice call's audio, both ways.
              "/voice-call": { target: core.replace(/^http/, "ws"), ws: true },
            },
    },
  };
});
