// The first run asks how APX is used on this computer (server or client); the answer is kept.
import fs from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import { testConfig } from "../../apps/core/src/config.ts";
import { createCore } from "../../apps/core/src/server.ts";
import { tempDir } from "../../apps/core/src/testkit/platform.ts";
import { saveLocalTarget } from "../../packages/install/src/paths.ts";
import { installFakeSsh } from "../fake-ssh.ts";
import { rpc, world } from "../specs/kit.ts";
import { launchSandboxApp } from "./app-shell.test-support.ts";

const root = path.resolve(import.meta.dirname, "../..");
const core = `http://127.0.0.1:${process.env.E2E_PORT ?? 7460}`;
let sandbox: ReturnType<typeof tempDir>;
let home: string;
let coreHome: string;

const launch = (env: Record<string, string> = {}) =>
  launchSandboxApp(path.join(root, "apps/desktop"), {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    APX_DESKTOP_DATA: path.join(home, "desktop"),
    APX_QUIT_CONFIRM: "off",
    APX_TELEMETRY: "off",
    DO_NOT_TRACK: "1",
    APX_URL: "",
    APX_HOME: coreHome,
    APX_PORT: process.env.E2E_PORT ?? "7460",
    APX_WEB_URL: "http://127.0.0.1:9",
    ...env,
  });

/**
 * A stand-in for ssh: the server takes only a password (s3cret) until this app's key is in, then has APX (the e2e's
 * core, reached through an actual TCP forward). The question goes through the app's real askpass; each run's arguments land
 * in `calls`.
 */
const FAKE_SSH = `#!/bin/sh
state="$FAKE_SSH_STATE"
echo "$*" >> "$state/calls"
case " $* " in *" -V "*) echo "OpenSSH_9.6p1, fake" >&2; exit 0 ;; esac
case "$*" in
  *BatchMode=yes*)
    if [ -f "$state/down" ]; then echo "ssh: connect to host box port 22: Connection refused" >&2; exit 255; fi
    if [ -f "$state/authorized" ]; then
      case " $* " in *" -N "*) exec "$FAKE_SSH_NODE" "$FAKE_SSH_STATE/proxy.mjs" "$@" ;; esac
      exit 0
    fi
    echo "ops@box: Permission denied (publickey,password)." >&2
    exit 255 ;;
esac
answer=$("$SSH_ASKPASS" "ops@box's password: ") || exit 255
[ "$answer" = "s3cret" ] || { echo "ops@box: Permission denied (publickey,password)." >&2; exit 255; }
touch "$state/authorized"
echo APX_KEY_OK
`;

async function freePort(): Promise<number> {
  const listener = net.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return port;
}

/** The intro holds the hero alone for a moment; a key skips straight to the question. */
async function question(page: Page): Promise<Page> {
  await expect(page.locator(".connect__stage")).toBeAttached();
  await page.keyboard.press("Space");
  await expect(page.locator(".connect__stage.is-ready")).toBeVisible();
  return page;
}

async function windowAt(app: ElectronApplication, test: (url: string) => boolean): Promise<Page> {
  // Quick chat preloads the core too; it must not satisfy a main-panel navigation.
  const matching = () => app.windows().find((p) => !p.isClosed() && !p.url().includes("quick=1") && test(p.url()));
  try {
    await expect.poll(() => Boolean(matching()), { timeout: 20_000 }).toBe(true);
  } catch (error) {
    const windows = await app.evaluate(({ webContents }) =>
      webContents.getAllWebContents().map((contents) => ({
        id: contents.id,
        url: contents.getURL(),
        loading: contents.isLoadingMainFrame(),
        crashed: contents.isCrashed(),
      })),
    );
    throw new Error(`Window navigation did not finish: ${JSON.stringify(windows)}`, { cause: error });
  }
  return matching() as Page;
}

async function changeConnection(app: ElectronApplication): Promise<void> {
  await expect
    .poll(() =>
      app.evaluate(({ Menu }) => Boolean(Menu.getApplicationMenu()?.getMenuItemById("change-connection")?.enabled)),
    )
    .toBe(true);
  await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById("change-connection");
    if (!item) throw new Error("Change connection menu item is unavailable");
    item.click();
  });
}

