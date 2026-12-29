// An email an agent drafts shows as a card: with a way to send it the owner sends it from the card after they
// confirm it and a few seconds they can undo; without one, the card opens it in their mail app.
import type { Page } from "@playwright/test";
import { expect, open, rpc, test } from "./kit.ts";

async function draftIn(page: Page) {
  const t = await rpc<{ id: string }>("threads.create", {
    kind: "loose",
    agent_id: "superagent",
    title: "Launch mail",
  });
  await open(page, `#view=inbox&thread=${t.id}`);
  const box = page.getByRole("textbox", { name: /^Escribile a/ });
  await box.fill("write an email to Dana");
  await box.press("Enter");
  const card = page.getByRole("main").locator(".mailcard");
  await expect(card.getByText("Friday launch")).toBeVisible();
  await expect(card.getByText("dana@example.com")).toBeVisible();
  await expect(card.getByText("The banner and the post are ready")).toBeVisible();
  return card;
}

test("a drafted email is sent from its card, and a send can be undone first", async ({ page }) => {
  await rpc("setup.finish", {});
  // Gmail is not reachable here: it stands as connected and its send is recorded.
  const sends: unknown[] = [];
  const signature = {
    text: "Acme Studio\nDesign & Strategy\nuser@example.com",
    html: '<table><tr><td style="color:#148c85;font-size:18px"><b>Acme Studio</b></td></tr><tr><td>Design &amp; Strategy<br><span style="color:#8678cd">user@example.com</span></td></tr></table>',
  };
  const receipt = { key: "k", at: new Date().toISOString(), via: "user@example.com", signature };
  let historical = false;
  await page.route("**/rpc/mail.routes", (route) =>
    route.fulfill({
      json: {
        ok: true,
        result: {
          routes: [
            {
              kind: "gmail",
              id: "gmail",
              label: "Gmail",
              address: "user@example.com",
              signature: sends.length ? { text: "Replacement" } : signature,
            },
            {
              kind: "channel",
              id: "mail",
              label: "Support",
              address: "support@example.com",
              signature: { text: "Acme support" },
            },
          ],
          sent: historical ? [{ ...receipt, signature: undefined }] : sends.length ? [receipt] : [],
        },
      },
    }),
  );
  await page.route("**/rpc/mail.send", async (route) => {
    sends.push(route.request().postDataJSON());
    await route.fulfill({
      json: { ok: true, result: receipt },
    });
  });
  const card = await draftIn(page);

  const preview = card.locator("iframe");
  await expect(preview).toHaveAttribute("sandbox", "");
  const heading = preview.contentFrame().locator("td").first();
  await expect(heading).toHaveCSS("color", "rgb(20, 140, 133)");
  await expect(card.getByText("Esta firma se agrega automáticamente.")).toBeVisible();
  const change = card.getByRole("button", { name: "Cambiar firma" });
  await change.click();
  const editor = page.getByRole("dialog", { name: "Cambiar firma" });
  await expect(editor.getByRole("switch")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  const switcher = card.getByRole("button", { name: "Enviar con", exact: true });
  await switcher.click();
  await page.getByText("Support · support@example.com", { exact: true }).click();
  await expect(preview).toHaveCount(0);
  await expect(card.getByText("Acme support")).toBeVisible();
  await switcher.click();
  await page.getByText("Gmail · user@example.com", { exact: true }).click();
  await expect(heading).toHaveText("Acme Studio");
  await capture("draft");
  // Sending asks first, naming the account it goes out from and who gets it; backing out sends nothing.
  const confirm = page.getByRole("dialog", { name: "Enviar" });
  await card.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(confirm).toContainText("user@example.com");
  await expect(confirm).toContainText("dana@example.com");
  await confirm.getByRole("button", { name: "Cancelar" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(card.getByText(/^Se envía en/)).toHaveCount(0);

  await card.getByRole("button", { name: "Enviar", exact: true }).click();
  await confirm.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(card.getByText(/^Se envía en \d s$/)).toBeVisible();
  await card.getByRole("button", { name: "Deshacer" }).click();
  await expect(card.getByRole("button", { name: "Enviar", exact: true })).toBeVisible();
  expect(sends).toHaveLength(0);

  await card.getByRole("button", { name: "Enviar", exact: true }).click();
  await confirm.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(card.getByText("Enviado desde user@example.com")).toBeVisible({ timeout: 10_000 });
  expect(sends).toHaveLength(1);
  expect(JSON.stringify(sends[0])).not.toContain("Acme");
  await expect(heading).toHaveText("Acme Studio");
  await expect(change).toHaveCount(0);
  expect(JSON.stringify(sends[0])).toContain("dana@example.com");
  await page.reload();
  await expect(card.getByText("Firma enviada con este correo")).toBeVisible();
  await expect(heading).toHaveText("Acme Studio");
  await expect(card.getByText("Replacement")).toHaveCount(0);
  await capture("sent");
  historical = true;
  await page.reload();
  await expect(card.getByText("Enviado desde user@example.com")).toBeVisible();
  await expect(card.locator(".mailcard__signature")).toHaveCount(0);

  async function capture(state: string) {
    for (const mode of ["light", "dark"]) {
      await page.evaluate((mode) => localStorage.setItem("apx.mode", mode), mode);
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 820 });
        await page.reload();
        await expect(heading).toBeVisible();
        await expect(preview.contentFrame().locator("html")).toHaveCSS("color-scheme", mode);
        await expect(preview.contentFrame().locator("body")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
        await card.screenshot({
          path: test.info().outputPath(`${state}-${width}-${mode}.png`),
          animations: "disabled",
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  }
});

test("without a way to send, a drafted email opens in the owner's mail app", async ({ page }) => {
  await rpc("setup.finish", {});
  const card = await draftIn(page);
  await expect(card.getByRole("button", { name: "Abrir en tu app de correo" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Enviar", exact: true })).toHaveCount(0);
  await card.getByRole("button", { name: "Abrir en…" }).click();
  for (const app of ["App de correo", "Gmail en la web", "Outlook en la web"])
    await expect(page.getByRole("menuitem", { name: app })).toBeVisible();
});
