// Isolated prototype entry, never loaded by the installed APX application.
const { app, ipcMain, session, WebContentsView } = require("electron");
const { readFileSync, appendFileSync } = require("node:fs");
const { join } = require("node:path");
const { ensureCore } = require("./core-runtime.cjs");
const { trustedPanel, parseLaunch, samePanelDocument } = require("./host-policy.cjs");
let hostReady = false;
const pendingLaunches = new Map();
const config = JSON.parse(readFileSync(join(__dirname, "prototype.json"), "utf8"));
const pages = new Map();
const log = (event, data = {}) =>
  appendFileSync(config.log, `${JSON.stringify({ event, pid: process.pid, at: new Date().toISOString(), ...data })}\n`);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  queueLaunch(process.argv);
  app.on("second-instance", (_event, args) => queueLaunch(args));
  app.on("app-shim-launch", (_event, id, channel) =>
    queueLaunch([`--app-shim-id=${id}`, `--app-shim-channel=${channel}`]),
  );
  app.listenAppShimLaunches(config.notificationName);
  app.on("will-quit", () => app.listenAppShimLaunches(""));
  app.on("window-all-closed", () => {});
  app.on("app-shim-window-closed", (_event, id) =>
    setImmediate(() => {
      app.closeAppShim(id);
      const page = pages.get(id);
      pages.delete(id);
      if (page && !page.webContents.isDestroyed()) page.webContents.close();
      log("closed", { id, remaining: pages.size });
    }),
  );
  app.on("app-shim-disconnected", (_event, id) => {
    const page = pages.get(id);
    if (page) {
      pages.delete(id);
      setImmediate(() => {
        if (!page.webContents.isDestroyed()) page.webContents.close();
        log("disconnected", { id, remaining: pages.size });
      });
    }
  });
  app
    .whenReady()
    .then(async () => {
      if (typeof app.connectAppShim !== "function") throw new Error("A patched Electron host is required");
      app.dock.hide();
      session.defaultSession.setPermissionRequestHandler((_page, _permission, respond) => respond(false));
      session.defaultSession.setPermissionCheckHandler(() => false);
      session.defaultSession.on("will-download", (event) => event.preventDefault());
      const trusted = (event) => trustedPanel(event, pages, config.origin);
      ipcMain.on("desktop:core-token", (event) => {
        event.returnValue = trusted(event) ? config.token : undefined;
      });
      ipcMain.on("desktop:core-local", (event) => {
        event.returnValue = trusted(event);
      });
      ipcMain.on("browser:popout-state", (event) => {
        event.returnValue = false;
      });
      log("ready", { electron: process.versions.electron, chromium: process.versions.chrome });
      const core = await ensureCore(config);
      log("core-ready", { codeSha: core.code_sha, started: core.started, pid: core.pid });
      hostReady = true;
      for (const args of pendingLaunches.values()) connect(args);
      pendingLaunches.clear();
    })
    .catch((error) => {
      log("error", { message: error.message });
      app.quit();
    });
}

function queueLaunch(args) {
  const launch = parseLaunch(args, config.apps);
  if (!launch) return;
  if (hostReady) connect(args);
  else pendingLaunches.set(launch.id, args);
}

function connect(args) {
  const launch = parseLaunch(args, config.apps);
  if (!launch) {
    log("rejected");
    return;
  }
  const { id, channel, entry } = launch;
  if (pages.has(id)) {
    app.focusAppShim(id);
    return;
  }
  if (!app.connectAppShim(channel, id)) {
    log("connect-failed", { id });
    return;
  }
  const view = new WebContentsView({
    webPreferences: {
      preload: config.preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  const url = new URL(config.origin);
  url.search = new URLSearchParams({ artifact: entry.artifact }).toString();
  view.panelURL = url.href;
  pages.set(id, view);
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  view.webContents.on("will-navigate", (details) => {
    if (!samePanelDocument(details.url, view.panelURL)) details.preventDefault();
  });
  view.webContents.on("will-redirect", (details) => {
    if (details.isMainFrame && !samePanelDocument(details.url, view.panelURL)) details.preventDefault();
  });
  view.webContents.on("render-process-gone", (_event, details) => log("renderer-gone", { id, reason: details.reason }));
  view.webContents.on("did-fail-load", (_event, code, description) => log("load-failed", { id, code, description }));
  view.webContents.on("did-finish-load", () => log("loaded", { id, renderer: view.webContents.getOSProcessId() }));
  if (!app.attachAppShimView(id, view, entry.title)) {
    pages.delete(id);
    view.webContents.close();
    app.closeAppShim(id);
    log("attach-failed", { id });
    return;
  }
  view.webContents.loadURL(view.panelURL).catch((error) => log("load-error", { id, message: error.message }));
  log("attached", { id, count: pages.size });
}