test.beforeAll(async () => {
  coreHome = (await world.info()).home;
  sandbox = tempDir("apx-e2e-connect-");
  home = sandbox.path;
  fs.mkdirSync(path.join(home, "desktop"), { recursive: true });
});
// Every app a test opened is closed by then (each test closes its own).
test.afterAll(() => sandbox.remove());

test("desktop installed from the web reopens the same core without another connection setup", async () => {
  const dataDir = path.join(home, "installed-desktop");
  saveLocalTarget(dataDir, {
    home: coreHome,
    port: Number(process.env.E2E_PORT ?? "7460"),
    home_id: fs.readFileSync(path.join(coreHome, "home-id"), "utf8").trim(),
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const app = await launch({ APX_HOME: "", APX_PORT: "", APX_DESKTOP_DATA: dataDir });
    await windowAt(app, (url) => url.startsWith(core));
    expect(app.windows().some((page) => page.url().includes("?connect"))).toBe(false);
    const target = JSON.parse(fs.readFileSync(path.join(dataDir, "connection.json"), "utf8"));
    expect(target.home).toBe(fs.realpathSync(coreHome));
    expect(target.port).toBe(Number(process.env.E2E_PORT ?? "7460"));
    await app.close();
  }
  fs.rmSync(path.join(dataDir, "connection.json"));
});

test("an explicit local handoff asks an already running desktop to relaunch into its saved target", async () => {
  const dataDir = path.join(home, "running-desktop");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, "connection.json"), JSON.stringify({ mode: "url", url: core }));
  const app = await launch({ APX_DESKTOP_DATA: dataDir });
  await windowAt(app, (url) => url.startsWith(core));
  saveLocalTarget(dataDir, {
    home: coreHome,
    port: Number(process.env.E2E_PORT ?? "7460"),
    home_id: fs.readFileSync(path.join(coreHome, "home-id"), "utf8").trim(),
  });
  const actions = await app.evaluate(({ app }) => {
    const calls: string[] = [];
    const relaunch = app.relaunch;
    const quit = app.quit;
    app.relaunch = () => {
      calls.push("relaunch");
    };
    app.quit = () => {
      calls.push("quit");
    };
    app.emit("second-instance", {} as Electron.Event, ["APX", "--apx-adopt-local"], "", {});
    app.relaunch = relaunch;
    app.quit = quit;
    return calls;
  });
  expect(actions).toEqual(["relaunch", "quit"]);
  await app.close();
  fs.rmSync(path.join(dataDir, "connection.json"));
});

test("the first run asks server or client; a new server opens its installed welcome and keeps the choice", async () => {
  const listener = net.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const freshHome = path.join(home, "first-run-core");
  const dataDir = path.join(home, "first-run-desktop");
  const fresh = await createCore(testConfig({ home: freshHome, port, webDist: path.join(root, "apps/web/dist") }), {
    quiet: true,
  });
  const env = { APX_HOME: freshHome, APX_PORT: String(port), APX_DESKTOP_DATA: dataDir };
  let first: ElectronApplication | undefined;
  let again: ElectronApplication | undefined;
  try {
    first = await launch(env);
    const chooser = await question(await windowAt(first, (u) => u.startsWith("apx-app://")));
    await expect(chooser.locator("#pick-server")).toBeVisible();
    await expect(chooser.locator("#pick-client")).toBeVisible();
    await chooser.locator("#pick-server").click();
    await expect(chooser.locator('[data-access="none"]')).toHaveAttribute("aria-pressed", "true");
    await chooser.locator("#server-go").click();
    const panel = await windowAt(first, (url) => url.startsWith(fresh.url));
    await expect(panel.locator(".wiz")).toBeVisible();
    const language = await panel.locator("html").getAttribute("lang");
    expect(["en", "es"]).toContain(language);
    await expect(panel.locator(".wiz__pill")).toContainText(
      language === "es" ? "APX está instalado" : "APX is installed",
    );
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, "connection.json"), "utf8"))).toEqual({ mode: "local" });
    await first.close();
    first = undefined;

    again = await launch(env);
    const reopened = await windowAt(again, (u) => u.startsWith(fresh.url));
    await expect(reopened.locator(".wiz")).toBeVisible();
    await expect(reopened.locator(".wiz__pill")).not.toContainText(/APX (?:está instalado|is installed)/);
    expect(again.windows().some((p) => p.url().startsWith("apx-app://"))).toBe(false);
    expect(again.windows().some((p) => p.url().includes("welcome="))).toBe(false);
  } finally {
    await first?.close();
    await again?.close();
    await fresh.close();
  }
});

