// An artifact with an icon of its own outside APX: a small app in Applications › APX Apps (macOS), shortcuts on the
// desktop and in Start (Windows), an entry in the app menu (Linux). Each opens apx://app/<id>, which shows the
// artifact alone in its window. Electron-free so it is tested as is; main.ts hands it the image and shortcut tools.
// See rules/DECISIONS.md#d-296.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const REGISTRY = "app-icons.json";
export const FOLDER = "APX Apps";

export function appLink(id: string): string {
  return `apx://app/${id}`;
}

/** The artifact an apx://app/<id> link opens; anything else (a public copy, the account return) is not one. */
export function artifactAppLink(value: string): string | undefined {
  const url = URL.parse(value);
  if (url?.protocol !== "apx:" || url.hostname !== "app") return undefined;
  if (url.username || url.password || url.port || url.search || url.hash) return undefined;
  const id = url.pathname.slice(1);
  return ID.test(id) ? id : undefined;
}

/**
 * A file name from the artifact's title: no path or reserved characters, never an installed app's own name (an
 * artifact titled "Safari" gets "Safari (APX)"), and "Name 2" when the name is already taken.
 */
export function launcherName(title: string, taken: (name: string) => boolean, systemApps = new Set<string>()): string {
  let base =
    title
      .normalize("NFC")
      .replace(/\p{Cc}/gu, "")
      .replace(/[/\\:*?"<>|]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[.\s]+/, "")
      .replace(/(?:\.app|[.\s])+$/i, "")
      .slice(0, 60)
      .trim() || "APX app";
  if (systemApps.has(base.normalize("NFKC").toLowerCase())) base = `${base} (APX)`;
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!taken(name)) return name;
  }
  return `${base} ${randomBytes(3).toString("hex")}`;
}

// ICNS element types that hold PNG data, by pixel size (Apple's icon family format).
const ICNS_TYPES: [string, number][] = [
  ["icp4", 16],
  ["icp5", 32],
  ["ic11", 32],
  ["ic12", 64],
  ["ic07", 128],
  ["ic13", 256],
  ["ic08", 256],
  ["ic14", 512],
  ["ic09", 512],
  ["ic10", 1024],
];

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([head, data]);
}

/** A macOS .icns of PNG entries; `png(size)` gives the image at that size. */
export function icns(png: (size: number) => Buffer): Buffer {
  const cache = new Map<number, Buffer>();
  const at = (size: number) => {
    const image = cache.get(size) ?? png(size);
    cache.set(size, image);
    return image;
  };
  const body = Buffer.concat(ICNS_TYPES.map(([type, size]) => chunk(type, at(size))));
  return chunk("icns", body);
}

/** A Windows .ico of PNG entries (Vista and later read them). */
export function ico(png: (size: number) => Buffer, sizes = [16, 24, 32, 48, 64, 128, 256]): Buffer {
  const images = sizes.map((size) => ({ size, data: png(size) }));
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, at);
    head.writeUInt8(size >= 256 ? 0 : size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.data)]);
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The launcher app's Info.plist: no Dock tile of its own (it only hands the link to APX and ends). */
export function macInfoPlist(o: { id: string; name: string; bundleId: string; shim?: Record<string, string> }): string {
  const entries: [string, string][] = [
    ["CFBundleExecutable", "<string>launcher</string>"],
    [
      "CFBundleIdentifier",
      `<string>${xml(o.shim?.APXShimIdentity ?? `${o.bundleId}.app.${o.id.replace(/_/g, "-")}`)}</string>`,
    ],
    ["CFBundleName", `<string>${xml(o.name)}</string>`],
    ["CFBundleDisplayName", `<string>${xml(o.name)}</string>`],
    ["CFBundleIconFile", "<string>app</string>"],
    ["CFBundlePackageType", "<string>APPL</string>"],
    ["CFBundleInfoDictionaryVersion", "<string>6.0</string>"],
    ["CFBundleShortVersionString", "<string>1.0</string>"],
    ["CFBundleVersion", "<string>1</string>"],
    ["LSMinimumSystemVersion", "<string>11.0</string>"],
    ...(o.shim ? [] : ([["LSUIElement", "<true/>"]] as [string, string][])),
    ...Object.entries(o.shim ?? {}).map(([key, value]): [string, string] => [key, `<string>${xml(value)}</string>`]),
    ["NSHighResolutionCapable", "<true/>"],
    ["APXArtifact", `<string>${xml(o.id)}</string>`],
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    ...entries.map(([k, v]) => `  <key>${k}</key>\n  ${v}`),
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/** The launcher itself: the system hands the link to whichever APX is installed. The id is checked, so safe to quote. */
export function macLauncher(id: string): string {
  if (!ID.test(id)) throw new Error("bad artifact id");
  return `#!/bin/sh\nexec /usr/bin/open "${appLink(id)}"\n`;
}

/** Quotes one argument of a desktop entry's Exec line (Desktop Entry Specification). */
function execArg(arg: string): string {
  return /^[A-Za-z0-9_./:@=+-]+$/.test(arg) ? arg : `"${arg.replace(/[\\"`$]/g, (c) => `\\${c}`)}"`;
}

