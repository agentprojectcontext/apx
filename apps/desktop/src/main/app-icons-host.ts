// The panel asks for an artifact's icon outside APX; this side writes it with the system's own tools.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, ipcMain, nativeImage, shell, type WebContents } from "electron";
import { type AppIcons, createAppIcons } from "./app-icons.ts";

const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
/** The panel draws a 1024 px PNG; anything far bigger is not one of its icons. */
const MAX_IMAGE = 8 * 1024 * 1024;

/** Names of the apps in the usual folders, so an artifact can't take one of theirs. */
function macApps(home: string): Set<string> {
  const dirs = [
    "/Applications",
    "/Applications/Utilities",
    "/System/Applications",
    "/System/Applications/Utilities",
    path.join(home, "Applications"),
  ];
  const names = new Set<string>();
  for (const dir of dirs) {
    try {
      for (const f of fs.readdirSync(dir))
        if (f.endsWith(".app")) names.add(f.slice(0, -4).normalize("NFKC").toLowerCase());
    } catch {}
  }
  return names;
}

export function createAppIconsHost(
  isPanel: (sender: WebContents) => boolean,
  macShim?: import("./app-icons.ts").AppIconHost["macShim"],
): AppIcons {
  // The account's home as the shell sees it (HOME), so a test run keeps its icons in its own folder.
  const home = os.homedir();
  const icons = createAppIcons({
    platform: process.platform,
    home,
    dataDir: app.getPath("userData"),
    desktopDir: app.getPath("desktop"),
    startMenuDir: path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs"),
    // An AppImage runs from a mount that changes each time: its own file is what stays.
    launch: {
      exe: process.env.APPIMAGE ?? process.execPath,
      args: process.defaultApp ? [app.getAppPath()] : [],
    },
    bundleId: "dev.apx.desktop",
    macShim,
    png: (source, size) =>
      nativeImage.createFromBuffer(source).resize({ width: size, height: size, quality: "best" }).toPNG(),
    shortcut: (file, o) =>
      shell.writeShortcutLink(file, "create", {
        target: o.target,
        args: o.args,
        icon: o.icon,
        iconIndex: 0,
        description: o.description,
      }),
    registered: (bundle) => execFile(LSREGISTER, ["-f", bundle], () => {}),
    systemApps: () => (process.platform === "darwin" ? macApps(home) : new Set()),
  });

  ipcMain.handle("artifact:app-icons", (e) => (isPanel(e.sender) ? icons.list() : []));
  ipcMain.handle("artifact:add-app-icon", (e, id: unknown, title: unknown, image: unknown) => {
    if (!isPanel(e.sender) || typeof id !== "string" || typeof title !== "string") return null;
    if (typeof image !== "string" || !image.startsWith("data:image/png;base64,") || image.length > MAX_IMAGE)
      return null;
    const source = nativeImage.createFromDataURL(image);
    if (source.isEmpty()) return null;
    try {
      const made = icons.create(id, title, source.toPNG());
      // macOS: Finder opens on it, so the owner can drag it to the Dock.
      if (process.platform === "darwin") shell.showItemInFolder(made.place);
      return { name: made.name };
    } catch {
      return null;
    }
  });
  ipcMain.handle("artifact:remove-app-icon", (e, id: unknown) => {
    if (!isPanel(e.sender) || typeof id !== "string") return false;
    try {
      return icons.remove(id);
    } catch {
      return false;
    }
  });
  return icons;
}