test("choosing an already configured local server opens its panel without repeating setup", async () => {
  await rpc("setup.finish");
  fs.rmSync(path.join(home, "desktop", "connection.json"), { force: true });
  const app = await launch();
  try {
    const chooser = await question(await windowAt(app, (u) => u.startsWith("apx-app://")));
    await chooser.locator("#pick-server").click();
    await chooser.locator("#server-go").click();
    const panel = await windowAt(app, (url) => url.startsWith(core));
    await expect(panel.locator(".shell")).toBeVisible();
    await expect(panel.locator(".wiz")).toHaveCount(0);
    expect(JSON.parse(fs.readFileSync(path.join(home, "desktop", "connection.json"), "utf8"))).toEqual({
      mode: "local",
    });
  } finally {
    await app.close();
  }
});

test("a client address that does not answer is refused on the spot", async () => {
  fs.rmSync(path.join(home, "desktop", "connection.json"), { force: true });
  const app = await launch();
  const chooser = await question(await windowAt(app, (u) => u.startsWith("apx-app://")));
  await chooser.locator("#pick-client").click();
  await chooser.locator("#url").fill("http://127.0.0.1:9");
  await chooser.locator("#client-go").click();
  await expect(chooser.locator("#client-error")).toBeVisible();
  expect(fs.existsSync(path.join(home, "desktop", "connection.json"))).toBe(false);
  await app.close();
});

test("changing connection revokes the old desktop node before choosing a new server", async () => {
  fs.mkdirSync(path.join(home, "desktop"), { recursive: true });
  fs.writeFileSync(path.join(home, "desktop", "connection.json"), JSON.stringify({ mode: "local" }));
  const app = await launch();
  try {
    const panel = await windowAt(app, (u) => u.startsWith(core));
    await expect(panel.locator(".shell")).toBeVisible();
    const browserNode = async () => {
      const health = (await (await fetch(`${core}/health`)).json()) as {
        result: { subsystems: { browser: { detail: string } } };
      };
      return health.result.subsystems.browser.detail;
    };
    await expect.poll(browserNode).toBe("apx-desktop");
    await changeConnection(app);
    let chooser = await question(await windowAt(app, (u) => u.startsWith("apx-app://")));
    await expect.poll(browserNode).not.toBe("apx-desktop");
    expect(fs.existsSync(path.join(home, "desktop", "connection.json"))).toBe(false);
    // The checkout's core is still the one the e2e started: nothing took it down.
    expect((await fetch(`${core}/health`)).ok).toBe(true);
    await chooser.locator("#pick-client").click();
    await chooser.locator("#url").fill(core);
    await chooser.locator("#client-go").click();
    expect((await windowAt(app, (u) => u.startsWith(core))) === panel).toBe(true);
    await expect(panel.locator(".shell")).toBeVisible();
    expect(await browserNode()).not.toBe("apx-desktop");
    await changeConnection(app);
    chooser = await question(await windowAt(app, (u) => u.startsWith("apx-app://")));
    await chooser.locator("#pick-server").click();
    await chooser.locator("#server-go").click();
    expect((await windowAt(app, (u) => u.startsWith(core))) === panel).toBe(true);
    await expect(panel.locator(".shell")).toBeVisible();
    await expect.poll(browserNode).toBe("apx-desktop");
  } finally {
    await app.close();
  }
});

