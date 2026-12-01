import assert from "node:assert/strict";
import { mkdir, readFile, readlink, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { assertPath, tempDir } from "../../../core/src/testkit/platform.ts";
import { copyHostBundle } from "./install.mjs";

test("framework copying preserves symlink targets and never overwrites a host", async () => {
  const temp = tempDir();
  try {
    const source = join(temp.path, "source.app");
    const destination = join(temp.path, "host.app");
    const framework = "Contents/Frameworks/Acme.framework";
    await mkdir(join(source, framework, "Versions/A/Resources"), { recursive: true });
    await writeFile(join(source, framework, "Versions/A/Resources/fixture"), "fixture framework");
    await symlink("A", join(source, framework, "Versions/Current"), "junction");
    await symlink("Versions/Current/Resources", join(source, framework, "Resources"), "junction");
    await copyHostBundle(source, destination);
    for (const link of ["Versions/Current", "Resources"]) {
      assertPath(await readlink(join(destination, framework, link)), await readlink(join(source, framework, link)));
    }
    await writeFile(join(source, framework, "Versions/A/Resources/fixture"), "changed source");
    assert.equal(
      await readFile(join(destination, framework, "Versions/A/Resources/fixture"), "utf8"),
      "fixture framework",
    );
    await assert.rejects(copyHostBundle(source, destination), { code: "ERR_FS_CP_EEXIST" });
  } finally {
    await temp.remove();
  }
});
