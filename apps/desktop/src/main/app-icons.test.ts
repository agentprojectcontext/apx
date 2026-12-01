import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { removeDir, tempDir } from "../../../core/src/testkit/platform.ts";
import {
  appLink,
  artifactAppLink,
  createAppIcons,
  FOLDER,
  icns,
  ico,
  launcherName,
  linuxDesktopEntry,
  macInfoPlist,
  macLauncher,
} from "./app-icons.ts";

// A stand-in PNG per size: the tests check where each lands, not how it was scaled.
const png = (_source: Buffer, size: number) => Buffer.from(`png${size}`);

test("only apx://app/<id> with a plain id opens an artifact; other APX links and tricks are not one", () => {
  assert.equal(artifactAppLink(appLink("srf_Ab-1")), "srf_Ab-1");
  for (const value of [
    "apx://artifact/abcdefgh",
    "apx://account/signed-in",
    "apx://app/",
    "apx://app/a/b",
    "apx://app/a?x=1",
    "apx://app/a#x",
    "apx://user@app/a",
    "https://app/a",
    "apx://app/a%20b",
    `apx://app/${"a".repeat(65)}`,
    "--apx-adopt-local",
  ])
    assert.equal(artifactAppLink(value), undefined, value);
});

test("a launcher's name is the title made safe, never an installed app's, and numbered when taken", () => {
  const none = () => false;
  assert.equal(launcherName("  Pantry / stock: list  ", none), "Pantry - stock- list");
  assert.equal(launcherName("..hidden.app", none), "hidden");
  assert.equal(launcherName("\u0007\n", none), "APX app");
  assert.equal(launcherName("x".repeat(90), none).length, 60);
  assert.equal(launcherName("Safari", none, new Set(["safari"])), "Safari (APX)");
  const taken = new Set(["Pantry", "Pantry 2"]);
  assert.equal(
    launcherName("Pantry", (n) => taken.has(n)),
    "Pantry 3",
  );
});

test("icns and ico hold every size as a PNG entry with correct lengths and offsets", () => {
  const sizes: number[] = [];
  const mac = icns((s) => {
    sizes.push(s);
    return Buffer.from(`png${s}`);
  });
  assert.equal(mac.toString("latin1", 0, 4), "icns");
  assert.equal(mac.readUInt32BE(4), mac.length);
  const types: string[] = [];
  for (let at = 8; at < mac.length; at += mac.readUInt32BE(at + 4)) {
    const type = mac.toString("latin1", at, at + 4);
    types.push(type);
    if (type === "ic10") assert.equal(mac.toString("latin1", at + 8, mac.readUInt32BE(at + 4) + at), "png1024");
  }
  assert.ok(types.includes("ic10") && types.includes("ic07") && types.includes("icp4"));
  assert.equal(new Set(sizes).size, sizes.length, "each size is drawn once");

  const win = ico((s) => Buffer.from(`png${s}`), [16, 256]);
  assert.equal(win.readUInt16LE(2), 1);
  assert.equal(win.readUInt16LE(4), 2);
  assert.equal(win.readUInt8(6 + 16), 0, "256 px is written as 0");
  const second = { size: win.readUInt32LE(6 + 16 + 8), offset: win.readUInt32LE(6 + 16 + 12) };
  assert.equal(win.toString("latin1", second.offset, second.offset + second.size), "png256");
});

test("the macOS launcher only opens the artifact's link, and its plist escapes the name", () => {
  assert.equal(macLauncher("srf_1"), '#!/bin/sh\nexec /usr/bin/open "apx://app/srf_1"\n');
  assert.throws(() => macLauncher('a"; rm -rf ~; "'));
  const plist = macInfoPlist({ id: "srf_1", name: "Tom & <Jerry>", bundleId: "dev.apx.desktop" });
  assert.match(plist, /<string>Tom &amp; &lt;Jerry&gt;<\/string>/);
  assert.match(plist, /<string>dev\.apx\.desktop\.app\.srf-1<\/string>/);
  assert.match(plist, /<key>LSUIElement<\/key>\n {2}<true\/>/);
});