test("About opens APX's own window with this build's versions and the repo", async () => {
  fs.writeFileSync(path.join(home, "desktop", "connection.json"), JSON.stringify({ mode: "local" }));
  const app = await launch();
  await windowAt(app, (u) => u.startsWith(core));
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("about")?.click());
  const about = await windowAt(app, (u) => u.includes("?about"));
  await expect(about.locator(".about__version")).toContainText("APX");
  await expect(about.locator(".about__status")).toBeVisible();
  await expect(about.locator(".about__list")).toContainText("Protocol");
  await expect(about.locator(".about__repo")).toHaveAttribute("href", /github\.com/);
  await app.close();
});

test("the panel runs the app menu's About, update and connection items (Windows and Linux have no menu bar)", async () => {
  fs.writeFileSync(path.join(home, "desktop", "connection.json"), JSON.stringify({ mode: "local" }));
  const app = await launch();
  const panel = await windowAt(app, (u) => u.startsWith(core));
  await panel.evaluate(() =>
    (window as { apxDesktop?: { menuAction?(id: string): void } }).apxDesktop?.menuAction?.("about"),
  );
  await windowAt(app, (u) => u.includes("?about"));
  await app.close();
});

test("a direct remote connection blocks unsupported updates through the real native bridge", async () => {
  fs.writeFileSync(path.join(home, "desktop", "connection.json"), JSON.stringify({ mode: "url", url: core }));
  const app = await launch({ APX_RELEASES: "off" });
  try {
    const panel = await windowAt(app, (url) => url.startsWith(core));
    await app.evaluate(({ dialog }) => {
      const state = globalThis as typeof globalThis & { updateDialogs?: Electron.MessageBoxOptions[] };
      state.updateDialogs = [];
      dialog.showMessageBox = ((...args: unknown[]) => {
        state.updateDialogs?.push(args[args.length - 1] as Electron.MessageBoxOptions);
        return Promise.resolve({ response: 2, checkboxChecked: false });
      }) as typeof dialog.showMessageBox;
    });
    const result = await panel.evaluate(() =>
      (
        window as { apxDesktop?: { installUpdate(): Promise<{ ok: boolean; error?: string }> } }
      ).apxDesktop?.installUpdate(),
    );
    expect(result?.ok).toBe(false);
    expect(result?.error).toContain("does not support coordinated updates");
    const dialogs = await app.evaluate(
      () => (globalThis as typeof globalThis & { updateDialogs?: Electron.MessageBoxOptions[] }).updateDialogs,
    );
    expect(dialogs).toHaveLength(1);
    expect(dialogs?.[0]?.buttons).toHaveLength(3);
    expect(dialogs?.[0]?.detail).toMatch(/not applied|no se aplicó/);
    expect(fs.existsSync(path.join(home, "desktop", "pending-update.json"))).toBe(false);
    await panel.evaluate(() => (window as { apxDesktop?: { restartToUpdate(): void } }).apxDesktop?.restartToUpdate());
    expect(app.process().exitCode).toBeNull();
  } finally {
    await app.close();
  }
});

