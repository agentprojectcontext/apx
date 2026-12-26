// What a task's work needs approved is approved in the task: its card is there, with its buttons.
import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

const ACTION = "Mandar ahora el saludo a Northwind desde tu cuenta: «Hola, ¿cómo andan?»";

for (const [width, press] of [
  [1280, "Aceptar"],
  [390, "Rechazar"],
] as const)
  test(`an action a task asks for is settled in the task (${width}px, ${press})`, async ({ page }, info) => {
    // It asks once: what comes after the answer is its work, not another card.
    let asks = 0;
    const llm = scriptedLlm(() =>
      asks++ ? say("Listo, seguí con eso.") : callTool("ask", "ask_owner", { action: ACTION }),
    );
    const env = await startCore({ port: 0, llm });
    try {
      await env.client.call("setup.finish", {});
      const { store } = env.core;
      const task = await env.client.call("tasks.create", {
        title: "Saludar a Northwind",
        description: "Mandar el saludo de fin de año.",
        status: "doing",
        assignee: "vera",
      });
      const asked = () => store.threads.byTask(task.id).flatMap((t) => store.inputs.pending(t.id));
      await expect.poll(() => asked().length).toBe(1);
      const input = asked()[0]?.id ?? "";

      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${task.id}`);
      const card = page.getByRole("region", { name: "Necesita tu respuesta para seguir" });
      await expect(card).toHaveCount(1);
      await expect(card).toContainText("Hola, ¿cómo andan?");
      for (const mode of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: mode });
        await page.screenshot({ path: info.outputPath(`tarjeta-${width}-${mode}.png`) });
      }
      await card.getByRole("button", { name: press, exact: true }).click();
      await expect.poll(() => store.inputs.get(input)?.state).toBe(press === "Aceptar" ? "approved" : "denied");
      await expect(card).toHaveCount(0);
      await expect.poll(() => store.tasks.get(task.id)?.awaits_owner).toBe(false);
      await expect(page).toHaveURL(new RegExp(`task=${task.id}`));
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
