import { execFile as execFileCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { isInside, samePath } from "../../../core/src/paths.ts";
import { validateOrigin } from "./core-runtime.cjs";

const execFile = promisify(execFileCallback);
const here = dirname(fileURLToPath(import.meta.url));

export function bundleInfo(entry, host, hostEntry, profile, notificationName) {
  if (
    entry.title === "APX Shim Host" ||
    typeof entry.title !== "string" ||
    !entry.title.trim() ||
    entry.title !== entry.title.trim() ||
    entry.title.length > 64 ||
    entry.title.startsWith(".") ||
    /[\p{Cc}/\\:]/u.test(entry.title) ||
    !/^org\.apx\.shim\.prototype\.[a-z0-9-]+$/.test(entry.bundleId) ||
    ![host, hostEntry, profile].every(isAbsolute) ||
    !/^org\.apx\.shim\.prototype\.launch\.[a-z0-9-]{1,80}$/.test(notificationName)
  ) {
    throw new Error("Invalid isolated app configuration");
  }
  return {
    CFBundleIdentifier: entry.bundleId,
    CFBundleName: entry.title,
    CFBundleDisplayName: entry.title,
    CFBundleExecutable: entry.title,
    CFBundleIconFile: "app.icns",
    CFBundlePackageType: "APPL",
    CFBundleVersion: "1",
    CFBundleShortVersionString: "0.1.0",
    NSHighResolutionCapable: true,
    APXHostBundle: host,
    APXHostEntry: hostEntry,
    APXHostProfile: profile,
    APXShimNotification: notificationName,
  };
}

async function plist(path, value) {
  await writeFile(path, JSON.stringify(value));
  await execFile("plutil", ["-convert", "xml1", path]);
}

export async function copyHostBundle(source, destination) {
  await cp(source, destination, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
}

export async function install(config) {
  if (process.platform !== "darwin") throw new Error("The shim prototype requires macOS");
  for (const name of [
    "electron",
    "destination",
    "scratch",
    "preload",
    "profile",
    "log",
    "coreBundle",
    "coreHome",
    "seedCoreHome",
    "coreLog",
  ]) {
    if (!isAbsolute(config[name] || "")) throw new Error(`Expected an absolute ${name} path`);
  }
  if (
    !isInside(config.scratch, config.log) ||
    !isInside(config.scratch, config.profile) ||
    samePath(config.scratch, config.profile) ||
    !isInside(config.scratch, config.coreHome) ||
    samePath(config.scratch, config.coreHome) ||
    !isInside(config.scratch, config.coreLog)
  ) {
    throw new Error("The test log and a fresh profile must stay inside the private scratch folder");
  }
  if (
    !Array.isArray(config.apps) ||
    !config.apps.length ||
    config.apps.some(
      (entry) => !/^srf_[a-zA-Z0-9_-]+$/.test(entry.artifact) || !["notes", "board"].includes(entry.icon),
    )
  ) {
    throw new Error("Expected known artifacts with notes or board icons");
  }
  validateOrigin(config.origin);
  if (typeof config.token !== "string" || config.token.length < 32 || /\s/.test(config.token)) {
    throw new Error("The isolated core requires a private token");
  }
  const framework = join(config.electron, "Contents/Frameworks/Electron Framework.framework/Electron Framework");
  const { stdout } = await execFile("nm", ["-gU", framework], { maxBuffer: 16 * 1024 * 1024 });
  if (!stdout.includes("_ElectronAppShimMain")) throw new Error("The selected Electron has no app-shim entry point");
  await access(config.preload);
  await access(join(config.coreBundle, "build.json"));
  await access(join(config.coreBundle, "apps/core/src/main.ts"));
  await access(join(config.coreBundle, "apps/web/dist/index.html"));
  const seedHomeId = (await readFile(join(config.seedCoreHome, "home-id"), "utf8")).trim();
  if (!seedHomeId || seedHomeId !== config.seedCoreHomeId) throw new Error("The seed core identity does not match");
  const runtimeConfig = {
    origin: config.origin,
    token: config.token,
    profile: config.profile,
    log: config.log,
    coreHome: config.coreHome,
    coreLog: config.coreLog,
    apps: config.apps,
    coreEntry: join(config.scratch, "apx/apps/core/src/main.ts"),
    webDist: join(config.scratch, "apx/apps/web/dist"),
    preload: join(config.scratch, "panel-preload.cjs"),
    coreHomeId: randomUUID(),
    notificationName: `org.apx.shim.prototype.launch.${randomUUID()}`,
  };
  const host = join(config.scratch, "APX Shim Host.app");
  const hostEntry = join(config.scratch, "host.cjs");
  for (const entry of config.apps) bundleInfo(entry, host, hostEntry, config.profile, runtimeConfig.notificationName);
  if (
    new Set(config.apps.map((entry) => entry.bundleId)).size !== config.apps.length ||
    new Set(config.apps.map((entry) => entry.title)).size !== config.apps.length
  ) {
    throw new Error("Each prototype app must have a unique identity");
  }
  // A separate destination prevents replacing any existing installation.
  await mkdir(config.destination, { recursive: false });
  await mkdir(config.scratch, { recursive: false, mode: 0o700 });
  await mkdir(config.profile, { recursive: false, mode: 0o700 });
  await copyHostBundle(config.coreBundle, join(config.scratch, "apx"));
  await cp(config.preload, runtimeConfig.preload, { errorOnExist: true, force: false });
  await cp(config.seedCoreHome, config.coreHome, { recursive: true, errorOnExist: true, force: false });
  await writeFile(join(config.coreHome, "home-id"), `${runtimeConfig.coreHomeId}\n`, { mode: 0o600 });
  await execFile("clang", [
    "-fobjc-arc",
    "-fmodules",
    "-Wall",
    "-Wextra",
    "-Werror",
    "-framework",
    "AppKit",
    `-Wl,-rpath,${join(host, "Contents/Frameworks")}`,
    join(here, "loader.m"),
    "-o",
    join(config.scratch, "app-shim"),
  ]);
  await execFile("swiftc", [join(here, "icons.swift"), "-o", join(config.scratch, "make-icons")]);
  await copyHostBundle(config.electron, host);
  const infoPath = join(host, "Contents/Info.plist");
  const { stdout: infoJSON } = await execFile("plutil", ["-convert", "json", "-o", "-", infoPath]);
  await plist(infoPath, {
    ...JSON.parse(infoJSON),
    CFBundleIdentifier: "org.apx.shim.prototype.host",
    CFBundleName: "APX Shim Host",
    CFBundleDisplayName: "APX Shim Host",
    LSUIElement: true,
  });
  await cp(join(here, "host.cjs"), hostEntry);
  await cp(join(here, "core-runtime.cjs"), join(config.scratch, "core-runtime.cjs"));
  await cp(join(here, "host-policy.cjs"), join(config.scratch, "host-policy.cjs"));
  await cp(join(here, "host-lifecycle.cjs"), join(config.scratch, "host-lifecycle.cjs"));
  await writeFile(join(config.scratch, "prototype.json"), JSON.stringify(runtimeConfig), { mode: 0o600 });
  await execFile("codesign", ["--force", "--deep", "--sign", "-", "--preserve-metadata=entitlements", host]);
  const installed = [];
  for (const entry of config.apps) {
    const bundle = join(config.destination, `${entry.title}.app`);
    await mkdir(join(bundle, "Contents/MacOS"), { recursive: true });
    await mkdir(join(bundle, "Contents/Resources"));
    await cp(join(config.scratch, "app-shim"), join(bundle, "Contents/MacOS", entry.title));
    await plist(
      join(bundle, "Contents/Info.plist"),
      bundleInfo(entry, host, hostEntry, config.profile, runtimeConfig.notificationName),
    );
    const iconset = join(config.scratch, `${entry.bundleId}.iconset`);
    await mkdir(iconset);
    await execFile(join(config.scratch, "make-icons"), [iconset, entry.icon]);
    await execFile("iconutil", ["-c", "icns", iconset, "-o", join(bundle, "Contents/Resources/app.icns")]);
    await execFile("codesign", ["--force", "--sign", "-", bundle]);
    await execFile("codesign", ["--verify", "--strict", bundle]);
    installed.push(bundle);
  }
  return installed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error("Usage: node install.mjs <isolated-config.json>");
  const config = JSON.parse(await readFile(process.argv[2], "utf8"));
  process.stdout.write(`${JSON.stringify(await install(config), null, 2)}\n`);
}
