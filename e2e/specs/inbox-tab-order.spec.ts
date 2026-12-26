// The owner puts the Inbox's tabs in their order: dragging one over another, or from its right-click menu. It is kept.
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

test("the Inbox's tabs are put in order by dragging or from their menu, and stay so", async ({ page }, info) => {
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Ready.")) });
  try {
    await env.client.call("setup.finish", {});
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${env.core.url}/?lang=es#view=inbox`);
    const tabs = page.getByRole("radiogroup", { name: "Mostrar" }).getByRole("radio");
    const names = async () => (await tabs.allTextContents()).map((n) => n.replace(/\d+/g, "").trim());
    await expect.poll(names).toEqual(["Chats", "Rutinas", "Tareas"]);

    const tasks = tabs.filter({ hasText: "Tareas" });
    const chats = tabs.filter({ hasText: "Chats" });
    const box = await chats.boundingBox();
    if (!box) throw new Error("no tab");
    await tasks.hover();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width, box.y + box.height / 2, { steps: 6 });
    await page.mouse.move(box.x + 6, box.y + box.height / 2, { steps: 4 });
    await expect(chats).toHaveClass(/is-drop-before/);
    await page.screenshot({ path: info.outputPath("arrastrando.png"), clip: { x: 0, y: 0, width: 700, height: 300 } });
    await page.mouse.up();
    await expect.poll(names).toEqual(["Tareas", "Chats", "Rutinas"]);
    // Moving one does not turn to it.
    await expect(chats).toBeChecked();
    await page.screenshot({ path: info.outputPath("ordenadas.png"), clip: { x: 0, y: 0, width: 700, height: 300 } });

    await tasks.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Mover a la izquierda" })).toBeDisabled();
    await page.getByRole("menuitem", { name: "Mover a la derecha" }).click();
    await expect.poll(names).toEqual(["Chats", "Tareas", "Rutinas"]);

    await page.reload();
    await expect.poll(names).toEqual(["Chats", "Tareas", "Rutinas"]);
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