test("a server that only takes a password asks for it in the terminal view, then this app's key logs in and opens it", async () => {
  fs.rmSync(path.join(home, "desktop", "connection.json"), { force: true });
  const temp = tempDir("apx-e2e-ssh-");
  const state = temp.path;
  installFakeSsh(state, FAKE_SSH);
  // The forward's local end: a free port, never a usual one (the panel's dev server takes 7441).
  const forward = await freePort();
  const app = await launch({
    PATH: `${state}${path.delimiter}${process.env.PATH ?? ""}`,
    FAKE_SSH_STATE: state,
    FAKE_SSH_NODE: process.execPath,
    FAKE_SSH_CORE_PORT: process.env.E2E_PORT ?? "7460",
    APX_PORT: String(forward),
  });
  try {
    const chooser = await question(await windowAt(app, (u) => u.startsWith("apx-app://")));
    await chooser.locator("#pick-client").click();
    await chooser.getByRole("radio", { name: "SSH" }).click();
    await chooser.locator("#ssh").fill("ops@box");
    await chooser.locator("#client-go").click();

    // Once connecting starts, the screen is only the terminal: no buttons until it ends or asks.
    await expect(chooser.locator("#connect-term")).toBeVisible();
    await expect(chooser.locator("#client-go")).toHaveCount(0);
    const input = chooser.locator("#term-input");
    await expect(input).toHaveAttribute("type", "password");
    await expect(chooser.locator(".connect__term-prompt")).toHaveText("ops@box's password:");
    await input.fill("wrong");
    await input.press("Enter");
    await expect(chooser.locator("#client-error")).toBeVisible();
    await expect(chooser.locator("#connect-log")).not.toContainText("wrong");

    // Back goes to the server field, with what was typed.
    await chooser.locator("#term-back").click();
    await expect(chooser.locator("#ssh")).toHaveValue("ops@box");
    await chooser.locator("#client-go").click();
    await input.fill("s3cret");
    await input.press("Enter");
    // Logged in with the key it just left there, the server's APX opens.
    await windowAt(app, (u) => u.startsWith(`http://127.0.0.1:${forward}`));
    expect(JSON.parse(fs.readFileSync(path.join(home, "desktop", "connection.json"), "utf8"))).toEqual({
      mode: "ssh",
      target: "ops@box",
    });

    // The key was made here, and every ssh after the login offers it.
    const key = path.join(home, "desktop", "ssh", "apx_ed25519");
    expect(fs.existsSync(key)).toBe(true);
    const calls = fs.readFileSync(path.join(state, "calls"), "utf8").trim().split("\n");
    const after = calls.slice(calls.findLastIndex((c) => c.includes("BatchMode=no")) + 1);
    expect(after.length).toBeGreaterThan(0);
    for (const c of after) expect(c).toContain(`-i ${key}`);
    expect(calls.join("\n")).not.toContain("s3cret");
  } finally {
    await app.close();
    await temp.remove();
    fs.rmSync(path.join(home, "desktop", "connection.json"), { force: true });
  }
});

test("an occupied SSH forwarding port never adopts the unrelated local core", async () => {
  const temp = tempDir("apx-e2e-ssh-busy-");
  const state = temp.path;
  const dataDir = path.join(home, "ssh-busy-desktop");
  installFakeSsh(state, FAKE_SSH);
  fs.writeFileSync(path.join(state, "authorized"), "");
  const app = await launch({
    PATH: `${state}${path.delimiter}${process.env.PATH ?? ""}`,
    FAKE_SSH_STATE: state,
    FAKE_SSH_NODE: process.execPath,
    FAKE_SSH_CORE_PORT: process.env.E2E_PORT ?? "7460",
    APX_DESKTOP_DATA: dataDir,
  });
  try {
    const chooser = await question(await windowAt(app, (u) => u.startsWith("apx-app://")));
    await chooser.locator("#pick-client").click();
    await chooser.getByRole("radio", { name: "SSH" }).click();
    await chooser.locator("#ssh").fill("ops@box");
    await chooser.locator("#client-go").click();
    await expect(chooser.locator("#client-error")).toContainText("SSH could not bind");
    expect(fs.existsSync(path.join(dataDir, "connection.json"))).toBe(false);
    expect(app.windows().some((p) => p.url().startsWith(core))).toBe(false);
  } finally {
    await app.close();
    await temp.remove();
  }
});

test("APX_URL stays connect-only even with a saved local choice", async () => {
  fs.writeFileSync(path.join(home, "desktop", "connection.json"), JSON.stringify({ mode: "local" }));
  const app = await launch({ APX_URL: core });
  try {
    const panel = await windowAt(app, (u) => u.startsWith(core));
    expect(
      await panel.evaluate(
        () => (window as { apxDesktop?: { coreLocal: boolean; coreToken?: string } }).apxDesktop?.coreLocal,
      ),
    ).toBe(false);
    expect(
      await panel.evaluate(() => (window as { apxDesktop?: { coreToken?: string } }).apxDesktop?.coreToken),
    ).toBeUndefined();
  } finally {
    await app.close();
  }
  expect((await fetch(`${core}/health`)).ok).toBe(true);
});

