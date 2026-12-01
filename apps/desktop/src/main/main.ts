// The window is the APX panel (web). The panel reserves a slot for the browser and reports its bounds;
// the active tab's native view is positioned over that slot. Tab views are siblings of the panel, so a
// panel reload never kills tabs.
import fs from "node:fs";
import path from "node:path";
import { publicArtifactLink } from "@apx/protocol/artifact-link";
import {
  app,
  BaseWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  Notification,
  nativeImage,
  powerMonitor,
  shell,
  type WebContents,
  WebContentsView,
} from "electron";
import { showAbout } from "./about.ts";
import { accountReturn } from "./account-return.ts";
import { artifactAppLink } from "./app-icons.ts";
import { createAppIconsHost } from "./app-icons-host.ts";
import { appMenu } from "./app-menu.ts";
import { registerAppScheme, serveAppScheme, webDist } from "./app-scheme.ts";
import { authenticateShimStart, shimStartVerifier } from "./app-shim-start.ts";
import { createMacAppShims } from "./app-shims.ts";
import { createArtifactWindows } from "./artifact-windows.ts";
import { runAskpass } from "./askpass.ts";
import { CdpTab } from "./browser/cdp.ts";
import { installedBrowsers, isWebUrl, openExternal } from "./browser/external.ts";
import { currentFrame } from "./browser/frame.ts";
import { BrowserHost, blockAppOrigins } from "./browser/host.ts";
import { type Bounds, createPopout } from "./browser/popout.ts";
import { COMPUTER_PLATFORMS, computerPermissions, createComputer, openPrivacy } from "./computer.ts";
import { macDriver } from "./computer-mac.ts";
import { createNativePointer } from "./computer-native-pointer.ts";
import { createPointerQuitBarrier } from "./computer-quit.ts";
import { applySavedLocalTarget, loadConnection, localCoreUrl } from "./connection.ts";
import { createConnector } from "./connector.ts";
import { createCursor } from "./cursor.ts";
import { editMenu } from "./edit-menu.ts";
import { createHostFilePicker } from "./host-file-picker.ts";
import { artifactOwners, itemName, memoryReport, memoryText, memoryWatch, size } from "./memory.ts";
import { nativeUpdates } from "./native-updates.ts";
import { startNodeLink } from "./node-link.ts";
import { openedIn, openedQueue } from "./opened-files.ts";
import { createQuick, type DesktopPrefs } from "./quick.ts";
import { confirmQuit } from "./quit-confirm.ts";
import { createUpdateMenu } from "./update-menu.ts";
import { createDesktopUpdater, type DesktopUpdate } from "./updater.ts";

// ssh runs this same executable as its SSH_ASKPASS (askpass.ts): it answers one question and exits before the app's
// data folder, its scheme or the single-instance lock are touched.
if (process.env.APX_ASKPASS) process.exit(await runAskpass(process.env, process.argv));

const WEB_URL = process.env.APX_WEB_URL ?? "http://127.0.0.1:7441";
const DIST = import.meta.dirname;

/** Past this, APX tells the owner how much it takes and what takes the most. */
const MEMORY_LIMIT_MB = 4096;

// The app is APX (menus, notifications, About), keeping the data folder it always had (its browser sessions and
// imported cookies live there). APX_DESKTOP_DATA gives a copy its own (a test run): its own sessions and its own
// single-instance lock, so it never meets the owner's running APX.
const prepareShim = shimStartVerifier(app);
const verifiedShimStart = authenticateShimStart(
  process.argv,
  process.env.APX_DESKTOP_DATA ?? app.getPath("userData"),
  prepareShim,
);
app.setPath(
  "userData",
  process.env.APX_DESKTOP_DATA ??
    (verifiedShimStart ? app.getPath("userData") : path.join(app.getPath("appData"), "@apx", "desktop")),
);
app.setName("APX");
applySavedLocalTarget(app.getPath("userData"), process.env);
const CORE_URL = localCoreUrl();
const openedConnection = JSON.stringify(loadConnection(app.getPath("userData")));

registerAppScheme();

