import path from "node:path";
import { fileURLToPath } from "node:url";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const width of [1440, 390]) {
  test(`Email Home preference saves, discards and survives editing servers at ${width}px`, async ({ page }) => {
    const env = await startCore({
      port: 0,
      webDist: fileURLToPath(new URL("../../apps/web/dist", import.meta.url)),
      llm: scriptedLlm(() => say("Ready")),
    });
    try {
      await env.client.call("setup.finish", {});
      await env.client.call("channels.set", {
        id: "work-email",
        channel: {
          type: "email",
          label: "Work email",
          enabled: false,
          agent_id: "superagent",
          email: {
            address: "user@example.com",
            imap: { host: "imap.example.com", port: 993, tls: "implicit" },
            smtp: { host: "smtp.example.com", port: 465, tls: "implicit" },
          },
        },
      });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${env.core.url}/#view=channels`);
      await page.getByRole("button", { name: "Configuración de Work email" }).click();
      const dialog = page.getByRole("dialog", { name: "Work email" });
      const toggle = dialog.getByRole("switch", { name: "Avisos en Home" });
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(
        dialog.locator(".acct__foot").getByRole("button", { name: /^Guardar(?: (⌘|Ctrl).*)?$/ }),
      ).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole("button", { name: "Guardar y cerrar" })).toBeInViewport({ ratio: 1 });
      expect(env.core.store.settings.read("channels")[0]?.email?.home_notices).toBeUndefined();
      await dialog.getByRole("button", { name: "Descartar", exact: true }).click();
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await dialog
        .locator(".acct__foot")
        .getByRole("button", { name: /^Guardar(?: (⌘|Ctrl).*)?$/ })
        .click();
      await expect.poll(() => env.core.store.settings.read("channels")[0]?.email?.home_notices).toBe(true);
      await dialog.getByRole("button", { name: "Cambiar servidores" }).click();
      const imap = dialog.getByRole("textbox", { name: "Correo entrante (IMAP) · Servidor" });
      await imap.fill("imap.northwind.example");
      await dialog.locator(".emailedit").getByRole("button", { name: "Guardar", exact: true }).click();
      await dialog
        .locator(".acct__foot")
        .getByRole("button", { name: /^Guardar(?: (⌘|Ctrl).*)?$/ })
        .click();
      await expect
        .poll(() => env.core.store.settings.read("channels")[0]?.email?.imap.host)
        .toBe("imap.northwind.example");
      expect(env.core.store.settings.read("channels")[0]?.email?.home_notices).toBe(true);
      await expect(toggle).toBeChecked();
      await toggle.scrollIntoViewIfNeeded();
      if (process.env.E2E_SHOTS)
        await page.screenshot({ path: path.join(process.env.E2E_SHOTS, `email-home-${width}.png`) });
      await toggle.click();
      await dialog.getByRole("button", { name: "Guardar y cerrar" }).click();
      await expect.poll(() => env.core.store.settings.read("channels")[0]?.email?.home_notices).toBe(false);
    } finally {
      try {
        if (!page.isClosed()) await page.goto("about:blank");
      } finally {
        await env.core.close();
        await env.cleanup();
      }
    }
  });
}