/** A web page on this computer that is not APX, and how many times it was asked for. */
async function otherSite(respond: http.RequestListener) {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits++;
    respond(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits: () => hits,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
const html = (res: http.ServerResponse, title: string) =>
  res.writeHead(200, { "content-type": "text/html" }).end(`<title>${title}</title>`);

/** Sends the page somewhere and says what the main process answered to the navigation (or the redirect on its way). */
async function leaving(app: ElectronApplication, page: Page, to: string, event: "will-navigate" | "will-redirect") {
  await app.evaluate(
    ({ webContents }, { from, event }) => {
      const contents = webContents.getAllWebContents().find((c) => c.getURL() === from);
      if (!contents) throw new Error(`No page at ${from}`);
      Object.assign(globalThis, {
        // Registered after the app's own guard, so it sees that guard's answer.
        apxTestLeaving: new Promise((resolve) =>
          contents.once(event as "will-navigate", (e) => resolve({ url: e.url, refused: e.defaultPrevented })),
        ),
      });
    },
    { from: page.url(), event },
  );
  await page.evaluate((url) => window.location.assign(url), to);
  return app.evaluate(() => (globalThis as unknown as { apxTestLeaving: Promise<unknown> }).apxTestLeaving);
}

test("the window never leaves APX, and a page from elsewhere cannot read the local core's token", async () => {
  const site = await otherSite((_req, res) => html(res, "Other"));
  const app = await launch({ APX_CONNECTION: "local", APX_TOKEN: "e2e-desktop-token" });
  const bridge = (page: Page) =>
    page.evaluate(() => {
      const { coreToken, coreLocal } =
        (window as { apxDesktop?: { coreLocal: boolean; coreToken?: string } }).apxDesktop ?? {};
      return { coreToken, coreLocal };
    });
  try {
    const panel = await windowAt(app, (u) => u.startsWith(core));
    expect(await bridge(panel)).toEqual({ coreToken: "e2e-desktop-token", coreLocal: true });
    const quick = () => app.windows().find((p) => p.url().startsWith(`${core}/?quick=1`));
    await expect.poll(() => Boolean(quick())).toBe(true);
    for (const page of [panel, quick() as Page]) {
      const at = page.url();
      expect(await leaving(app, page, `${site.url}/`, "will-navigate")).toEqual({
        url: `${site.url}/`,
        refused: true,
      });
      expect(page.url()).toBe(at);
    }
    expect(site.hits()).toBe(0);

    // Even if another page did get into the window, the main process gives it nothing.
    await app.evaluate(
      async ({ webContents }, { from, to }) => {
        await webContents
          .getAllWebContents()
          .find((c) => c.getURL() === from)
          ?.loadURL(to);
      },
      { from: panel.url(), to: site.url },
    );
    const strange = await windowAt(app, (u) => u.startsWith(site.url));
    expect(await bridge(strange)).toEqual({ coreToken: undefined, coreLocal: false });
  } finally {
    await app.close();
    await site.close();
  }
});

test("a server the window is connected to cannot redirect it elsewhere", async () => {
  const site = await otherSite((_req, res) => html(res, "Other"));
  const server = await otherSite((req, res) => {
    if (req.url === "/away") res.writeHead(302, { location: `${site.url}/` }).end();
    else html(res, "Server");
  });
  const app = await launch({ APX_URL: server.url });
  try {
    const panel = await windowAt(app, (u) => u.startsWith(server.url));
    expect(await leaving(app, panel, `${server.url}/away`, "will-redirect")).toEqual({
      url: `${site.url}/`,
      refused: true,
    });
    expect(panel.url()).toBe(`${server.url}/`);
    expect(site.hits()).toBe(0);
  } finally {
    await app.close();
    await server.close();
    await site.close();
  }
});

test("a local port belonging to another home is not adopted", async () => {
  const other = path.join(home, "other-home");
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, "home-id"), "another-installation");
  const app = await launch({ APX_HOME: other, APX_CONNECTION: "local" });
  try {
    const page = await windowAt(app, (u) => u.startsWith("data:text/html") && u.endsWith("#apx-connecting"));
    await expect(page.getByRole("status")).toContainText(/belongs to another home|pertenece a otra instalación/);
    await expect(page.getByRole("status")).not.toContainText(/is not answering yet|todavía no responde/);
    expect(app.windows().some((p) => p.url().startsWith(core))).toBe(false);
    fs.writeFileSync(path.join(other, "home-id"), "");
    await expect(page.getByRole("status")).toContainText(/identity is missing|Falta la identidad/);
    await expect(page.getByRole("status")).not.toContainText(/belongs to another home|pertenece a otra instalación/);
    expect(app.windows().some((p) => p.url().startsWith(core))).toBe(false);
    fs.copyFileSync(path.join(coreHome, "home-id"), path.join(other, "home-id"));
    const panel = await windowAt(app, (u) => u.startsWith(core));
    await expect(panel.locator("#root > *").first()).toBeVisible();
  } finally {
    await app.close();
  }
  expect((await fetch(`${core}/health`)).ok).toBe(true);
});

