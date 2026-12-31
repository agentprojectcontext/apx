import { expect, newChannel, open, pickApp, rpc, test } from "./kit.ts";

test("Instagram shows a draft-only social channel and needs distinct webhook fields", async ({ page }) => {
  await rpc("setup.finish", {});
  await open(page);
  await newChannel(page);
  await pickApp(page, "Instagram");
  const dialog = page.getByRole("dialog", { name: "Conectar Instagram" });
  await expect(dialog.getByText(/Solo borradores en APX/)).toBeVisible();
  const connect = dialog.getByRole("button", { name: "Conectar", exact: true });
  await expect(connect).toBeDisabled();
  await dialog.getByLabel("ID de la cuenta de Instagram", { exact: true }).fill("17855555555555555");
  await dialog.getByLabel("Clave secreta de la app de Instagram", { exact: true }).fill("ab".repeat(16));
  await expect(connect).toBeDisabled();
  await dialog.getByLabel("Token de verificación", { exact: true }).fill("example-verify-token");
  await expect(connect).toBeEnabled();
});

test("use saved variables in a social channel without showing their values", async ({ page }) => {
  await rpc("setup.finish", {});
  const secret = "cd".repeat(16);
  const { project } = await rpc<{ project: { id: string } }>("projects.create", { name: "Northwind channel" });
  await rpc("secrets.set", { name: "TEST_IG_SECRET", project: project.id, value: secret });
  await rpc("secrets.set", { name: "TEST_IG_SECRET", value: "invalid-global-value" });
  await rpc("secrets.set", { name: "TEST_IG_VERIFY", value: "verify-token-for-e2e" });
  try {
    await open(page);
    await newChannel(page);
    await pickApp(page, "Instagram");
    const dialog = page.getByRole("dialog", { name: "Conectar Instagram" });
    await dialog.getByLabel("ID de la cuenta de Instagram", { exact: true }).fill("17855555555555555");
    for (const [label, name] of [
      ["Clave secreta de la app de Instagram", "TEST_IG_SECRET"],
      ["Token de verificación", "TEST_IG_VERIFY"],
    ]) {
      await dialog.getByRole("button", { name: `Usar una variable ${label}` }).click();
      const scoped = name === "TEST_IG_SECRET";
      if (scoped) await expect(page.getByRole("option", { name: `${name} · Global` })).toBeVisible();
      await page.getByRole("option", { name: `${name} · ${scoped ? "Northwind channel" : "Global"}` }).click();
      await expect(
        dialog.getByText(`secret://${scoped ? `~${project.id}/` : ""}${name}`, { exact: true }),
      ).toBeVisible();
    }
    await expect(dialog).not.toContainText(secret);
    await dialog.getByRole("button", { name: "Conectar", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "¿Quién atiende?" })).toBeVisible();
  } finally {
    await rpc("secrets.set", { name: "TEST_IG_SECRET", project: project.id, value: null });
    await rpc("secrets.set", { name: "TEST_IG_SECRET", value: null });
    await rpc("secrets.set", { name: "TEST_IG_VERIFY", value: null });
  }
});
