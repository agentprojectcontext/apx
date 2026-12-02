import assert from "node:assert/strict";
import { mkdir, readFile, readlink, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { assertPath, tempDir } from "../../../core/src/testkit/platform.ts";
import { copyHostBundle } from "./install.mjs";

const framework = "Contents/Frameworks/Acme.framework";
const fixture = "Versions/A/Resources/fixture";

async function writeBundle(source) {
  await mkdir(join(source, framework, "Versions/A/Resources"), { recursive: true });
  await writeFile(join(source, framework, fixture), "fixture framework");
}

test("framework copying makes an independent copy and never overwrites a host", async () => {
  const temp = tempDir();
  try {
    const source = join(temp.path, "source.app");
    const destination = join(temp.path, "host.app");
    await writeBundle(source);
    await copyHostBundle(source, destination);
    await writeFile(join(source, framework, fixture), "changed source");
    assert.equal(await readFile(join(destination, framework, fixture), "utf8"), "fixture framework");
    await assert.rejects(copyHostBundle(source, destination), { code: "ERR_FS_CP_EEXIST" });
    assert.equal(await readFile(join(destination, framework, fixture), "utf8"), "fixture framework");
  } finally {
    await temp.remove();
  }
});

// A macOS framework uses relative POSIX symlinks, not Windows junctions with absolute targets.
if (process.platform !== "win32") {
  test("framework copying preserves relative symlink targets and their contents", async () => {
    const temp = tempDir();
    try {
      const source = join(temp.path, "source.app");
      const destination = join(temp.path, "host.app");
      await writeBundle(source);
      const links = { "Versions/Current": "A", Resources: "Versions/Current/Resources" };
      for (const [link, target] of Object.entries(links)) {
        await symlink(target, join(source, framework, link));
      }
      await copyHostBundle(source, destination);
      for (const [link, target] of Object.entries(links)) {
        assertPath(await readlink(join(destination, framework, link)), target);
      }
      assert.equal(await readFile(join(destination, framework, "Resources/fixture"), "utf8"), "fixture framework");
    } finally {
      await temp.remove();
    }
  });
}