test("a Linux entry quotes paths with spaces and keeps the name on one line", () => {
  const entry = linuxDesktopEntry({
    id: "srf_1",
    name: "Pantry\nlist",
    exec: ["/opt/My APX/apx", "/work/app $HOME"],
    icon: "/data/srf_1.png",
  });
  assert.match(entry, /^Name=Pantry list$/m);
  assert.match(entry, /^Exec="\/opt\/My APX\/apx" "\/work\/app \\\$HOME" apx:\/\/app\/srf_1$/m);
});

test("on macOS an icon is an app in Applications › APX Apps, made again in place and removed with its entry", async () => {
  await using dir = tempDir("apx-app-icons-");
  const home = path.join(dir.path, "home");
  const registered: string[] = [];
  const icons = createAppIcons({
    platform: "darwin",
    home,
    dataDir: path.join(dir.path, "data"),
    launch: { exe: "/x", args: [] },
    bundleId: "dev.apx.desktop",
    png,
    registered: (b) => registered.push(b),
    systemApps: () => new Set(["notes"]),
  });
  const made = icons.create("srf_1", "Notes", Buffer.from("src"));
  const bundle = path.join(home, "Applications", FOLDER, "Notes (APX).app");
  assert.deepEqual(made, { name: "Notes (APX)", place: bundle });
  assert.deepEqual(registered, [bundle]);
  const launcher = path.join(bundle, "Contents", "MacOS", "launcher");
  assert.equal(fs.readFileSync(launcher, "utf8"), macLauncher("srf_1"));
  if (process.platform !== "win32") assert.equal(fs.statSync(launcher).mode & 0o111, 0o111);
  assert.equal(
    fs.readFileSync(path.join(bundle, "Contents", "Resources", "app.icns")).toString("latin1", 0, 4),
    "icns",
  );
  assert.equal(fs.readdirSync(path.join(home, "Applications", FOLDER)).length, 1, "no staging folder is left");

  // Made again after a rename: the old app goes, the new name comes.
  icons.create("srf_1", "Pantry", Buffer.from("src"));
  assert.equal(fs.existsSync(bundle), false);
  assert.deepEqual(icons.list(), [{ id: "srf_1", name: "Pantry" }]);
  assert.equal(icons.windowIcon("srf_1"), undefined, "macOS windows keep APX's icon");

  // The owner threw the app away by hand: it is no longer listed.
  icons.create("srf_2", "Recipes", Buffer.from("src"));
  await removeDir(path.join(home, "Applications", FOLDER, "Recipes.app"));
  assert.deepEqual(icons.list(), [{ id: "srf_1", name: "Pantry" }]);

  assert.equal(icons.remove("srf_1"), true);
  assert.equal(icons.remove("srf_1"), false);
  assert.deepEqual(fs.readdirSync(path.join(home, "Applications", FOLDER)), []);
  assert.throws(() => icons.create("../x", "Bad", Buffer.from("src")));
});

test("native app installation upgrades an existing launcher and preserves it if signing fails", async () => {
  await using dir = tempDir("apx-native-app-");
  let fail = false;
  const host = {
    platform: "darwin" as const,
    home: dir.path,
    dataDir: path.join(dir.path, "data"),
    launch: { exe: "/x", args: [] },
    bundleId: "dev.apx.desktop",
    png,
    macShim: undefined as import("./app-icons.ts").AppIconHost["macShim"],
  };
  const icons = createAppIcons(host);
  const first = icons.create("srf_1", "Notes", Buffer.from("src"));
  const executable = path.join(first.place, "Contents", "MacOS", "launcher");
  const original = fs.readFileSync(executable);
  host.macShim = {
    info: () => ({ APXShimIdentity: "dev.apx.app.notes", APXHostBundle: "/work/APX & Apps.app" }),
    prepare: (stage) => {
      if (fail) throw new Error("Signing failed");
      fs.writeFileSync(path.join(stage, "Contents", "MacOS", "launcher"), "native loader");
    },
  };
  fail = true;
  assert.throws(() => icons.create("srf_1", "Notes", Buffer.from("src")), /Signing failed/);
  assert.deepEqual(fs.readFileSync(executable), original);
  assert.deepEqual(icons.list(), [{ id: "srf_1", name: "Notes" }]);
  assert.deepEqual(fs.readdirSync(path.dirname(first.place)), ["Notes.app"]);
  fail = false;
  const upgraded = icons.create("srf_1", "Notes", Buffer.from("src"));
  assert.equal(upgraded.place, first.place);
  assert.equal(fs.readFileSync(executable, "utf8"), "native loader");
  const plist = fs.readFileSync(path.join(first.place, "Contents", "Info.plist"), "utf8");
  assert.doesNotMatch(plist, /LSUIElement/);
  assert.match(plist, /dev.apx.app.notes/);
  assert.match(plist, /APX &amp; Apps.app/);
  assert.deepEqual(fs.readdirSync(path.dirname(first.place)), ["Notes.app"]);
  assert.equal(icons.remove("srf_1"), true);
  assert.deepEqual(icons.list(), []);
});

