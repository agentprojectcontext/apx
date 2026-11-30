import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Regenerate from PyPI metadata; hashes identify published bytes, not reproducible upstream builds.
const root = path.resolve(import.meta.dirname, "../apps/core/src/voice");
const platforms = {
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "win32-x64": "x86_64-pc-windows-msvc",
};
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "voice-lock-"));
const metadata = new Map<string, Promise<{ urls: { packagetype: string; digests: { sha256: string } }[] }>>();
try {
  for (const profile of ["portable_mouth", "portable_ears", "portable"]) {
    for (const [system, target] of Object.entries(platforms)) {
      const output = path.join(temporary, "requirements.txt");
      try {
        execFileSync(
          "uv",
          [
            "pip",
            "compile",
            path.join(root, `${profile}.py`),
            "--python-version",
            "3.12.12",
            "--python-platform",
            target,
            "--only-binary",
            ":all:",
            "--default-index",
            "https://pypi.org/simple",
            "--no-config",
            "--no-header",
            "--no-annotate",
            "-o",
            output,
          ],
          { stdio: ["ignore", "ignore", "pipe"] },
        );
      } catch (error) {
        throw new Error(`Could not lock ${profile}/${system}`, { cause: error });
      }
      const lines = await Promise.all(
        fs
          .readFileSync(output, "utf8")
          .trim()
          .split("\n")
          .map(async (line) => {
            const match = /^([\w-]+)==([^ ;]+)(.*)$/.exec(line);
            if (!match) throw new Error(`Unexpected requirement: ${line}`);
            const [, name, version] = match;
            const key = `${name}/${version}`;
            let pending = metadata.get(key);
            if (!pending) {
              pending = fetch(`https://pypi.org/pypi/${key}/json`).then(async (response) => {
                if (!response.ok) throw new Error(`PyPI metadata: ${response.status}`);
                return response.json();
              });
              metadata.set(key, pending);
            }
            const data = await pending;
            const hashes = data.urls
              .filter((file) => file.packagetype === "bdist_wheel")
              .map((file) => file.digests.sha256)
              .sort();
            if (!hashes.length || hashes.some((hash) => !/^[a-f0-9]{64}$/.test(hash)))
              throw new Error(`No wheel hashes: ${key}`);
            return `${line} ${hashes.map((hash) => `--hash=sha256:${hash}`).join(" ")}`;
          }),
      );
      const dir = path.join(root, "locks");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, `${profile}-${system}.txt`),
        `# PyPI wheels only; Python 3.12.12. Regenerate: node scripts/lock-cpu-voice.ts\n${lines.join("\n")}\n`,
      );
    }
  }
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
