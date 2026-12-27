// A page an agent runs on this computer (DECISIONS.md#d-351): its link says where it opens, and one that stopped says so.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, open, test } from "./kit.ts";

test("a preview's link opens beside the chat or in the owner's browser, and says when it is not running", async ({
  page,
}, info) => {
  const server = http.createServer((_q, r) => r.setHeader("content-type", "text/html").end("<h1>Visor</h1>"));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  await open(page);
  const box = page.getByRole("textbox", { name: /^Escribile a/ });
  await box.fill(`Dejé abierto el [Visor del taller](${url}) para que lo mires`);
  await box.press("Enter");
  const chat = page.locator(".transcript");
  const link = chat.getByRole("button", { name: "Visor del taller" }).last();
  await expect(link).toBeVisible();
  await link.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("link-pc.png"), animations: "disabled" });
  const outside = page.waitForEvent("popup");
  await chat.getByRole("button", { name: "Abrir en el navegador predeterminado" }).last().click();
  await expect((await outside).getByRole("heading", { name: "Visor" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await link.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("link-tel.png"), animations: "disabled" });
  await page.setViewportSize({ width: 1280, height: 844 });
  await new Promise((ok) => {
    server.close(ok);
    server.closeAllConnections();
  });
  await link.click();
  await expect(page.getByText("Esa página no está funcionando ahora", { exact: false })).toBeVisible();
});
