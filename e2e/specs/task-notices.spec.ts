import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const width of [1280, 390]) {
  test(`task reminders in an unopened chat survive reading and dismissal until decided at ${width}px`, async ({
    page,
  }, info) => {
    const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Listo.")) });
    try {
      await env.client.call("setup.finish", {});
      const { store } = env.core;
      const author = { kind: "agent", id: "superagent" } as const;
      const chat = store.threads.create({ kind: "loose", agent_ids: [author.id], title: "Revisión del boletín" });
      const thread_id = chat.id;
      const make = (title: string) =>
        env.client.call("tasks.create", {
          title,
          description: "Preparar dos opciones.",
          assignee: "scout",
          propose: true,
        });
      const first = await make("Revisar el título");
      const second = await make("Preparar el resumen");
      store.messages.add({
        thread_id,
        author,
        parts: [
          { type: "task", task_id: first.id, title: first.title },
          {
            type: "work_offer",
            kind: "session",
            offer_id: "off_separate",
            title: "Conversar aparte",
            state: "offered",
          },
          { type: "task", task_id: second.id, title: second.title },
        ],
      });
      for (let i = 1; i <= 60; i++)
        store.messages.add({
          thread_id,
          author: i % 2 ? author : { kind: "user" },
          parts: [{ type: "text", text: `Revisión del boletín · ${i}` }],
          quiet: true,
        });
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/#thread=home`);
      const list = async () => {
        if (width === 390) await page.getByRole("button", { name: "Volver a los chats" }).click();
      };
      await list();
      const dot = page.locator('.question-dot:visible[aria-label$="Revisión del boletín"]').first();
      await expect(dot).toBeVisible();
      if (width === 390) await dot.click();
      else await dot.hover();
      const pop = page.locator(".question-pop");
      await expect(pop.locator("section")).toHaveCount(2);
      await expect(pop).not.toContainText("Conversar aparte");
      await page.screenshot({ path: info.outputPath(`task-pop-${width}.png`) });
      await pop
        .locator("section")
        .filter({ hasText: second.title })
        .getByRole("button", { name: "Ir a la propuesta" })
        .click();
      const card = (title: string) => page.locator(".taskoffer").filter({ hasText: title });
      await expect(card(second.title)).toBeInViewport();
      await expect(page.locator(`[data-question="${second.id}"]`)).toBeFocused();
      await page.reload();
      const notices = page.locator(".question-notice");
      await expect(notices).toHaveCount(2);
      await page.screenshot({ path: info.outputPath(`task-banner-${width}.png`) });
      await notices.filter({ hasText: first.title }).getByRole("button", { name: "Borrar este aviso" }).click();
      await page.reload();
      await expect(notices).toHaveCount(1);
      await expect(notices).toContainText(second.title);
      expect(store.tasks.get(first.id)?.proposed).toBe(true);
      await notices.getByRole("button", { name: /Ir a la propuesta/ }).click();
      await expect(card(second.title)).toBeInViewport();
      await card(second.title).getByRole("button", { name: "Descartar", exact: true }).click();
      await card(second.title).getByRole("button", { name: "Sí, descartar" }).click();
      await expect.poll(() => store.tasks.get(second.id)?.state).toBe("dropped");
      await page.reload();
      await list();
      await expect(dot).toBeVisible();
      if (width === 390) await dot.click();
      else await dot.hover();
      await expect(pop.locator("section")).toHaveCount(1);
      await expect(pop).toContainText(first.title);
      await expect(pop.getByRole("button", { name: "Borrar este aviso" })).toHaveCount(0);
      await pop.getByRole("button", { name: "Ir a la propuesta" }).click();
      await card(first.title).getByRole("button", { name: "Crear tarea", exact: true }).click();
      await expect.poll(() => store.tasks.get(first.id)?.proposed).toBeFalsy();
      await expect(page.locator(".taskcard").filter({ hasText: first.title })).toBeVisible();
      await list();
      await expect(dot).toHaveCount(0);
      await page.goto(`${env.core.url}/#thread=${thread_id}`);
      await page.reload();
      await expect(page.getByText("Revisión del boletín · 60", { exact: true }).first()).toBeVisible();
      await expect(notices).toHaveCount(0);
      await list();
      await expect(dot).toHaveCount(0);
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
