// How a turn ended reads in the owner's language in the lists, though the core keeps that line in English.
import { expect, open, rpc, test, until } from "./kit.ts";

for (const scheme of ["light", "dark"] as const)
  test(`the search says why a turn failed in the owner's language (${scheme})`, async ({ page }, info) => {
    await rpc("setup.finish", {});
    const title = `Northwind price list ${scheme}`;
    const chat = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "superagent", title });
    await rpc("threads.send", { thread: chat.id, text: "lose the connection while comparing the lists" });
    const read = async () =>
      (await rpc<{ thread: { state: string; preview: string } }>("threads.get", { thread: chat.id })).thread;
    await until(async () => (await read()).state === "failed");
    expect((await read()).preview).toContain("Could not finish");
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, "#view=inbox");
    await page.keyboard.press("ControlOrMeta+k");
    await page.locator(".palette__input").fill(title);
    const row = page.getByRole("option").filter({ hasText: title });
    await expect(row).toContainText("No se pudo llegar al proveedor del modelo: sin conexión.");
    await expect(row).not.toContainText("Could not finish");
    await page.screenshot({ path: info.outputPath("search.png") });
  });
