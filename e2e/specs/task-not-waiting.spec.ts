// A task left waiting is let go on by hand, what a routine's chat asked for it is settled in the task, and what a
// person asked is given to an agent.

import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { readingFixture } from "../../apps/core/src/tools/contact-project-reading.test-support.ts";
import { expect, test } from "./kit.ts";

const NEEDS = "Necesito tu sesión de Acme para leer las visitas.";

for (const width of [1280, 390])
  test(`what a routine asked for a task is settled in the task, which can also be let go on (${width}px)`, async ({
    page,
  }, info) => {
    let calls: ReturnType<typeof callTool>[] = [];
    const env = await startCore({ port: 0, llm: scriptedLlm(() => calls.shift() ?? say("Listo.")) });
    try {
      await env.client.call("setup.finish", {});
      const { store } = env.core;
      const { id } = await env.client.call("tasks.create", {
        title: "Leer las visitas de Acme",
        description: "Las de la semana.",
        assignee: "vera",
      });
      await env.settle(store.threads.byTask(id)[0]?.id ?? "");
      const chat = store.threads.create({ kind: "loose", title: "Visitas semanales", agent_ids: ["superagent"] });
      calls = [
        callTool("w", "task_update", { task: id, awaits_owner: true, why: NEEDS }),
        callTool("q", "ask_owner", { question: "¿Qué cuenta leo?", options: ["Principal", "Tienda"] }),
      ];
      await env.client.call("threads.send", { thread: chat.id, text: "Control semanal" });
      await expect.poll(() => store.inputs.pending(chat.id).length).toBe(1);

      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${id}`);
      const panel = page.locator(".taskview, .taskpanel").first();
      await expect(panel).toContainText(NEEDS);
      await page.waitForTimeout(400);
      await page.screenshot({ path: info.outputPath(`tarjeta-${width}.png`) });
      await panel.getByRole("button", { name: "Principal" }).click();
      await expect.poll(() => store.inputs.pending(chat.id).length).toBe(0);

      await expect(panel.getByRole("textbox", { name: "Respondele a Vera" })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`espera-${width}.png`) });
      await panel.getByRole("button", { name: "Ya no me espera" }).click();
      await expect(panel.getByText("Necesita tu respuesta para seguir")).toHaveCount(0);
      expect(store.tasks.get(id)?.awaits_owner).toBe(false);
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });

test("a contact's request is given to an agent, or answered in their chat", async ({ page }, info) => {
  const h = await readingFixture(undefined, { port: 0 });
  try {
    const { client } = h.env;
    await client.call("setup.finish", {});
    const { id } = await client.call("tasks.create", {
      title: "Pedido de Alex: un presupuesto",
      description: "Tres mesas para el taller.",
      kind: "commitment",
      owed_by: "owner",
      person: h.person.id,
    });
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto(`${h.env.core.url}/?lang=es#view=tasks&task=${id}`);
    const notice = page.getByRole("region", { name: / te pidió esto$/ });
    const head = page.locator(".taskhead");
    await expect(notice.getByRole("button", { name: /^Escribirle a / })).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: info.outputPath("pedido.png") });
    await head.getByRole("button", { name: "Empezar", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "¿Quién se ocupa de esto?" });
    await dialog.getByRole("combobox", { name: "Responsable" }).click();
    await page.getByRole("option").first().click();
    await page.screenshot({ path: info.outputPath("convertir.png") });
    await dialog.getByRole("button", { name: "Empezar", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => h.store.tasks.get(id)?.kind).toBe("task");
    expect(h.store.tasks.get(id)?.assignee).toBeTruthy();
    await expect(notice).toHaveCount(0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: info.outputPath("convertida.png") });
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