let pendingAccountReturn: boolean | undefined;
let pendingPublicCopy: string | undefined;
let publicCopyOpened = () => {};
let accountReturned = () => {};
// Artifacts asked for from their own icon (apx://app/<id>): each opens alone in its window once the core is reached.
const pendingApps: string[] = [];
let appAsked = () => {};
const receiveAccountReturn = (value: string) => {
  const appId = artifactAppLink(value);
  if (appId) {
    pendingApps.push(appId);
    appAsked();
    return;
  }
  const code = publicArtifactLink(value);
  if (code) {
    pendingPublicCopy = code;
    publicCopyOpened();
    return;
  }
  const result = accountReturn(value);
  if (!result) return;
  pendingAccountReturn = result;
  accountReturned();
};
/** Whether this is the macOS bundle `pnpm app` makes in apps/desktop/.dev (scripts/app.ts). */
const isDevBundle = (exec: string) =>
  process.platform === "darwin" && /\/\.dev\/APX\.app\/Contents\/MacOS\//.test(exec);

app.on("open-url", (event, value) => {
  event.preventDefault();
  receiveAccountReturn(value);
});
for (const value of process.argv.slice(1)) receiveAccountReturn(value);

// One APX at a time: opening it again brings the running one forward.
const single = app.requestSingleInstanceLock();
if (!single) app.quit();

// Files opened with APX (double-click, Open with, the Dock icon): macOS sends them even before the window exists.
let tellPanel = () => {};
const opened = openedQueue(() => tellPanel());
app.on("open-file", (e, file) => {
  e.preventDefault();
  opened.add([file]);
});
opened.add(openedIn(process.argv.slice(1)));

let quitting = false;
// Quitting asks first (closing the window only hides it). Set by the updater, a shutdown or a confirmed answer.
let askBeforeQuit: (() => boolean) | undefined;
app.on("before-quit", (e) => {
  if (!quitting && askBeforeQuit && !askBeforeQuit()) {
    e.preventDefault();
    return;
  }
  quitting = true;
});

