import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { say, scriptedLlm } from "../../apps/core/src/engine/testkit.ts";
import { SUPER_AGENT_ID } from "../../packages/protocol/src/constants.ts";
import { expect, test } from "./kit.ts";

for (const width of [1280, 390]) {
  test(`the owner's hats can be worn in Home and saved on a routine (${width}px)`, async ({ page }, info) => {
    const llm = scriptedLlm(() => say("SKIP"));
    const h = await hatsProject({ port: 0, llm });
    try {
      await h.apply();
      await h.call("setup.finish", {});
      const { hat } = await h.call("hats.save", {
        name: "Ledger",
        instructions: "Double-check the balance.",
        shape: "beret",
      });
      const off = await h.call("hats.save", { name: "Dormant", instructions: "Not for this run." });
      await h.call("hats.off", { hats: [off.hat.id], off: true });
      const chat = await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID });
      const routine = await h.call("routines.set", {
        name: "Check receipts",
        agent: SUPER_AGENT_ID,
        prompt: "Check receipts",
        pre_command: "echo baseline",
        schedule: { kind: "manual" },
        autonomy: "manual",
      });
      const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}-${width}.png`) });
      await page.addInitScript(() => {
        if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
      });
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${h.env.core.url}/#thread=${chat.id}`);
      const bare = page.getByRole("button", { name: "Sombrero de este chat: Sin sombrero" });
      await bare.click();
      await expect(page.getByRole("menuitem", { name: /Dormant|Writes the copy/ })).toHaveCount(0);
      await shot("home-hats");
      await page.getByRole("menuitem", { name: /Ledger/ }).click();
      await expect(page.getByRole("button", { name: "Sombrero de este chat: Ledger" })).toBeVisible();
      await page.getByRole("button", { name: "Sacarle Ledger" }).click();
      await expect(bare).toBeVisible();

      await page.goto(`${h.env.core.url}/#view=routines`);
      await page
        .getByRole("button", { name: /Check receipts/ })
        .first()
        .click();
      await page.getByRole("button", { name: "Editar rutina" }).first().click();
      const editor = page.getByRole("dialog", { name: "Editar rutina" });
      await editor.getByRole("combobox", { name: "Agente" }).click();
      await expect(page.getByRole("option", { name: /Dormant|Writes the copy/ })).toHaveCount(0);
      await shot("routine-hats");
      await page.getByRole("option", { name: /Ledger/ }).click();
      await expect(editor.getByRole("combobox", { name: "Agente" })).toContainText("Ledger");
      await editor.getByRole("button", { name: "Guardar" }).click();
      await expect(editor).toBeHidden();
      const saved = (await h.call("routines.list", {})).routines.find((item) => item.id === routine.id);
      expect(saved).toMatchObject({
        id: routine.id,
        agent_id: hat.id,
        schedule: routine.schedule,
        pre_command: routine.pre_command,
        autonomy: routine.autonomy,
      });
      expect(saved?.project_id).toBeUndefined();
      const run = await h.call("routines.run", { routine: routine.id });
      await h.env.settle(run.thread_id);
      const { thread } = await h.call("threads.get", { thread: run.thread_id });
      expect(thread.hat).toBe(hat.id);
      expect(thread.agent_ids).toEqual([SUPER_AGENT_ID]);
      expect(String(llm.calls.at(-1)?.messages.at(-1)?.content)).toContain("Double-check the balance.");
    } finally {
      try {
        if (!page.isClosed()) await page.goto("about:blank");
      } finally {
        await h.close();
      }
    }
  });
}
