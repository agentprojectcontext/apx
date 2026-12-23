import fs from "node:fs";
import path from "node:path";
import { expect, open, rpc, test, world } from "./kit.ts";

test("the chat's folder sits under the composer: copied, changed for another and taken back", async ({
  page,
  context,
}) => {
  await rpc("setup.finish");
  const work = path.join((await world.info()).dir, "folders");
  const [store, other] = ["acme-store", "acme-blog"].map((n) => path.join(work, n)) as [string, string];
  for (const dir of [store, other]) fs.mkdirSync(dir, { recursive: true });
  const { project } = await rpc<{ project: { id: string } }>("projects.register", { path: store, init: true });
  const { agents } = await rpc<{ agents: { id: string; kind?: string }[] }>("agents.list");
  const thread = await rpc<{ id: string }>("threads.create", {
    kind: "loose",
    agent_id: agents.find((a) => a.kind === "secretary")?.id,
    title: "Price page",
    project_id: project.id,
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, `#thread=${thread.id}`);

  await page.getByRole("button", { name: "Carpeta: acme-store" }).click();
  await page.getByRole("menuitem", { name: "Copiar ruta" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("acme-store");

  await page.getByRole("button", { name: "Carpeta: acme-store" }).click();
  await page.getByRole("menuitem", { name: "Cambiar carpeta…" }).click();
  const dialog = page.getByRole("dialog", { name: "Cambiar la carpeta del chat" });
  await dialog.getByLabel("Carpeta", { exact: true }).fill(other);
  await dialog.getByRole("button", { name: "Cambiar", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: "Carpeta: acme-blog" }).click();
  await page.getByRole("menuitem", { name: "Volver a la carpeta de siempre" }).click();
  await expect(page.getByRole("button", { name: "Carpeta: acme-store" })).toBeVisible();

  // The simple panel leaves it out.
  await rpc("panel.set_mode", { mode: "simple" });
  await expect(page.locator(".folderchip")).toHaveCount(0);
  await rpc("panel.set_mode", { mode: "advanced" });
});
