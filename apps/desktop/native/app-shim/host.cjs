// Isolated prototype entry, never loaded by the installed APX application.
const { app, ipcMain, session, WebContentsView } = require("electron");
const { readFileSync, appendFileSync } = require("node:fs");
const { join } = require("node:path");
const config = JSON.parse(readFileSync(join(__dirname, "prototype.json"), "utf8"));
const pages = new Map();
const log = (event, data = {}) =>
  appendFileSync(config.log, `${JSON.stringify({ event, pid: process.pid, at: new Date().toISOString(), ...data })}\n`);
const argument = (args, name) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, args) => {
    if (app.isReady()) connect(args);
    else app.once("ready", () => connect(args));
  });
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
    .then(() => {
      if (typeof app.connectAppShim !== "function") throw new Error("A patched Electron host is required");
      app.dock.hide();
      session.defaultSession.setPermissionRequestHandler((_page, _permission, respond) => respond(false));
      session.defaultSession.setPermissionCheckHandler(() => false);
      session.defaultSession.on("will-download", (event) => event.preventDefault());
      const trusted = (event) =>
        [...pages.values()].some(
          (page) =>
            event.sender === page.webContents &&
            event.senderFrame === page.webContents.mainFrame &&
            new URL(event.senderFrame.url).origin === new URL(config.origin).origin,
        );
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
      connect(process.argv);
    })
    .catch((error) => {
      log("error", { message: error.message });
      app.quit();
    });
}

function connect(args) {
  const id = argument(args, "--app-shim-id");
  const channel = argument(args, "--app-shim-channel");
  const entry = config.apps.find((entry) => entry.bundleId === id);
  if (!entry || !channel || !/^[a-zA-Z0-9.-]{1,200}$/.test(channel)) {
    log("rejected", { id });
    return;
  }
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
  pages.set(id, view);
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  view.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== new URL(config.origin).origin) event.preventDefault();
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
  const url = new URL(config.origin);
  url.search = new URLSearchParams({ artifact: entry.artifact }).toString();
  view.webContents.loadURL(url.href).catch((error) => log("load-error", { id, message: error.message }));
  log("attached", { id, count: pages.size });
}
