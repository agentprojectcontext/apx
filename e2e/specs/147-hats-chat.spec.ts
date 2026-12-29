import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { expect, test } from "./kit.ts";

test('a chat shows the hat it has on, "@" offers them and its header changes it', async ({ page }, info) => {
  const h = await hatsProject({ port: 0 });
  try {
    await h.apply();
    await h.call("setup.finish", {});
    const chat = await h.chat();
    const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${h.env.core.url}/#thread=${chat}`);
    const input = page.getByRole("textbox", { name: /^Escribile a/ });
    const header = page.locator(".chat__header");
    await expect(input).toBeVisible();
    // The project has hats to put on and this chat goes without one: its header says so.
    await expect(header.getByRole("button", { name: "Sombrero de este chat: Sin sombrero" })).toBeVisible();
    await expect(header.locator(".apx-hat")).toHaveCount(0);

    await input.fill("@");
    const rows = page.getByRole("option");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("Sombrero");
    await shot("offers-1280");
    await input.fill("@wri");
    await expect(rows).toHaveCount(1);
    await input.press("Enter");
    await expect(input).toHaveValue("@writer ");
    await input.pressSequentially("Say hello to Northwind");
    await input.press("Enter");

    const chip = header.getByRole("button", { name: "Sombrero de este chat: Writes the copy" });
    await expect(chip).toContainText("Writes the copy");
    // Its drawing, on the button and on the agent's head.
    await expect(chip.locator(".apx-hat")).toBeVisible();
    await expect(header.locator(".apx-hat--worn")).toBeVisible();
    await h.env.settle(chat);
    // The chat says it, and its row in the list wears it with nothing written over the title.
    await expect(page.locator(".noticeline.is-hat")).toHaveText("Rosa se puso el sombrero de Writes the copy");
    const face = page.locator(".threadrow").filter({ has: page.locator(".apx-hat--worn") });
    await expect(face).toHaveCount(1);
    const spoken = await face.getByText("Sombrero", { exact: false }).first().boundingBox();
    expect(spoken?.width ?? 0).toBeLessThanOrEqual(1);
    await chip.click();
    await expect(page.getByRole("menuitem", { name: /Checks the copy/ })).toBeEnabled();
    await shot("menu-1280");
    await page.getByRole("menuitem", { name: /Checks the copy/ }).click();
    await expect(header.getByRole("button", { name: "Sombrero de este chat: Checks the copy" })).toBeVisible();

    // One click takes it off, and "@" puts it back.
    await header.getByRole("button", { name: "Sacarle Checks the copy" }).click();
    await expect(header.getByRole("button", { name: "Sombrero de este chat: Sin sombrero" })).toBeVisible();
    await expect(header.getByRole("button", { name: /^Sacarle/ })).toHaveCount(0);
    await header.getByRole("button", { name: "Sombrero de este chat: Sin sombrero" }).click();
    await page.getByRole("menuitem", { name: /Checks the copy/ }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await input.fill("@");
    await expect(rows).toHaveCount(2);
    await shot("offers-390");
    await input.fill("");
    const phone = page.getByRole("button", { name: "Sombrero de este chat: Checks the copy" });
    await phone.click();
    await expect(page.getByRole("menuitem", { name: "Sacarse el sombrero" })).toBeEnabled();
    await shot("menu-390");
    await page.getByRole("menuitem", { name: "Sacarse el sombrero" }).click();
    await expect(page.getByRole("button", { name: "Sombrero de este chat: Sin sombrero" })).toBeVisible();
    expect(h.store.threads.context(chat).hat).toBeUndefined();

    // The super-agent keeps its own way of working: no hats in its chats, here or anywhere.
    await page.goto(`${h.env.core.url}/#thread=${await h.chat(h.project, "superagent")}`);
    await input.fill("@");
    await expect(rows).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Sombrero/ })).toHaveCount(0);

    // A project that did not switch offers no hats.
    const plain = await h.register("Northwind", {});
    await page.goto(`${h.env.core.url}/#thread=${await h.chat(plain.project, "superagent")}`);
    await input.fill("@");
    await expect(rows).toHaveCount(0);
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});

test('"@" also offers the hats the owner wrote and lets this project use', async ({ page }) => {
  const h = await hatsProject({ port: 0 });
  try {
    await h.apply();
    await h.call("setup.finish", {});
    const { hat } = await h.call("hats.save", { name: "Design", instructions: "Leave room.", shape: "beret" });
    await h.call("projects.hats_pick", { project: h.project, hats: [hat.id] });
    await page.goto(`${h.env.core.url}/#thread=${await h.chat()}`);
    const input = page.locator(".chat__composer textarea");
    await input.fill("@");
    await expect(page.getByRole("option")).toHaveCount(3);
    await page.getByRole("option", { name: /Design/ }).click();
    await expect(input).toHaveValue("@Design ");
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
