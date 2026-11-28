import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { tempDir } from "../../apps/core/src/testkit/platform.ts";
import { launchDesktop } from "./app-shell.test-support.ts";

test("normal quit cleans up after the preloaded quick chat was already destroyed", async () => {
  const sandbox = tempDir("apx-e2e-quit-");
  let desktop: ElectronApplication | undefined;
  try {
    desktop = await launchDesktop(sandbox.path);
    await expect.poll(() => desktop?.windows().some((page) => page.url().includes("quick=1"))).toBe(true);
    const receipt = path.join(sandbox.path, "quit.json");
    await desktop.evaluate(({ app, BrowserWindow }, output) => {
      const { writeFileSync } = process.getBuiltinModule("node:fs");
      const quick = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("quick=1"));
      const errors: string[] = [];
      let quickDestroyedBeforeCleanup = false;
      let willQuitFinished = false;
      app.prependListener("will-quit", () => {
        quickDestroyedBeforeCleanup = quick?.isDestroyed() === true;
      });
      process.on("uncaughtException", (error) => errors.push(error.message));
      app.on("will-quit", () => {
        willQuitFinished = true;
      });
      app.on("quit", () => {
        const tray = (globalThis as unknown as { apxTestTray?: { isDestroyed(): boolean } }).apxTestTray;
        writeFileSync(
          output,
          JSON.stringify({ errors, quickDestroyedBeforeCleanup, willQuitFinished, trayDestroyed: tray?.isDestroyed() }),
        );
      });
    }, receipt);
    await desktop.close();
    desktop = undefined;
    expect(JSON.parse(fs.readFileSync(receipt, "utf8"))).toEqual({
      errors: [],
      quickDestroyedBeforeCleanup: true,
      willQuitFinished: true,
      trayDestroyed: true,
    });
  } finally {
    await desktop?.close();
    await sandbox.remove();
  }
});