app.whenReady().then(() => {
  if (!single) return;
  // Run straight from Electron (not the APX bundle `pnpm app` makes), the Dock still shows APX's face.
  app.dock?.setIcon(path.join(DIST, "icon.png"));
  // Started from an artifact's icon: only its window shows; APX's own stays in the Dock and the menu bar.
  const startedForApp = pendingApps.length > 0 || verifiedShimStart;
  // One chrome bar: native window controls sit in the topbar (hidden title bar on every OS).
  const win = new BaseWindow({
    width: 1480,
    height: 920,
    minWidth: 980,
    minHeight: 600,
    title: "APX",
    show: !startedForApp,
    autoHideMenuBar: true,
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 14 } }
      : {
          titleBarStyle: "hidden" as const,
          titleBarOverlay: { color: "#1a1a19", symbolColor: "#c8c8c8", height: 46 },
        }),
    // Behind the panel, the theme's own color: a pixel the panel does not cover never shows white.
    backgroundColor: "#1a1a19",
  });
  const foregroundMain = () => {
    // Steal focus so a double-click on the tray brings APX above other apps on every display.
    if (process.platform === "darwin") app.focus({ steal: true });
    win.show();
    win.moveTop();
    win.focus();
  };
  const openMain = () => {
    if (win.isMinimized()) {
      // Restoring is asynchronous: focus after the native window finishes its transition.
      win.removeListener("restore", foregroundMain);
      win.once("restore", foregroundMain);
      win.restore();
    } else foregroundMain();
  };
  // Closing the window hides it — its browser tabs and the core link stay alive; the Dock, the menu-bar icon or
  // opening APX again bring it back, and Quit ends it.
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
  });
  app.on("activate", openMain);
  app.on("second-instance", (_event, argv) => {
    if (
      argv.includes("--apx-adopt-local") &&
      JSON.stringify(loadConnection(app.getPath("userData"))) !== openedConnection
    ) {
      quitting = true;
      delete process.env.APX_HOME;
      delete process.env.APX_PORT;
      delete process.env.APX_URL;
      delete process.env.APX_TOKEN;
      app.relaunch();
      app.quit();
      return;
    }
    opened.add(openedIn(argv.slice(1)));
    for (const value of argv.slice(1)) receiveAccountReturn(value);
    appShims.arguments(argv);
    if (
      !argv.slice(1).some((value) => artifactAppLink(value)) &&
      !authenticateShimStart(argv, app.getPath("userData"), prepareShim)
    )
      openMain();
  });
  // Every page (the panel, the quick chat, browser tabs) gets the edit menu on a right click.
  app.on("web-contents-created", (_e, contents) => {
    contents.on("context-menu", (_ev, params) => {
      const items = editMenu(params, app.getLocale(), {
        replaceMisspelling: (word) => contents.replaceMisspelling(word),
        addToDictionary: (word) => contents.session.addWordToSpellCheckerDictionary(word),
        copyText: (text) => clipboard.writeText(text),
      });
      if (items.length) Menu.buildFromTemplate(items).popup({ frame: params.frame ?? undefined });
    });
  });
  serveAppScheme("persist:apx-ui", webDist(DIST));
  const host = new BrowserHost();
  blockAppOrigins([CORE_URL, WEB_URL]);

  // The panel never shares a partition with web tabs; its preload only exposes the bounds bridge.
  const panel = new WebContentsView({
    webPreferences: {
      partition: "persist:apx-ui",
      sandbox: true,
      preload: path.join(DIST, "panel-preload.cjs"),
      // The panel must keep applying live events while the window is behind others.
      backgroundThrottling: false,
    },
  });
  win.contentView.addChildView(panel);
  accountReturned = () => {
    openMain();
    panel.webContents.send("account:return-ready");
  };
  ipcMain.handle("account:take-return", (event) => {
    if (event.sender !== panel.webContents) return null;
    const value = pendingAccountReturn;
    pendingAccountReturn = undefined;
    return value ?? null;
  });
  publicCopyOpened = () => {
    openMain();
    panel.webContents.send("artifact:public-ready");
  };
  ipcMain.handle("artifact:take-public", (event) => {
    if (event.sender !== panel.webContents) return null;
    const code = pendingPublicCopy;
    pendingPublicCopy = undefined;
    return code ?? null;
  });
  // The installed app, and the development bundle `pnpm app` runs (it declares apx:// too: scripts/app.ts).
  if (app.isPackaged || isDevBundle(process.execPath)) app.setAsDefaultProtocolClient("apx");
  externalLinks(panel.webContents);
  let link: ReturnType<typeof startNodeLink> | undefined;
  let shown: WebContentsView | undefined;
  let slot: Bounds | null = null;
  const panelTabs = new WeakMap<WebContents, string>();
  // The quick chat loads from wherever the panel did (the dev server or the core); so does the browser window.
  let base = CORE_URL;
  // The panel's language (it says so on load and on every change), for the About window.
  let language: string | undefined;

  const popout = createPopout({
    url: () => base,
    preload: path.join(DIST, "panel-preload.cjs"),
    partition: "persist:apx-ui",
    changed: (open) => {
      const pw = popout.panel();
      if (open && pw) {
        externalLinks(pw);
        pw.on("did-start-navigation", (details) => {
          if (details.isMainFrame && !details.isSameDocument) panelTabs.delete(pw);
        });
      }
      const contents = panel.webContents;
      if (contents && !contents.isDestroyed()) contents.send("browser:popout", open);
      layout();
    },
    layout: () => layout(),
  });
  const unparent = (view: WebContentsView) => {
    for (const w of [win, popout.window()])
      if (w?.contentView.children.includes(view)) w.contentView.removeChildView(view);
  };
  // The tab is on screen in the browser window while it is open, else in the main window's slot.
  const stage = () => {
    const pw = popout.window();
    return pw ? { w: pw, slot: popout.slot() } : { w: win, slot };
  };
  const stagePanel = () => popout.panel() ?? panel.webContents;
  // Older panels report their selected tab separately from its bounds.
  const slotTab = () => {
    const at = stage().slot;
    return at ? (at.tab ?? panelTabs.get(stagePanel())) : undefined;
  };
  const selectedView = () => {
    const tab = link ? slotTab() : undefined;
    return tab ? host.viewFor(tab) : undefined;
  };
  let mounted = new Set<WebContentsView>();
  const layout = () => {
    if (win.isDestroyed()) return;
    const { width, height } = win.getContentBounds();
    panel.setBounds({ x: 0, y: 0, width, height });
    const { w, slot: at } = stage();
    const selected = selectedView();
    const active = shown?.webContents?.isDestroyed() === false ? shown : undefined;
    const next = new Set([selected, active].filter((view) => view !== undefined));
    for (const view of mounted) unparent(view);
    mounted = next;
    // Keep the agent's active page painting behind the panel, without replacing the owner's selected page.
    if (active && active !== selected) {
      const area = w.getContentBounds();
      w.contentView.addChildView(active, 0);
      active.setBounds({ x: 0, y: 0, width: Math.min(area.width, 1280), height: area.height });
    }
    if (selected && at) {
      if (at.behind) w.contentView.addChildView(selected, 0);
      else w.contentView.addChildView(selected);
      selected.setBounds({ x: at.x, y: at.y, width: at.width, height: at.height });
    }
  };
  host.onShow = (view) => {
    shown = view;
    layout();
  };
  host.on("changed", () => {
    const tab = slotTab();
    const selected = tab ? host.list().find((t) => t.tab === tab) : undefined;
    popout.setTitle(selected?.title || "APX");
    if ([...mounted].some((view) => view.webContents?.isDestroyed() !== false)) setImmediate(layout);
  });
  host.onAttention = (message) => {
    openMain();
    if (Notification.isSupported()) new Notification({ title: "APX", body: message }).show();
  };
  win.on("resize", layout);
  // Windows sends resize before a maximize settles: lay out again once the final size is in.
  const settled = () => setImmediate(layout);
  win.on("maximize", settled);
  win.on("unmaximize", settled);
  win.on("restore", settled);
  win.on("enter-full-screen", settled);
  win.on("leave-full-screen", settled);
  // The panel's bars leave room for the traffic lights only outside native fullscreen, which only the window knows.
  const fullScreen = () => panel.webContents.send("window:fullscreen", win.isFullScreen());
  win.on("enter-full-screen", fullScreen);
  win.on("leave-full-screen", fullScreen);
  panel.webContents.on("did-finish-load", fullScreen);
  layout();

  // A reloaded panel has no slot until its page reports one: the tab must not stay over whatever it now shows.
  panel.webContents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    panelTabs.delete(panel.webContents);
    slot = null;
    layout();
  });

  // A still of the selected page stands in while the native view steps behind a popup or a column drag.
  ipcMain.handle("panel:browser-frame", async (e, tab: unknown) => {
    const id = tab ?? panelTabs.get(e.sender);
    if (typeof id !== "string") return null;
    const current = () => e.sender === stagePanel() && slotTab() === id && selectedView();
    return currentFrame(current, () => host.frame(id));
  });

  ipcMain.on("panel:browser-bounds", (e, b: Bounds | null) => {
    const next =
      b &&
      (b.tab === undefined || typeof b.tab === "string") &&
      [b.x, b.y, b.width, b.height].every(Number.isFinite) &&
      b.width > 0 &&
      b.height > 0
        ? {
            ...(b.tab === undefined ? {} : { tab: b.tab }),
            x: Math.round(b.x),
            y: Math.round(b.y),
            width: Math.round(b.width),
            height: Math.round(b.height),
            ...(b.behind === true ? { behind: true } : {}),
          }
        : null;
    if (popout.isPanel(e.sender)) return popout.setSlot(next);
    if (e.sender !== panel.webContents) return;
    slot = next;
    layout();
  });

  const ownBrowserPanel = (sender: WebContents) => sender === panel.webContents || popout.isPanel(sender);
  ipcMain.handle(
    "panel:has-browser-view",
    (e, tab: unknown) => ownBrowserPanel(e.sender) && Boolean(link) && typeof tab === "string" && !!host.viewFor(tab),
  );
  ipcMain.on("panel:browser-tab", (e, tab: unknown) => {
    if (!ownBrowserPanel(e.sender) || typeof tab !== "string") return;
    panelTabs.set(e.sender, tab);
    if (host.viewFor(tab)) host.select(tab);
    else layout();
  });

  // The browser in its own window (with its toolbar), or a page in one of the owner's own browsers.
  ipcMain.on("browser:popout", (e, open: unknown, tab: unknown) => {
    if (!ownBrowserPanel(e.sender)) return;
    if (open === false) return popout.close();
    const id = tab ?? panelTabs.get(e.sender);
    if (!link || typeof id !== "string" || !host.viewFor(id)) return;
    const selected = host.list().find((t) => t.tab === id);
    popout.open(selected?.title || "APX", id);
  });
  ipcMain.on("browser:popout-state", (e) => {
    e.returnValue = ownBrowserPanel(e.sender) && popout.window() != null;
  });
  ipcMain.handle("browser:installed", (e) =>
    ownBrowserPanel(e.sender) ? installedBrowsers().map(({ id, name }) => ({ id, name })) : [],
  );
  ipcMain.handle("browser:open-external", (e, url: unknown, browser: unknown) =>
    ownBrowserPanel(e.sender) ? openExternal(url, browser ?? undefined) : false,
  );

  const appShims = createMacAppShims({
    dist: DIST,
    icons: () => appIcons,
    url: () => base,
    changed: (id, open) => panel.webContents.send("artifact:window", id, open),
  });
  const appIcons = createAppIconsHost((sender) => sender === panel.webContents, appShims.installer);
  appShims.arguments(process.argv);
  const artifactWindows = createArtifactWindows({
    url: () => base,
    preload: path.join(DIST, "panel-preload.cjs"),
    partition: "persist:apx-ui",
    links: externalLinks,
    changed: (id, open) => panel.webContents.send("artifact:window", id, open),
    icon: (id) => appIcons.windowIcon(id),
  });
  let reached = false;
  appAsked = () => {
    if (reached) for (const id of pendingApps.splice(0)) artifactWindows.open(id, "APX");
  };
  // No core reached in a while (first run, a server away): APX's window says why.
  if (startedForApp)
    setTimeout(() => {
      if (!reached) openMain();
    }, 15_000);
  ipcMain.on("artifact:close-window", (e, id: unknown) => {
    if (e.sender === panel.webContents && typeof id === "string") {
      appShims.close(id);
      artifactWindows.close(id);
    }
  });
  ipcMain.on("artifact:open-window", (e, id: unknown, title: unknown) => {
    if (e.sender !== panel.webContents || typeof id !== "string") return;
    artifactWindows.open(id, typeof title === "string" ? title : "APX");
  });

  const quick = createQuick({
    url: () => base,
    preload: path.join(DIST, "panel-preload.cjs"),
    partition: "persist:apx-ui",
    assets: DIST,
    openMain,
  });

  // Computer use: off until the panel applies the owner's choice (Config › Desktop); macOS and Windows.
  let computerOn = false;
  const nativePointer =
    process.platform === "darwin"
      ? createNativePointer({
          executable: app.isPackaged
            ? path.join(process.resourcesPath, "computer", "observer")
            : path.join(DIST, "native", "computer-observer"),
        })
      : undefined;
  const computer = createComputer({
    cursor: createCursor(nativePointer),
    ...(nativePointer ? { driver: { ...macDriver, visiblePress: nativePointer.press } } : {}),
    available: () => computerOn && link !== undefined,
    onActivity: (a) => panel.webContents.send("computer:activity", a),
    onStopped: (stopped) => {
      if (stopped) link?.emit("computer.stopped");
      panel.webContents.send("computer:stopped", stopped);
      if (stopped && Notification.isSupported())
        new Notification({
          title: "APX",
          body: language === "es" ? "Uso de la computadora detenido." : "Computer use stopped.",
        }).show();
    },
    // macOS refused it: System Settings opens where to allow it, and a notification says what to turn on.
    onPermission: (kind) => {
      openPrivacy(kind);
      if (!Notification.isSupported()) return;
      const es = language === "es";
      const what =
        kind === "screen"
          ? es
            ? "Grabación de pantalla"
            : "Screen Recording"
          : es
            ? "Accesibilidad"
            : "Accessibility";
      const n = new Notification({
        title: es ? `APX necesita el permiso de ${what}` : `APX needs the ${what} permission`,
        body: es
          ? "Activá APX en Configuración del Sistema. Si ya está activado, quitalo con − y agregalo de nuevo."
          : "Turn APX on in System Settings. If it is already on, remove it with − and add it again.",
      });
      n.on("click", () => openPrivacy(kind));
      n.show();
    },
  });
  const pointerQuit = createPointerQuitBarrier(computer.drainPointer, () => app.quit());
  app.on("before-quit", (event) => {
    if (quitting) pointerQuit(event);
  });
  // The emergency stop, from any app, while computer use is on.
  // Ctrl+Shift+Esc is Windows' own Task Manager: there it is Ctrl+Alt+Esc.
  const STOP_KEYS = process.platform === "win32" ? "Control+Alt+Escape" : "CommandOrControl+Shift+Escape";
  const armStop = () => {
    const armed = globalShortcut.isRegistered(STOP_KEYS);
    if (computerOn && !armed) globalShortcut.register(STOP_KEYS, () => computer.stop());
    if (!computerOn && armed) globalShortcut.unregister(STOP_KEYS);
  };
  const hostFiles = createHostFilePicker(async () => {
    const result = await dialog.showOpenDialog(win, { properties: ["openFile"] });
    return result.canceled ? undefined : result.filePaths[0];
  });
  const connector = createConnector({
    panel: panel.webContents,
    coreUrl: CORE_URL,
    webUrl: WEB_URL,
    dist: DIST,
    isOwnWindow: (sender) =>
      sender === panel.webContents ||
      popout.isPanel(sender) ||
      quick.isQuick(sender) ||
      artifactWindows.owns(sender) ||
      appShims.owns(sender),
    disconnected: () => {
      reached = false;
      appShims.connected(false);
      quick.disconnect();
      hostFiles.connect(false);
      computer.cancelPointer();
      updater.connect(undefined);
      link?.stop();
      link = undefined;
      slot = null;
      popout.close();
      layout();
      if (computerOn) computer.stop();
      computerOn = false;
      armStop();
    },
    updating: (connection) => {
      hostFiles.connect(connection.local);
      updater.connect(connection);
    },
    opened: (url, node) => {
      computer.cancelPointer();
      base = url;
      reached = true;
      appShims.connected(true);
      appAsked();
      quick.start();
      link?.stop();
      link = undefined;
      if (!node) return;
      link = startNodeLink(host, node.url, () => {}, node.token, {
        on: () => computerOn && COMPUTER_PLATFORMS.includes(process.platform),
        handle: computer.handle,
        visible: process.platform === "darwin",
        cancel: computer.cancelPointer,
      });
    },
  });
  // Tests quit the app themselves (APX_QUIT_CONFIRM=off); a shutdown or a logout never waits on a question.
  if (process.env.APX_QUIT_CONFIRM !== "off")
    askBeforeQuit = () => confirmQuit(win, { es: app.getLocale().startsWith("es"), runsCore: connector.runsCore() });
  powerMonitor.on("shutdown", () => {
    quitting = true;
  });
  win.on("session-end", () => {
    quitting = true;
  });

  // A newer APX: the panel and the app menu show it; the app downloads it and it goes in at the next restart.
  const updater = nativeUpdates(
    createDesktopUpdater({
      logFile: path.join(app.getPath("logs"), "update.log"),
      quit: () => {
        quitting = true;
        app.quit();
      },
      changed: (s) => {
        setMenu(s);
        panel.webContents.send("desktop:update-changed", s);
      },
    }),
    win,
    { change: () => connector.change() },
  );
  panel.webContents.on("did-fail-load", (_event, code, _description, _url, mainFrame) => {
    if (mainFrame && code !== -3) updater.panelUnavailable();
  });
  const updateMenu = createUpdateMenu({
    updater,
    window: win,
    es: app.getLocale().startsWith("es"),
    platform: process.platform,
  });
  const setMenu = (s: DesktopUpdate) =>
    Menu.setApplicationMenu(
      appMenu(
        () => quick.toggle(false),
        () => void connector.change(),
        () => void showAbout("persist:apx-ui", { coreUrl: base, language }),
        updateMenu.item(s),
      ),
    );
  setMenu(updater.status());

  // The panel takes opened files when it is ready and whenever it hears of more.
  ipcMain.handle("artifact:take-opened", (e) => (e.sender === panel.webContents ? opened.take() : []));
  tellPanel = () => {
    openMain();
    panel.webContents.send("artifact:file-opened");
  };
  ipcMain.on("quick:open-main", (e, threadId: unknown) => {
    if (!quick.isQuick(e.sender)) return;
    quick.hide();
    openMain();
    if (typeof threadId === "string") panel.webContents.send("nav:thread", threadId);
  });
  ipcMain.on("desktop:language", (e, lang: unknown) => {
    if (e.sender === panel.webContents && (lang === "en" || lang === "es")) language = lang;
  });
  ipcMain.on("desktop:prefs", (e, prefs: DesktopPrefs & { computerUse?: boolean }) => {
    if (e.sender !== panel.webContents || typeof prefs?.shortcut !== "string") return;
    if (prefs.computerUse !== true) computer.cancelPointer();
    computerOn = prefs.computerUse === true;
    armStop();
    link?.refresh();
    const error = quick.apply({ shortcut: prefs.shortcut, launchAtLogin: prefs.launchAtLogin === true });
    if (error && Notification.isSupported()) new Notification({ title: "APX", body: error }).show();
  });
  // Computer use: what macOS allows, where to allow it, and live frames of the window an agent works on (panel only).
  ipcMain.handle("computer:permissions", (e) => (e.sender === panel.webContents ? computerPermissions() : undefined));
  ipcMain.handle("computer:open-privacy", (e, kind: unknown) => {
    if (e.sender === panel.webContents && (kind === "screen" || kind === "accessibility")) openPrivacy(kind);
  });
  ipcMain.handle("computer:stop", (e) => {
    if (e.sender === panel.webContents) computer.stop();
  });
  ipcMain.handle("computer:frame", (e) =>
    e.sender === panel.webContents && computerOn ? computer.frame().catch(() => undefined) : undefined,
  );
  ipcMain.handle("panel:can-pick-file", (e) => e.sender === panel.webContents && hostFiles.available());
  ipcMain.handle("panel:pick-file", (e) => (e.sender === panel.webContents ? hostFiles.pick() : undefined));
  // The owner picks a folder (a project's) with the system's own dialog; only the panel may ask.
  ipcMain.handle("panel:pick-folder", async (e) => {
    if (e.sender !== panel.webContents) return undefined;
    const r = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? undefined : r.filePaths[0];
  });
  ipcMain.on("desktop:attention", (e, unread: unknown) => {
    if (e.sender !== panel.webContents || typeof unread !== "number") return;
    quick.badge(unread);
  });
  // Windows/Linux window-control overlay follows the panel theme (mac uses native traffic lights).
  ipcMain.on("desktop:titlebar", (e, mode: unknown) => {
    if (e.sender !== panel.webContents || process.platform === "darwin") return;
    if (mode !== "light" && mode !== "dark") return;
    win.setBackgroundColor(mode === "light" ? "#f4f3f0" : "#1a1a19");
    win.setTitleBarOverlay(
      mode === "light"
        ? { color: "#f4f3f0", symbolColor: "#444444", height: 46 }
        : { color: "#1a1a19", symbolColor: "#c8c8c8", height: 46 },
    );
  });
  app.on("will-quit", () => quick.stop());

  ipcMain.handle("desktop:update-status", (e, check: unknown) => {
    if (e.sender !== panel.webContents) return undefined;
    return check === true ? updater.check() : updater.status();
  });
  ipcMain.on("desktop:update-auth", (e, token: unknown) => {
    if (e.sender !== panel.webContents || (token !== undefined && (typeof token !== "string" || token.length > 8192)))
      return;
    try {
      updater.authenticate(token, new URL(e.sender.getURL()).origin);
    } catch {}
  });
  ipcMain.handle("desktop:update-install", (e) => (e.sender === panel.webContents ? updater.install() : undefined));
  // Windows and Linux show no menu bar (frameless): the panel's account menu runs these app menu items instead.
  ipcMain.on("desktop:menu-action", (e, id: unknown) => {
    if (e.sender !== panel.webContents || typeof id !== "string" || !MENU_ACTIONS.has(id)) return;
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (item?.enabled) item.click();
  });
  ipcMain.handle("desktop:update-restart", (e) => (e.sender === panel.webContents ? updater.restart() : undefined));
  updater.start(updateMenu.found);
  app.on("will-quit", () => {
    updater.log("will-quit");
    updater.stop();
    updater.quitting();
    connector.stop();
  });

  void connector.open();

  // Dev-only: `kill -USR2 <pid>` writes the panel, the visible tab and the slot so a script can compose them.
  const captureDir = process.env.APX_CAPTURE_DIR;
  if (captureDir) {
    const panelCapture = new CdpTab(panel.webContents);
    let capturing = false;
    process.on("SIGUSR2", async () => {
      if (capturing) return;
      capturing = true;
      try {
        fs.mkdirSync(captureDir, { recursive: true });
        const data = await panelCapture.still();
        fs.writeFileSync(
          path.join(captureDir, "panel.png"),
          nativeImage.createFromBuffer(Buffer.from(data, "base64")).toPNG(),
        );
        const id = slotTab();
        const view = selectedView();
        const frame = id && view && !stage().slot?.behind ? await host.frame(id) : null;
        if (frame && selectedView() === view)
          fs.writeFileSync(path.join(captureDir, "tab.png"), nativeImage.createFromDataURL(frame).toPNG());
        fs.writeFileSync(path.join(captureDir, "slot.json"), JSON.stringify({ slot, at: Date.now() }));
      } catch {
        // Diagnostic capture must not take down the app when a page stops painting.
      } finally {
        capturing = false;
      }
    });
  }

  // Every minute: tabs nobody uses close, and APX says when it takes too much memory (and what takes it).
  const report = () => {
    const owners = host.processOwners();
    owners.set(panel.webContents.getOSProcessId(), { kind: "panel" });
    const quickPid = quick.processId();
    if (quickPid) owners.set(quickPid, { kind: "quick" });
    const popoutPid = popout.processId();
    if (popoutPid) owners.set(popoutPid, { kind: "panel" });
    // Open apps and live widgets: in the panel and in their own windows.
    for (const page of [{ title: "", contents: panel.webContents }, ...artifactWindows.pages()]) {
      const pid = page.contents.getOSProcessId();
      if (page.title) owners.set(pid, { kind: "app", site: page.title });
      for (const [p, o] of artifactOwners(page.contents.mainFrame.framesInSubtree, pid)) owners.set(p, o);
    }
    return memoryReport(app.getAppMetrics(), owners);
  };
  const memText = memoryText(app.getLocale());
  const memoryLog = path.join(app.getPath("logs"), "memory.log");
  const watch = memoryWatch({
    read: report,
    limitMb: MEMORY_LIMIT_MB,
    quietMs: 3_600_000,
    text: memText,
    warn: (message, r) => {
      const lines = r.items.map((i) => `  ${size(i.mb).padStart(8)}  ${itemName(i, memText)}`).join("\n");
      void fs.promises
        .mkdir(path.dirname(memoryLog), { recursive: true })
        .then(() => fs.promises.appendFile(memoryLog, `${new Date().toISOString()} ${message}\n${lines}\n`))
        .catch(() => {});
      if (Notification.isSupported()) new Notification({ title: "APX", body: message }).show();
    },
  });
  const tick = setInterval(() => {
    void host.closeIdle((view) => view === selectedView());
    watch.check();
  }, 60_000);
  tick.unref();
  ipcMain.handle("desktop:memory", (e) => (e.sender === panel.webContents ? report() : undefined));
});

app.on("window-all-closed", () => app.quit());

/** APX's own pages never open child windows (they would carry the panel's preload): web links go to the system. */
function externalLinks(wc: WebContents): void {
  wc.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
}

/** The app menu items the panel may run (by id), for platforms whose window shows no menu bar. */
const MENU_ACTIONS = new Set(["about", "update", "change-connection"]);
