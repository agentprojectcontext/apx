import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { app, type WebContents, WebContentsView } from "electron";
import { samePath } from "../../../core/src/paths.ts";
import type { AppIcons } from "./app-icons.ts";
import { createShimInstallation } from "./app-shim-install.ts";
import { SHIM_ABI, sameShimDocument, shimIdentity } from "./app-shim-policy.ts";
import { shimArguments } from "./app-shim-start.ts";

type NativeShims = {
  getVerifiedAppShimABI(): number;
  createAppShimKey(file: string): boolean;
  prepareVerifiedAppShim(channel: string, id: string, file: string, proof: string): boolean;
  revokeAppShimKey(file: string): void;
  validateAppShimLaunch(id: string, channel: string, proof: string, file: string): boolean;
  listenAppShimLaunches(name: string): void;
  connectVerifiedAppShim(channel: string, id: string, file: string, proof: string): boolean;
  attachAppShimView(id: string, view: WebContentsView, title: string): boolean;
  closeAppShim(id: string): void;
  focusAppShim(id: string): void;
  on(event: string, listener: (event: unknown, id: string, channel: string, proof: string) => void): void;
};
type Launch = { channel: string; proof: string; artifact: string; title: string; file: string };
type Page = { view: WebContentsView; url: string; artifact: string; file: string };

function createPage(dist: string, base: string, launch: Launch): Page {
  const url = new URL(base);
  url.search = new URLSearchParams({ artifact: launch.artifact }).toString();
  const view = new WebContentsView({
    webPreferences: {
      partition: "persist:apx-ui",
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(dist, "panel-preload.cjs"),
    },
  });
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  view.webContents.on("will-navigate", (event) => {
    if (!sameShimDocument(event.url, url.href)) event.preventDefault();
  });
  view.webContents.on("will-redirect", (event) => {
    if (event.isMainFrame && !sameShimDocument(event.url, url.href)) event.preventDefault();
  });
  return { view, url: url.href, artifact: launch.artifact, file: launch.file };
}

/** The normal desktop never calls the prototype's unauthenticated bootstrap. */
export function createMacAppShims(opts: {
  dist: string;
  icons: () => AppIcons;
  url: () => string;
  changed: (id: string, open: boolean) => void;
}) {
  const native = app as unknown as Partial<NativeShims>;
  const supported =
    process.platform === "darwin" &&
    process.versions.electron === "44.5.1" &&
    native.getVerifiedAppShimABI?.() === SHIM_ABI &&
    typeof native.connectVerifiedAppShim === "function" &&
    typeof native.prepareVerifiedAppShim === "function" &&
    typeof native.revokeAppShimKey === "function";
  const api = supported ? (native as NativeShims) : undefined;
  const dataDir = fs.realpathSync(app.getPath("userData"));
  const notification = `dev.apx.app-shims.${createHash("sha256").update(dataDir).digest("hex")}`;
  const installation = createShimInstallation({
    dataDir,
    notification,
    bundle: path.resolve(process.execPath, "../../.."),
    executable: process.execPath,
    entry: process.defaultApp ? app.getAppPath() : "",
    loader: app.isPackaged
      ? path.join(process.resourcesPath, "app-shim", "loader")
      : path.join(opts.dist, "app-shim-loader"),
    createKey: (file) => api?.createAppShimKey(file) ?? false,
    revokeKey: (file) => {
      api?.revokeAppShimKey(file);
      for (const [id, launch] of [...pending, ...pages]) if (samePath(launch.file, file)) close(id);
    },
  });
  const pages = new Map<string, Page>();
  const pending = new Map<string, Launch>();
  const connecting = new Set<string>();
  const consumed = new Set<string>();
  let ready = false;
  const close = (id: string, defer = false) => {
    pending.delete(id);
    connecting.delete(id);
    const page = pages.get(id);
    pages.delete(id);
    const destroy = () => {
      api?.closeAppShim(id);
      if (page && !page.view.webContents.isDestroyed()) page.view.webContents.close();
    };
    if (defer) setImmediate(destroy);
    else destroy();
    if (page) opts.changed(page.artifact, false);
  };
  const connect = (id: string) => {
    const launch = pending.get(id);
    if (!api || !ready || !launch || connecting.has(id)) return;
    const file = opts.icons().shimKey(launch.artifact);
    if (!installation.validKeyPath(file) || !samePath(file, launch.file)) {
      pending.delete(id);
      return;
    }
    connecting.add(id);
    if (!api.connectVerifiedAppShim(launch.channel, id, file, launch.proof)) {
      pending.delete(id);
      connecting.delete(id);
    }
  };
  const receive = (id: string, channel: string, proof: string) => {
    if (
      !api ||
      typeof id !== "string" ||
      typeof channel !== "string" ||
      typeof proof !== "string" ||
      consumed.has(channel)
    )
      return;
    const entry = opts
      .icons()
      .list()
      .find((entry) => shimIdentity(entry.id) === id);
    if (!entry || pending.has(id)) return;
    const file = opts.icons().shimKey(entry.id);
    if (!installation.validKeyPath(file) || !api.validateAppShimLaunch(id, channel, proof, file)) return;
    pending.set(id, { channel, proof, artifact: entry.id, title: entry.name, file });
    connect(id);
  };
  if (api) {
    api.on("app-shim-launch", (_e, id, channel, proof) => receive(id, channel, proof));
    api.on("app-shim-auth-failed", (_e, id) => {
      pending.delete(id);
      connecting.delete(id);
    });
    api.on("app-shim-refocused", (_e, id) => {
      const launch = pending.get(id);
      if (launch) consumed.add(launch.channel);
      pending.delete(id);
      connecting.delete(id);
    });
    api.on("app-shim-authenticated", (_e, id) => {
      const launch = pending.get(id);
      const current = launch && opts.icons().shimKey(launch.artifact);
      if (!launch || !ready || !installation.validKeyPath(current) || !samePath(launch.file, current)) {
        close(id);
        return;
      }
      pending.delete(id);
      connecting.delete(id);
      consumed.add(launch.channel);
      if (consumed.size > 512) consumed.delete(consumed.values().next().value ?? "");
      const page = createPage(opts.dist, opts.url(), launch);
      pages.set(id, page);
      if (!api.attachAppShimView(id, page.view, launch.title)) {
        close(id);
        return;
      }
      opts.changed(launch.artifact, true);
      page.view.webContents.on("render-process-gone", () => close(id, true));
      void page.view.webContents.loadURL(page.url).catch(() => close(id));
    });
    for (const event of ["app-shim-disconnected", "app-shim-window-closed"]) api.on(event, (_e, id) => close(id, true));
    api.listenAppShimLaunches(notification);
    app.on("before-quit", (event) => {
      if (!event.defaultPrevented) for (const id of new Set([...pages.keys(), ...pending.keys()])) close(id);
    });
    app.on("will-quit", () => api.listenAppShimLaunches(""));
  }
  return {
    installer: api ? installation.installer : undefined,
    arguments(args: string[]) {
      const { id, channel, proof } = shimArguments(args);
      receive(id, channel, proof);
    },
    connected(value: boolean) {
      ready = value;
      if (ready) for (const id of pending.keys()) connect(id);
      else for (const id of pages.keys()) close(id);
    },
    close(artifact: string) {
      close(shimIdentity(artifact));
    },
    owns(sender: WebContents) {
      return [...pages.values()].some(
        (page) => page.view.webContents === sender && sameShimDocument(sender.getURL(), page.url),
      );
    },
  };
}
