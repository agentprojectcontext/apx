// What a contact asked for is one click from their chat, and Tasks says when each thing was written down and last moved.
import { readingFixture } from "../../apps/core/src/tools/contact-project-reading.test-support.ts";
import { expect, test } from "./kit.ts";

for (const [width, scheme] of [
  [1280, "light"],
  [1280, "dark"],
  [390, "light"],
] as const)
  test(`a contact's request opens from their chat and has its dates (${width}px, ${scheme})`, async ({
    page,
  }, info) => {
    const h = await readingFixture(undefined, { port: 0 });
    try {
      const { client } = h.env;
      await client.call("setup.finish", {});
      h.store.settings.write("channels", [
        {
          id: "test",
          type: "telegram",
          label: "Delivery line",
          enabled: false,
          agent_id: h.agent.id,
          strangers: "ignore",
          concurrency: "queue",
          owner_thread: "home",
        },
      ]);
      const asked = await client.call("tasks.create", {
        title: "Pedido de Acme: mostrar cuántos pedidos tiene cada vendedor",
        kind: "commitment",
        owed_by: "owner",
      });
      const work = await client.call("tasks.create", {
        title: "Ordenar el catálogo de Northwind",
        description: "Fotos y textos.",
        assignee: h.agent.id,
        ...(h.agent.project_id ? { project: h.agent.project_id } : {}),
      });
      await client.call("tasks.pause", { task: work.id, paused: true });
      const step = { type: "tool", tool: "pass_request", status: "ok" } as const;
      h.store.messages.add({
        thread_id: h.thread.id,
        author: { kind: "agent", id: h.agent.id },
        parts: [
          { ...step, call_id: "1", title: "Revisó pedidos: vendedores" },
          { ...step, call_id: "2", title: "Pasó el pedido: vendedores", task: asked.id },
          { type: "text", text: "Ya se lo pasé." },
        ],
      });

      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${h.env.core.url}/?lang=es#channel=test&chat=${h.thread.id}`);
      const left = page.locator(".chan__left");
      await expect(left).toContainText("lo anotó en Tareas");
      await expect(page.getByText(/Revisó pedidos|Pasó el pedido/)).toHaveCount(0);
      const chip = left.getByRole("button", { name: /^Pedido de Acme/ });
      await expect(chip).toBeVisible();
      // The send button keeps its circle.
      const box = await page.locator(".chan__composer .apx-composer__send").boundingBox();
      expect(box?.width).toBe(box?.height);
      await page.screenshot({ path: info.outputPath(`chat-${width}-${scheme}.png`) });
      await chip.click();
      const opened = page.getByRole("complementary", { name: /^Pedido de Acme/ });
      await expect(opened.locator(".taskdates")).toContainText("Creada");
      await page.waitForTimeout(400);
      // The chat keeps its room: the contact's card gives its place to the task.
      if (width > 600) expect((await page.locator(".chan__chat").boundingBox())?.width).toBeGreaterThan(300);
      await page.screenshot({ path: info.outputPath(`compromiso-${width}-${scheme}.png`) });

      await page.goto("about:blank");
      await page.goto(`${h.env.core.url}/?lang=es#view=tasks`);
      const row = page.getByRole("listitem").filter({ hasText: "Ordenar el catálogo" });
      await expect(row).toContainText(/Creada hoy \d/);
      await page.screenshot({ path: info.outputPath(`lista-${width}-${scheme}.png`) });
      await page.getByRole("tab", { name: /^Compromisos/ }).click();
      await expect(page.getByRole("listitem").filter({ hasText: "Pedido de Acme" })).toContainText(/Creada hoy \d/);
      await page.screenshot({ path: info.outputPath(`compromisos-${width}-${scheme}.png`) });
      await page.getByRole("tab", { name: /^Tareas/ }).click();
      if (width > 600) await row.getByRole("button", { name: /^Reanudar: / }).click();
      else {
        await row.getByRole("button", { name: /^Más acciones: / }).click();
        await page.getByRole("menuitem", { name: "Reanudar" }).click();
      }
      await expect.poll(() => h.store.tasks.get(work.id)?.paused_at).toBeUndefined();
      await row.getByText("Ordenar el catálogo").click();
      await expect(page.locator(".taskview .taskdates")).toContainText("Último movimiento");
      await page.waitForTimeout(400);
      await page.screenshot({ path: info.outputPath(`tarea-${width}-${scheme}.png`) });

      await page.goto("about:blank");
      await page.goto(`${h.env.core.url}/?lang=es#view=inbox`);
      if (width < 600) await page.getByRole("button", { name: "Volver a los chats", exact: true }).click();
      await page
        .getByRole("radiogroup", { name: "Mostrar" })
        .getByRole("radio", { name: /^Tareas/ })
        .click();
      await expect(page.locator(".inbox .tasklist__when")).not.toBeEmpty();
      await page.screenshot({ path: info.outputPath(`inbox-${width}-${scheme}.png`) });
    } finally {
      await page.goto("about:blank");
      await h.close();
    }
  });