test("on Windows an icon is two shortcuts to APX with the link, and its window gets the image", async () => {
  await using dir = tempDir("apx-app-icons-");
  const desktop = path.join(dir.path, "Desktop");
  const start = path.join(dir.path, "Programs");
  fs.mkdirSync(desktop);
  const shortcuts: { file: string; target: string; args: string }[] = [];
  const icons = createAppIcons({
    platform: "win32",
    home: dir.path,
    dataDir: path.join(dir.path, "data"),
    desktopDir: desktop,
    startMenuDir: start,
    launch: { exe: "C:\\APX\\APX.exe", args: [] },
    bundleId: "dev.apx.desktop",
    png,
    shortcut: (file, o) => {
      fs.writeFileSync(file, "lnk");
      shortcuts.push({ file, target: o.target, args: o.args });
      return true;
    },
  });
  const made = icons.create("srf_1", "Pantry", Buffer.from("src"));
  assert.equal(made.place, path.join(desktop, "Pantry.lnk"));
  assert.deepEqual(
    shortcuts.map((s) => [s.file, s.target, s.args]),
    [
      [path.join(desktop, "Pantry.lnk"), "C:\\APX\\APX.exe", "apx://app/srf_1"],
      [path.join(start, FOLDER, "Pantry.lnk"), "C:\\APX\\APX.exe", "apx://app/srf_1"],
    ],
  );
  assert.equal(icons.windowIcon("srf_1"), path.join(dir.path, "data", "app-icons", "srf_1.png"));
  icons.remove("srf_1");
  assert.deepEqual(fs.readdirSync(desktop), []);
  assert.equal(icons.windowIcon("srf_1"), undefined);
});

test("on Linux an icon is a desktop entry in the app menu that starts this APX with the link", async () => {
  await using dir = tempDir("apx-app-icons-");
  const icons = createAppIcons({
    platform: "linux",
    home: dir.path,
    dataDir: path.join(dir.path, "data"),
    launch: { exe: "/opt/APX/apx", args: ["/work/apx"] },
    bundleId: "dev.apx.desktop",
    png,
  });
  const made = icons.create("srf_1", "Pantry", Buffer.from("src"));
  const file = path.join(dir.path, ".local", "share", "applications", "apx-app-srf_1.desktop");
  assert.equal(made.place, file);
  assert.match(fs.readFileSync(file, "utf8"), /^Exec=\/opt\/APX\/apx \/work\/apx apx:\/\/app\/srf_1$/m);
  icons.remove("srf_1");
  assert.equal(fs.existsSync(file), false);
});

test("a tampered list never makes APX remove files outside its own folders", async () => {
  await using dir = tempDir("apx-app-icons-");
  const data = path.join(dir.path, "data");
  const keep = path.join(dir.path, "keep.txt");
  fs.writeFileSync(keep, "mine");
  fs.mkdirSync(data);
  fs.writeFileSync(
    path.join(data, "app-icons.json"),
    JSON.stringify({ icons: { srf_1: { name: "x", files: [path.join(dir.path, "home"), keep] } } }),
  );
  const icons = createAppIcons({
    platform: "darwin",
    home: path.join(dir.path, "home"),
    dataDir: data,
    launch: { exe: "/x", args: [] },
    bundleId: "dev.apx.desktop",
    png,
  });
  assert.equal(icons.remove("srf_1"), true);
  assert.equal(fs.readFileSync(keep, "utf8"), "mine");
});
