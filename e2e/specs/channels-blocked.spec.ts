// Blocking on a channel account, among its contacts: several pasted at once, the ones that cannot be read stay in the box, and each can
// be let in again; at desktop and phone width.
import { ACCOUNT_NAME, expect, open, rpc, test, until, world } from "./kit.ts";

type Blocks = { blocks: Array<{ id: string; address: string; dropped: number }> };
const listed = async () => (await rpc<Blocks>("channels.blocks", { channel: "telegram" })).blocks;

test("the owner pastes who to block, fixes what was refused and lets one in again", async ({ page }) => {
  await open(page, "#view=channels");
  await page.getByRole("button", { name: `Configuración de ${ACCOUNT_NAME.telegram}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Contactos/ }).click();
  const blocked = dialog.getByRole("radio", { name: /^Bloqueados/ });
  await blocked.click();
  await expect(dialog.getByText("Nadie bloqueado en esta cuenta.")).toBeVisible();

  await dialog.getByRole("button", { name: "Bloquear a alguien" }).click();
  const box = dialog.getByRole("textbox", { name: "A quién bloquear" });
  await box.fill("@Spammer_One\n66012345, no es un usuario");
  await dialog.getByRole("button", { name: "Bloquear", exact: true }).click();
  const list = dialog.getByRole("list", { name: "Contactos" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByText("@spammer_one")).toBeVisible();
  await expect(box).toHaveValue("no es un usuario");
  await expect(dialog.getByText(/Sin bloquear, revisá/)).toBeVisible();
  await page.screenshot({ path: "test-results/blocked-refused.png" });

  // What a blocked person sends leaves only a number behind.
  await world.telegram({ id: 66012345, name: "Mallory" }, "words nobody reads");
  await until(async () => (await listed()).some((b) => b.dropped === 1));
  expect(JSON.stringify(await rpc("contacts.list"))).not.toContain("Mallory");
  expect(JSON.stringify(await rpc("pairing.list"))).not.toContain("Mallory");
  expect(JSON.stringify(await rpc("threads.list"))).not.toContain("Mallory");
  await dialog.getByRole("button", { name: /^Actividad/ }).click();
  await dialog.getByRole("button", { name: /^Contactos/ }).click();
  await blocked.click();
  await expect(list.getByText(/1 mensaje descartado/)).toBeVisible();
  await page.screenshot({ path: "test-results/blocked-desktop.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list.getByText("@spammer_one")).toBeVisible();
  await page.screenshot({ path: "test-results/blocked-phone.png" });

  await list.getByRole("button", { name: "Desbloquear a @spammer_one" }).click();
  await until(async () => (await listed()).map((b) => b.address).join() === "66012345");
  await list.getByRole("button", { name: "Desbloquear a 66012345" }).click();
  await expect(dialog.getByText("Nadie bloqueado en esta cuenta.")).toBeVisible();
});
