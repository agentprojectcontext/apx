// Whether an account answers other people, beside who answers there, and how an agent serves them; at desktop and phone
// width.
import { ACCOUNT_NAME, expect, open, rpc, test, until } from "./kit.ts";

type Channels = { channels: Array<{ id: string; owner_only?: boolean }> };
const TITLE = "Atiende a otras personas";
const ownerOnly = async () =>
  (await rpc<Channels>("channels.list")).channels.find((c) => c.id === "telegram")?.owner_only === true;

test("the owner turns off answering other people on one account, and on again", async ({ page }) => {
  await open(page, "#view=channels");
  await page.getByRole("button", { name: `Configuración de ${ACCOUNT_NAME.telegram}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Comportamiento/ }).click();
  const attends = dialog.getByRole("switch", { name: TITLE });
  await expect(attends).toBeChecked();
  await expect(dialog.getByText("Quién responde a tus contactos", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/others-on.png", animations: "disabled" });

  await attends.click();
  await expect(attends).not.toBeChecked();
  await expect(dialog.getByText("Quién responde a tus contactos", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: "test-results/others-off.png", animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await attends.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/others-phone.png", animations: "disabled" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await dialog.getByRole("button", { name: /^Guardar(?! y)/ }).click();
  await until(ownerOnly);

  await attends.click();
  await dialog.getByRole("button", { name: /^Guardar(?! y)/ }).click();
  await until(async () => !(await ownerOnly()));
});

test("the owner tells an agent how to serve other people, and it is kept", async ({ page }) => {
  await rpc("setup.finish", {});
  await rpc("agents.create", { slug: "front-desk", name: "Front desk", role: "Reception" });
  await open(page, "#project=~default&tab=team");
  const editor = page.getByRole("dialog", { name: "Editar a Front desk" });
  const edit = async () => {
    await page.locator(".teamcanvas__node", { hasText: "Front desk" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar" }).click();
    await editor.getByRole("button", { name: /^Con otras personas/ }).click();
  };
  await edit();
  await editor.getByLabel("Cómo atiende").fill("Ofrecé los dos planes.");
  await editor.getByLabel("Cómo atiende").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/others-guide.png" });
  await editor.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await until(
    async () =>
      (await rpc<{ text: string }>("channels.guide", { agent: "front-desk" })).text === "Ofrecé los dos planes.",
  );
  await edit();
  await expect(editor.getByLabel("Cómo atiende")).toHaveValue("Ofrecé los dos planes.");
  await page.setViewportSize({ width: 390, height: 844 });
  await editor.getByLabel("Cómo atiende").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/others-guide-phone.png" });
  await rpc("agents.archive", { agent: "front-desk" });
});
