import { type ElectronApplication, expect, test } from "@playwright/test";
import { tempDir } from "../../apps/core/src/testkit/platform.ts";
import { ALL_SLIDES } from "../../apps/web/src/shell/welcomeFilm.ts";
import { until } from "../specs/kit.ts";
import { chatPane, createSplitChats, dragChat } from "../split-chats.test-support.ts";
import { launchDesktop } from "./app-shell.test-support.ts";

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