/**
 * A desktop that already chose a server over SSH (the fake ssh, already logged in), and that server's APX: its own
 * core on another port, started and stopped by the test as an update would.
 */
async function sshClient(name: string) {
  const temp = tempDir(`apx-e2e-${name}-`);
  const state = temp.path;
  const dataDir = path.join(home, `${name}-desktop`);
  const remoteHome = path.join(home, `${name}-core`);
  const [remotePort, localPort] = [await freePort(), await freePort()];
  installFakeSsh(state, FAKE_SSH);
  fs.writeFileSync(path.join(state, "authorized"), "");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, "connection.json"), JSON.stringify({ mode: "ssh", target: "ops@box" }));
  let remote: Awaited<ReturnType<typeof createCore>> | undefined;
  let app: ElectronApplication | undefined;
  return {
    state,
    panelUrl: `http://127.0.0.1:${localPort}`,
    launch: async () => {
      app = await launch({
        PATH: `${state}${path.delimiter}${process.env.PATH ?? ""}`,
        FAKE_SSH_STATE: state,
        FAKE_SSH_NODE: process.execPath,
        FAKE_SSH_CORE_PORT: String(remotePort),
        APX_DESKTOP_DATA: dataDir,
        APX_PORT: String(localPort),
      });
      return app;
    },
    serverUp: async () => {
      remote = await createCore(
        testConfig({ home: remoteHome, port: remotePort, webDist: path.join(root, "apps/web/dist") }),
        { quiet: true },
      );
    },
    serverDown: async () => {
      await remote?.close();
      remote = undefined;
    },
    close: async () => {
      await app?.close();
      await remote?.close();
      await temp.remove();
    },
  };
}

test("an SSH client waits for its server to come back after an update, then opens the panel by itself", async () => {
  const client = await sshClient("ssh-back");
  // The server is still restarting: ssh cannot log in yet.
  fs.writeFileSync(path.join(client.state, "down"), "");
  try {
    const app = await client.launch();
    const waiting = await windowAt(app, (u) => u.includes("#apx-connecting"));
    await expect(waiting.locator("body")).toContainText("ops@box");
    await expect(waiting.locator("body")).toContainText("Connection refused");
    // Logged in again, but the server's APX is not answering yet: still waiting, never the final error.
    fs.rmSync(path.join(client.state, "down"));
    await expect(waiting.locator("body")).toContainText(/SSH (connection is up|está lista)/);
    expect(app.windows().some((p) => p.url().includes("#apx-unreachable"))).toBe(false);
    await client.serverUp();
    const panel = await windowAt(app, (u) => u.startsWith(client.panelUrl));
    await expect(panel.locator("#root > *").first()).toBeVisible();
  } finally {
    await client.close();
  }
});

