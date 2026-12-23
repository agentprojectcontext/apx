import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

const QUESTION = "¿Qué portada va en el catálogo: la de la mesa o la del taller?";
const SAID = "La del taller, pero sin el logo de abajo";

for (const width of [1280, 390]) {
  test(`a task's question is answered from Home with the owner's own words (${width}px)`, async ({ page }, info) => {
    let task = "";
    let asks = 0;
    const llm = scriptedLlm((req, { afterTool }) => {
      const turn = String(req.messages.findLast((m) => m.role === "user")?.content ?? "");
      if (turn.includes("[about a task]"))
        return afterTool
          ? say("Listo, ya se lo pasé a la tarea y sigue sola.")
          : callTool("pass", "task_update", { task, awaits_owner: false });
      if (afterTool) return say("La portada quedó lista.");
      if (asks++) return say("La portada quedó lista.");
      return callTool("ask", "ask_owner", { question: QUESTION });
    });
    const env = await startCore({ port: 0, llm });
    try {
      await env.client.call("setup.finish", {});
      const { store } = env.core;
      task = (
        await env.client.call("tasks.create", {
          title: "Renovar el catálogo de Acme",
          description: "Dejar listo el catálogo de primavera.",
          status: "doing",
          assignee: "vera",
        })
      ).id;
      const asked = () => store.threads.byTask(task).flatMap((t) => store.inputs.pending(t.id));
      await expect.poll(() => asked().length).toBe(1);
      const input = asked()[0]?.id ?? "";

      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${task}`);
      const notice = page.getByRole("region", { name: "Necesita tu respuesta para seguir" });
      await expect(notice).toContainText(QUESTION);
      // Nobody writes in its work: the answer goes from Home.
      await expect(notice.getByRole("button", { name: "Abrir su chat" })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`pregunta-${width}.png`) });
      await notice.getByRole("button", { name: /^Responderle a / }).click();

      const box = page.locator(".chat__composer");
      await expect(box.locator(".ctxrefs__chip.is-about")).toContainText("Renovar el catálogo de Acme");
      const field = box.getByRole("textbox");
      await expect(field).toBeFocused();
      await expect(box.getByRole("button", { name: "Enviar" })).toBeDisabled();
      await page.screenshot({ path: info.outputPath(`caja-${width}.png`) });
      await field.fill(SAID);
      await field.press("Enter");

      const passed = page.locator(".passedwords");
      await expect(passed).toHaveCount(1);
      await expect(passed).toContainText("Le pasé esto, tal cual");
      await expect(passed.locator("blockquote")).toHaveText(`“${SAID}”`);
      await expect(box.locator(".ctxrefs__chip")).toHaveCount(0);
      expect(store.inputs.get(input)?.answer).toBe(SAID);
      expect(store.tasks.get(task)?.awaits_owner).toBe(false);
      await page.screenshot({ path: info.outputPath(`tal-cual-${width}.png`) });
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
