import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "../../../core/src/testkit/platform.ts";
import { createAppIcons } from "./app-icons.ts";
import { anchorShimLoader, createShimInstallation, hashShimFile } from "./app-shim-install.ts";

const marker = Buffer.from("APX_TRUSTED_SHIM_CONFIG_V2");
function executable() {
  const bytes = Buffer.alloc(9000);
  marker.copy(bytes, 128);
  return bytes;
}

test("the loader's signed configuration anchor is unique, bounded and not mutable through its plist", () => {
  const original = executable();
  const config = { APXShimABI: "2", APXHostProfile: "/work/profile", files: [{ sha256: "a".repeat(64) }] };
  const anchored = anchorShimLoader(original, config);
  assert.equal(original.readUInt32LE(160), 0);
  assert.deepEqual(JSON.parse(anchored.subarray(164, 164 + anchored.readUInt32LE(160)).toString()), config);
  assert.throws(() => anchorShimLoader(anchored, config), /already configured/);
  assert.throws(() => anchorShimLoader(Buffer.alloc(9000), config), /unique trust anchor/);
  const duplicate = executable();
  marker.copy(duplicate, 8500);
  assert.throws(() => anchorShimLoader(duplicate, config), /unique trust anchor/);
  assert.throws(() => anchorShimLoader(original, { value: "x".repeat(8192) }), /too large/);
});

test("reinstall rotates its native key, signing failure keeps the previous app, and removal revokes it", async () => {
  await using dir = tempDir("apx-shim-install-");
  const bundle = path.join(dir.path, "APX.app");
  const loader = path.join(dir.path, "loader");
  fs.writeFileSync(loader, executable());
  const binary = path.join(bundle, "Contents", "MacOS", "APX");
  fs.mkdirSync(path.dirname(binary), { recursive: true });
  fs.writeFileSync(binary, "host executable");
  for (const name of ["Mantle", "ReactiveObjC", "Squirrel", "Electron Framework"]) {
    const file = path.join(bundle, "Contents", "Frameworks", `${name}.framework`, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, name);
  }
  let fail = false;
  const revoked: string[] = [];
  const installation = createShimInstallation({
    dataDir: path.join(dir.path, "data"),
    bundle,
    executable: binary,
    entry: "",
    loader,
    notification: "fixture",
    env: {},
    createKey: (file) => {
      fs.writeFileSync(file, "a".repeat(64), { mode: 0o600, flag: "wx" });
      return true;
    },
    sign: () => {
      if (fail) throw new Error("Signing failed");
    },
    revokeKey: (file) => {
      assert.equal(fs.existsSync(file), true, "Cancel in-flight native authentication before removing the key");
      revoked.push(file);
    },
  });
  const icons = createAppIcons({
    platform: "darwin",
    home: dir.path,
    dataDir: path.join(dir.path, "data"),
    launch: { exe: binary, args: [] },
    bundleId: "dev.apx.desktop",
    png: () => Buffer.from("image"),
    macShim: installation.installer,
  });
  const made = icons.create("srf_notes", "Notes", Buffer.from("image"));
  const firstKey = icons.shimKey("srf_notes");
  assert.ok(firstKey && installation.validKeyPath(firstKey));
  assert.equal(fs.existsSync(firstKey), true);
  icons.create("srf_notes", "Notes", Buffer.from("image"));
  assert.equal(fs.existsSync(firstKey), false);
  const key = icons.shimKey("srf_notes");
  assert.ok(key);
  const contents = fs.readFileSync(path.join(made.place, "Contents", "MacOS", "launcher"));
  fail = true;
  assert.throws(() => icons.create("srf_notes", "Notes", Buffer.from("image")), /Signing failed/);
  assert.equal(fs.existsSync(key), true);
  assert.deepEqual(fs.readFileSync(path.join(made.place, "Contents", "MacOS", "launcher")), contents);
  assert.equal(fs.readdirSync(path.dirname(key)).length, 1);
  assert.equal(installation.validKeyPath(path.join(dir.path, "foreign")), false);
  assert.equal(icons.remove("srf_notes"), true);
  assert.equal(fs.existsSync(key), false);
  assert.equal(
    revoked.length,
    3,
    "Replacement, discarded failed installation and removal each revoke their own native generation",
  );
});

test("native component hashes reflect the actual bytes and detect a substituted file", async () => {
  await using dir = tempDir("apx-shim-hash-");
  const file = path.join(dir.path, "component");
  fs.writeFileSync(file, "trusted component");
  const expected = hashShimFile(file);
  assert.equal(hashShimFile(file).sha256, expected.sha256);
  fs.writeFileSync(file, "replaced component");
  assert.notEqual(hashShimFile(file).sha256, expected.sha256);
  assert.throws(() => hashShimFile(dir.path), /Expected an APX component file/);
});