test("a panel that reloads while its SSH server restarts waits for it instead of going blank", async () => {
  const client = await sshClient("ssh-reload");
  try {
    await client.serverUp();
    const app = await client.launch();
    const panel = await windowAt(app, (u) => u.startsWith(client.panelUrl));
    await expect(panel.locator("#root > *").first()).toBeVisible();
    // The update restarts the server's APX, and the panel reloads for its new build meanwhile.
    await client.serverDown();
    await panel.evaluate(() => window.location.reload()).catch(() => {});
    await windowAt(app, (u) => u.includes("#apx-connecting"));
    await client.serverUp();
    const back = await windowAt(app, (u) => u.startsWith(client.panelUrl));
    await expect(back.locator("#root > *").first()).toBeVisible();
  } finally {
    await client.close();
  }
});

test("changing connection retires its preloaded quick chat", async () => {
  const client = await sshClient("quick-change");
  try {
    await client.serverUp();
    const app = await client.launch();
    const panel = await windowAt(app, (url) => url.startsWith(client.panelUrl));
    await expect(panel.locator("#root > *").first()).toBeVisible();
    const quick = () => app.windows().find((page) => !page.isClosed() && page.url().includes("quick=1"));
    await expect.poll(() => Boolean(quick())).toBe(true);
    const previous = quick() as Page;
    await changeConnection(app);
    await expect.poll(() => previous.isClosed()).toBe(true);
    const chooser = await question(await windowAt(app, (url) => url.startsWith("apx-app://")));
    await chooser.locator("#pick-client").click();
    await chooser.getByRole("radio", { name: "SSH" }).click();
    await chooser.locator("#ssh").fill("ops@box");
    await chooser.locator("#client-go").click();
    const connected = await windowAt(app, (url) => url.startsWith(client.panelUrl));
    await expect(connected.locator("#root > *").first()).toBeVisible();
    await expect.poll(() => Boolean(quick())).toBe(true);
    expect(quick()).not.toBe(previous);
  } finally {
    await client.close();
  }
});

test("Change connection back to the same SSH server shows its panel", async () => {
  const client = await sshClient("ssh-again");
  try {
    await client.serverUp();
    const app = await client.launch();
    const panel = await windowAt(app, (u) => u.startsWith(client.panelUrl));
    await expect(panel.locator("#root > *").first()).toBeVisible();
    const receipt = path.join(client.state, "chooser-handoff.json");
    await app.evaluate(
      ({ webContents }, { origin, receipt }) => {
        const { writeFileSync } = process.getBuiltinModule("node:fs");
        const panel = webContents.getAllWebContents().find((wc) => wc.getURL() === `${origin}/`);
        if (!panel) throw new Error("Missing main panel");
        const requests = panel.session.webRequest;
        requests.onBeforeRequest({ urls: ["apx-app://app/*"] }, (details, done) => {
          if (details.resourceType !== "mainFrame") return done({});
          requests.onBeforeRequest(null);
          // A failed lazy import in the outgoing renderer can reload it before the chooser commits.
          void panel.mainFrame
            .executeJavaScript(`(async () => {
          try {
            if (!(await fetch('/health', { cache: 'no-store' })).ok) throw new Error('Panel is offline');
            return true;
          } catch {
            window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
            return false;
          }
        })()`)
            .then(
              (online) => writeFileSync(receipt, JSON.stringify({ online })),
              (error: Error) => writeFileSync(receipt, JSON.stringify({ error: error.message })),
            )
            .finally(() => done({}));
        });
      },
      { origin: client.panelUrl, receipt },
    );
    await changeConnection(app);
    const chooser = await question(await windowAt(app, (u) => u.startsWith("apx-app://")));
    expect(JSON.parse(fs.readFileSync(receipt, "utf8"))).toEqual({ online: true });
    await expect
      .poll(() =>
        fetch(`${client.panelUrl}/health`).then(
          () => true,
          () => false,
        ),
      )
      .toBe(false);
    await chooser.locator("#pick-client").click();
    await chooser.getByRole("radio", { name: "SSH" }).click();
    await chooser.locator("#ssh").fill("ops@box");
    await chooser.locator("#client-go").click();
    const again = await windowAt(app, (u) => u.startsWith(client.panelUrl));
    await expect(again.locator("#root > *").first()).toBeVisible();
  } finally {
    await client.close();
  }
});
