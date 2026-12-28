// The owner's hats (DECISIONS.md#d-350): importing several at once, one project's, one turned off, how one works, the
// super-agent's review beside the list, and the Marketplace's. Desktop and phone width.

import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { expect, test } from "./kit.ts";

const FILE = `---\nname: Lijado\ndescription: Terminar piezas a mano\nhat: beanie\n---\n\n${Array.from(
  { length: 14 },
  (_, n) => `${n + 1}. Lijá en el sentido de la veta y limpiá el polvo antes de seguir.`,
).join("\n")}\n`;

test("hats are imported several at once, filtered, turned off and reviewed", async ({ page }, info) => {
  test.setTimeout(120_000);
  const h = await hatsProject({ port: 0 });
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled" });
  const wide = () => page.setViewportSize({ width: 1440, height: 900 });
  const both = async (name: string) => {
    await shot(`${name}-pc`);
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(`${name}-tel`);
    await wide();
  };
  const listed = async () => (await h.call("hats.list", {})).hats;
  try {
    await h.apply();
    await h.call("setup.finish", {});
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await wide();
    await page.goto(`${h.env.core.url}/#view=hats`);
    const hats = page.getByRole("region", { name: "Sombreros", exact: true });
    await expect(hats.getByRole("heading", { name: "Sombreros", exact: true })).toBeVisible();
    const before = (await listed()).length;

    await hats.getByRole("button", { name: "Importar" }).click();
    const box = page.getByRole("dialog", { name: "Importar sombreros" });
    await expect(box.getByRole("checkbox").first()).toBeVisible();
    expect(await box.getByRole("checkbox").count()).toBeGreaterThan(30);
    await both("1-importar");
    await box.locator('input[type="file"]').setInputFiles([
      { name: "lijado.md", mimeType: "text/markdown", buffer: Buffer.from(FILE) },
      { name: "foto.md", mimeType: "text/markdown", buffer: Buffer.from([0, 1, 2]) },
    ]);
    await expect(page.getByText("No se pudo leer un texto en: foto.md")).toBeVisible();
    await box.getByRole("checkbox", { name: /^Sales/ }).click();
    await box.getByRole("button", { name: "Ver cómo trabaja Lijado" }).click();
    await both("2-elegidos");
    await box.getByRole("button", { name: "Sumar 2 sombreros" }).click();
    await expect(box).toBeHidden();
    expect((await listed()).length).toBe(before + 2);

    // One hat: what it uses on top, its long text cut until asked for.
    await hats.getByRole("button", { name: /^Lijado/ }).click();
    const one = page.getByRole("article", { name: "Lijado" });
    await expect(one.getByRole("heading", { name: "Dónde se usa" })).toBeVisible();
    await both("3-uno");
    await one.getByRole("button", { name: "Ver más" }).click();
    await expect(one.getByRole("button", { name: "Ver menos" })).toBeVisible();
    await one.getByRole("button", { name: "Más de Lijado" }).click();
    await expect(page.getByRole("menuitem", { name: "Descargar" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /acceso rápido|se sacó/ })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Apagar" }).click();
    // Out of the list; the button at its foot shows the ones turned off.
    await expect(hats.getByRole("button", { name: /^Lijado/ })).toHaveCount(0);
    await hats.getByRole("button", { name: "Mostrar apagados (1)" }).click();
    await expect(hats.getByRole("region", { name: "Apagados" }).getByText("Lijado")).toBeVisible();
    expect((await listed()).find((x) => x.name === "Lijado")?.off).toBe(true);
    await both("4-apagado");

    // Only a project's: its own and the ones it uses.
    await hats.getByRole("combobox", { name: "Mostrar los sombreros de" }).click();
    await page.getByRole("option", { name: "Acme" }).click();
    await expect(hats.getByRole("button", { name: /^Writes the copy/ })).toBeVisible();
    await expect(hats.getByRole("button", { name: /^Lijado/ })).toHaveCount(0);
    await both("5-proyecto");

    await hats.getByRole("button", { name: /^Revisar con/ }).click();
    await shot("6-menu-pc");
    await page.getByRole("menuitem", { name: "Revisar todos ahora" }).click();
    const chat = page.getByRole("complementary", { name: "Revisión de sombreros" });
    await expect(chat.getByText("Revisá todos mis sombreros", { exact: false })).toBeVisible();
    await expect(chat.getByText("ok", { exact: true })).toBeVisible();
    await both("6-revisar");
    await chat.getByRole("button", { name: "Cerrar" }).click();
    await expect(chat).toBeHidden();
    await expect
      .poll(() =>
        h.store.threads.list({ include_archived: true }).some((t) => t.title === "Revisión de sombreros" && t.archived),
      )
      .toBe(true);

    // Or their own question: the chat opens empty with the cursor in it.
    await hats.getByRole("button", { name: /^Revisar con/ }).click();
    await page.getByRole("menuitem", { name: "Preguntarle otra cosa" }).click();
    await expect(chat.getByRole("textbox")).toBeFocused();
    await expect(chat.getByText("Revisá todos mis sombreros", { exact: false })).toHaveCount(0);
    // Under a narrow chat's box, everything on one line.
    const foot = await chat.locator(".chat__composer-foot > *:visible").evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return r.top + r.height / 2;
      }),
    );
    expect(foot.length).toBeGreaterThan(1);
    expect(Math.max(...foot) - Math.min(...foot)).toBeLessThan(4);
    await both("7-pregunta");

    await page.goto(`${h.env.core.url}/#view=marketplace`);
    await page.getByRole("navigation", { name: "Marketplace" }).getByRole("button", { name: "Sombreros" }).click();
    await expect(page.getByRole("checkbox", { name: /^Sales/ })).toBeDisabled();
    await both("8-marketplace");
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});

test("picking who to talk to leaves the cursor in the message box", async ({ page }) => {
  const h = await hatsProject({ port: 0 });
  try {
    await h.apply();
    await h.call("setup.finish", {});
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await page.goto(`${h.env.core.url}/#view=inbox`);
    await page.getByRole("main").getByRole("combobox", { name: "Nuevo chat" }).first().click();
    await page.getByRole("option", { name: /Rosa/ }).first().click();
    const field = page.locator(".chat__composer textarea");
    await expect(field).toBeFocused();
    await page.keyboard.type("hola");
    await expect(field).toHaveValue("hola");
    await expect(page.getByRole("option")).toHaveCount(0);
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
