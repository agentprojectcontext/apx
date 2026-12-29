import { type ElectronApplication, expect, test } from "@playwright/test";
import { tempDir } from "../../apps/core/src/testkit/platform.ts";
import { ALL_SLIDES } from "../../apps/web/src/shell/welcomeFilm.ts";
import { rpc, until } from "../specs/kit.ts";
import { chatPane, createSplitChats, dragChat } from "../split-chats.test-support.ts";
import { launchDesktop, nativeTabBounds } from "./app-shell.test-support.ts";

test("Desktop keeps three dragged conversations and their composers in one native window", async () => {
  const sandbox = tempDir("apx-split-desktop-");
  let app: ElectronApplication | undefined;
  try {
    const [a, b, c] = await createSplitChats();
    app = await launchDesktop(sandbox.path);
    const core = `http://127.0.0.1:${process.env.E2E_PORT ?? 7460}`;
    const main = await until(async () =>
      app?.windows().find((p) => p.url().startsWith(core) && !p.url().includes("quick=1")),
    );
    await main.evaluate(
      ({ seen, id }) => {
        localStorage.setItem("apx.corner", JSON.stringify({ discord: true, star: true, welcomeSeen: seen }));
        location.hash = `#thread=${id}`;
        location.reload();
      },
      { seen: ALL_SLIDES, id: a },
    );
    await app.evaluate(({ BaseWindow, BrowserWindow }) => {
      BaseWindow.getAllWindows()
        .find((win) => !(win instanceof BrowserWindow))
        ?.setSize(1560, 960);
    });
    const box = (id: string) => chatPane(main, id).getByRole("textbox", { name: /^Escribile a|^Message/ });
    await box(a).fill("Northwind native draft");
    await dragChat(main, b);
    await expect(main.locator("[data-chat-pane]")).toHaveCount(2);
    await box(b).fill("Acme native draft");
    // A third column would leave the windows too narrow at this size: it opens under the second.
    await dragChat(main, c, { zone: "bottom" });
    await expect(main.locator("[data-chat-pane]")).toHaveCount(3);
    await box(c).fill("Release native draft");
    await expect(box(a)).toHaveValue("Northwind native draft");
    await expect(box(b)).toHaveValue("Acme native draft");
    await box(b).press("Enter");
    await expect(chatPane(main, b).getByText("Got it: Acme native draft", { exact: true })).toBeVisible();
    await expect(box(a)).toHaveValue("Northwind native draft");
    await expect(box(c)).toHaveValue("Release native draft");
    await main.screenshot({ path: test.info().outputPath("desktop-three-chats.png") });
    await chatPane(main, b)
      .getByRole("button", { name: /^(Cerrar ventana:|Close window:)/ })
      .click();
    await chatPane(main, a)
      .getByRole("button", { name: /^(Cerrar ventana:|Close window:)/ })
      .click();
    await expect(main.locator("[data-chat-pane]")).toHaveCount(1);
    await expect(box(c)).toHaveValue("Release native draft");
  } finally {
    await app?.close();
    await sandbox.remove();
  }
});

test("the native browser follows the expanded view and keeps the page loaded when hidden", async () => {
  const sandbox = tempDir("apx-expand-desktop-");
  let app: ElectronApplication | undefined;
  try {
    const [a, b] = await createSplitChats();
    const desktop = await launchDesktop(sandbox.path);
    app = desktop;
    const core = `http://127.0.0.1:${process.env.E2E_PORT ?? 7460}`;
    const main = await until(async () =>
      desktop.windows().find((p) => p.url().startsWith(core) && !p.url().includes("quick=1")),
    );
    await main.evaluate(
      ({ seen, id }) => {
        localStorage.setItem("apx.corner", JSON.stringify({ discord: true, star: true, welcomeSeen: seen }));
        location.hash = `#thread=${id}`;
        location.reload();
      },
      { seen: ALL_SLIDES, id: a },
    );
    await desktop.evaluate(({ BaseWindow, BrowserWindow }) => {
      BaseWindow.getAllWindows()
        .find((win) => !(win instanceof BrowserWindow))
        ?.setSize(1560, 960);
    });
    await expect(chatPane(main, a).getByRole("textbox", { name: /^Escribile a|^Message/ })).toBeVisible();
    await main.locator(`[data-chat-drag="${b}"] .apx-convrow`).click({ button: "right" });
    await main.getByRole("menuitem", { name: /^(Abrir en vista dividida|Open in split view)$/ }).click();
    const pa = chatPane(main, a);
    const pb = chatPane(main, b);
    const openBrowser = async () => {
      await pa.getByRole("button", { name: /^(Abrir panel lateral|Open side panel)$/ }).click();
      await main.getByRole("menuitem", { name: /^(Navegador|Browser)\b/ }).click();
    };
    const expand = async (pane: typeof pa) => {
      await pane.locator(".chatpane__name").hover();
      await pane.getByRole("button", { name: /^(Expandir vista dividida|Expand split view)$/ }).click();
    };
    const restore = main.getByRole("button", { name: /^(Mostrar 1 vista oculta|Show 1 hidden view)$/ });
    const side = main.locator(`[data-pane-side="${a}"]`);
    const slot = side.locator(".browser__page--native");
    const url = `http://127.0.0.1:${process.env.E2E_CONTROL_PORT ?? 7461}/info`;
    await until(async () => {
      const health = await rpc<{ subsystems: { browser: { detail: string } } }>("system.health");
      return health.subsystems.browser.detail === "apx-desktop";
    });
    const { tab } = await rpc<{ tab: string }>("browser.open", { url, by: "e2e" });
    const readPage = (mark: boolean) =>
      desktop.evaluate(
        async ({ webContents }, { url, mark }) => {
          const tab = webContents.getAllWebContents().find((wc) => wc.getURL() === url);
          return tab?.executeJavaScript(
            mark ? "document.body.dataset.splitFixture = 'still here'" : "document.body.dataset.splitFixture",
          );
        },
        { url, mark },
      );
    const fits = async () => {
      const bounds = await slot.boundingBox();
      if (!bounds) throw new Error("The embedded browser must have a slot");
      expect(await nativeTabBounds(desktop)).toEqual({
        on: "top",
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      });
    };
    try {
      await openBrowser();
      await expect(fits).toPass();
      await expect.poll(() => readPage(true)).toBe("still here");
      const dom = await slot.elementHandle();
      await expand(pb);
      await expect(pa).toBeHidden();
      await expect(side).toBeHidden();
      await expect.poll(async () => (await nativeTabBounds(desktop))?.on).toBe("behind");
      expect(await readPage(false)).toBe("still here");
      await restore.click();
      await expect(fits).toPass();
      expect(await slot.evaluate((node, prior) => node === prior, dom)).toBe(true);
      await dom.dispose();

      await expand(pa);
      await expect(pb).toBeHidden();
      await expect(fits).toPass();
      await side.getByRole("button", { name: /^(Cerrar panel|Close panel)$/ }).click();
      await expect(slot).toHaveCount(0);
      await expect(restore).toBeVisible();
      await openBrowser();
      await expect(fits).toPass();
      expect(await readPage(false)).toBe("still here");
      await main.screenshot({ path: test.info().outputPath("expanded-native-browser.png") });
      await restore.click();
      await expect(pb).toBeVisible();
      await expect(fits).toPass();
    } finally {
      await rpc("browser.close", { tab });
    }
  } finally {
    await app?.close();
    await sandbox.remove();
  }
});