export function linuxDesktopEntry(o: { id: string; name: string; exec: string[]; icon: string }): string {
  const name = o.name.replace(/[\r\n]+/g, " ");
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${name}`,
    `Exec=${[...o.exec, appLink(o.id)].map(execArg).join(" ")}`,
    `Icon=${o.icon}`,
    "Terminal=false",
    "Categories=Utility;",
    `X-APX-Artifact=${o.id}`,
    "",
  ].join("\n");
}

export type AppIconHost = {
  platform: NodeJS.Platform;
  home: string;
  /** APX's own data folder: the list of icons made, and the icon images Windows and Linux point at. */
  dataDir: string;
  /** Windows: the desktop and the Start menu's Programs folder. */
  desktopDir?: string;
  startMenuDir?: string;
  /** How to start this APX with an argument (Windows, Linux). */
  launch: { exe: string; args: string[] };
  /** macOS bundle id prefix (the app's own). */
  bundleId: string;
  /** The source image as a PNG of `size` pixels. */
  png: (source: Buffer, size: number) => Buffer;
  /** Windows: writes a .lnk; false when it could not. */
  shortcut?: (file: string, o: { target: string; args: string; icon: string; description: string }) => boolean;
  /** macOS: tells Launch Services of the new bundle, so Finder and Spotlight show its icon now. */
  registered?: (bundle: string) => void;
  /** Lower-case names of the apps installed on this computer. */
  systemApps?: () => Set<string>;
  /** A capable macOS host supplies the native executable and its installation-bound configuration. */
  macShim?: {
    info: (id: string) => Record<string, string>;
    prepare: (stage: string, artifact: string) => void;
    revoke?: (key: string) => void;
    discard?: (artifact: string) => void;
  };
};

type Entry = { name: string; files: string[]; shimKey?: string };
type Registry = { icons: Record<string, Entry> };

export type Made = { name: string /** The file to show the owner (the app, the shortcut). */; place: string };

export function createAppIcons(host: AppIconHost) {
  const registryFile = path.join(host.dataDir, REGISTRY);
  const imagesDir = path.join(host.dataDir, "app-icons");
  const macDir = path.join(host.home, "Applications", FOLDER);
  const linuxDir = path.join(host.home, ".local", "share", "applications");
  const winStart = host.startMenuDir ? path.join(host.startMenuDir, FOLDER) : undefined;
  // Only files APX made in these folders are ever removed.
  const owned = [
    macDir,
    linuxDir,
    imagesDir,
    ...(host.desktopDir ? [host.desktopDir] : []),
    ...(winStart ? [winStart] : []),
  ];
  const inside = (file: string) =>
    owned.some((dir) => {
      const rel = path.relative(dir, file);
      return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
    });

  const read = (): Registry => {
    try {
      const parsed = JSON.parse(fs.readFileSync(registryFile, "utf8")) as Registry;
      return parsed && typeof parsed.icons === "object" && parsed.icons ? parsed : { icons: {} };
    } catch {
      return { icons: {} };
    }
  };
  const write = (r: Registry) => {
    fs.mkdirSync(host.dataDir, { recursive: true });
    const tmp = `${registryFile}.${randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(r, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, registryFile);
  };
  const removeFiles = (entry: Entry) => {
    for (const file of entry.files) if (inside(file)) fs.rmSync(file, { recursive: true, force: true });
  };

  const makeMac = (id: string, title: string, source: Buffer): { entry: Entry; place: string } => {
    fs.mkdirSync(macDir, { recursive: true });
    const name = launcherName(title, (n) => fs.existsSync(path.join(macDir, `${n}.app`)), host.systemApps?.());
    const stage = path.join(macDir, `.${randomBytes(6).toString("hex")}.staging`);
    try {
      fs.mkdirSync(path.join(stage, "Contents", "MacOS"), { recursive: true });
      fs.mkdirSync(path.join(stage, "Contents", "Resources"), { recursive: true });
      const shim = host.macShim?.info(id);
      fs.writeFileSync(
        path.join(stage, "Contents", "Info.plist"),
        macInfoPlist({ id, name, bundleId: host.bundleId, shim }),
      );
      fs.writeFileSync(path.join(stage, "Contents", "PkgInfo"), "APPL????");
      fs.writeFileSync(path.join(stage, "Contents", "MacOS", "launcher"), macLauncher(id), { mode: 0o755 });
      fs.writeFileSync(
        path.join(stage, "Contents", "Resources", "app.icns"),
        icns((s) => host.png(source, s)),
      );
      host.macShim?.prepare(stage, id);
      const bundle = path.join(macDir, `${name}.app`);
      fs.renameSync(stage, bundle);
      host.registered?.(bundle);
      return { entry: { name, files: [bundle], shimKey: shim?.APXShimKeyFile }, place: bundle };
    } catch (e) {
      fs.rmSync(stage, { recursive: true, force: true });
      throw e;
    }
  };

  const makeWindows = (id: string, title: string, source: Buffer): { entry: Entry; place: string } => {
    if (!host.shortcut || !host.desktopDir || !winStart) throw new Error("no shortcut support");
    fs.mkdirSync(imagesDir, { recursive: true });
    fs.mkdirSync(winStart, { recursive: true });
    const icon = path.join(imagesDir, `${id}.ico`);
    fs.writeFileSync(
      icon,
      ico((s) => host.png(source, s)),
    );
    const png = path.join(imagesDir, `${id}.png`);
    fs.writeFileSync(png, host.png(source, 256));
    const dirs = [host.desktopDir, winStart];
    const name = launcherName(title, (n) => dirs.some((d) => fs.existsSync(path.join(d, `${n}.lnk`))));
    const args = [...host.launch.args.map((a) => `"${a}"`), appLink(id)].join(" ");
    const links = dirs
      .map((dir) => path.join(dir, `${name}.lnk`))
      .filter((file) => host.shortcut?.(file, { target: host.launch.exe, args, icon, description: name }));
    const [place] = links;
    if (!place) throw new Error("no shortcut was written");
    // The first file is what tells whether the owner still has the icon.
    return { entry: { name, files: [...links, icon, png] }, place };
  };

  const makeLinux = (id: string, title: string, source: Buffer): { entry: Entry; place: string } => {
    fs.mkdirSync(imagesDir, { recursive: true });
    fs.mkdirSync(linuxDir, { recursive: true });
    const icon = path.join(imagesDir, `${id}.png`);
    fs.writeFileSync(icon, host.png(source, 256));
    const name = launcherName(title, () => false);
    const file = path.join(linuxDir, `apx-app-${id}.desktop`);
    fs.writeFileSync(file, linuxDesktopEntry({ id, name, exec: [host.launch.exe, ...host.launch.args], icon }), {
      mode: 0o755,
    });
    return { entry: { name, files: [file, icon] }, place: file };
  };

  return {
    /** Artifacts with an icon, with the name it shows; an icon the owner deleted by hand is dropped. */
    list(): { id: string; name: string }[] {
      const r = read();
      let changed = false;
      for (const [id, entry] of Object.entries(r.icons)) {
        if (entry.files[0] && fs.existsSync(entry.files[0])) continue;
        removeFiles(entry);
        if (entry.shimKey) host.macShim?.revoke?.(entry.shimKey);
        delete r.icons[id];
        changed = true;
      }
      if (changed) write(r);
      return Object.entries(r.icons).map(([id, e]) => ({ id, name: e.name }));
    },
    /** Makes (or makes again, with the current title and image) the artifact's icon. */
    create(id: string, title: string, source: Buffer): Made {
      if (!ID.test(id)) throw new Error("bad artifact id");
      const r = read();
      const old = r.icons[id];
      const backups: [string, string][] = [];
      let made: { entry: Entry; place: string } | undefined;
      try {
        if (old && host.platform === "darwin") {
          for (const file of old.files) {
            if (!inside(file) || !fs.existsSync(file)) continue;
            const backup = path.join(path.dirname(file), `.${randomBytes(12).toString("hex")}.previous`);
            fs.renameSync(file, backup);
            backups.push([file, backup]);
          }
        } else if (old) removeFiles(old);
        made =
          host.platform === "darwin"
            ? makeMac(id, title, source)
            : host.platform === "win32"
              ? makeWindows(id, title, source)
              : makeLinux(id, title, source);
        r.icons[id] = made.entry;
        write(r);
      } catch (error) {
        if (made) {
          removeFiles(made.entry);
          if (made.entry.shimKey) host.macShim?.revoke?.(made.entry.shimKey);
        }
        host.macShim?.discard?.(id);
        for (const [file, backup] of backups) fs.renameSync(backup, file);
        throw error;
      }
      if (old?.shimKey) host.macShim?.revoke?.(old.shimKey);
      for (const [, backup] of backups) fs.rmSync(backup, { recursive: true, force: true });
      return { name: made.entry.name, place: made.place };
    },
    remove(id: string): boolean {
      const r = read();
      const entry = r.icons[id];
      if (!entry) return false;
      removeFiles(entry);
      delete r.icons[id];
      write(r);
      if (entry.shimKey) host.macShim?.revoke?.(entry.shimKey);
      return true;
    },
    shimKey(id: string): string | undefined {
      if (!ID.test(id)) return undefined;
      return read().icons[id]?.shimKey;
    },
    /** The image an artifact window shows as its own (Windows, Linux), when it has an icon. */
    windowIcon(id: string): string | undefined {
      if (!ID.test(id) || host.platform === "darwin") return undefined;
      const png = path.join(imagesDir, `${id}.png`);
      return read().icons[id] && fs.existsSync(png) ? png : undefined;
    },
  };
}

export type AppIcons = ReturnType<typeof createAppIcons>;
