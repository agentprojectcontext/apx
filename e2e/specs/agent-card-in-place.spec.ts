// An agent's card changes its short settings without leaving it, lists only its own tasks and chats, and deleting it
// leaves what it did with the super-agent.
import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { agentCard } from "../card.ts";
import { expect, test } from "./kit.ts";

for (const [width, colorScheme] of [
  [1280, "dark"],
  [390, "light"],
] as const)
  test(`an agent is changed in its own card (${width})`, async ({ page }, info) => {
    const h = await hatsProject({ port: 0 });
    try {
      await h.apply();
      await h.call("setup.finish", {});
      const { store } = h.env.core;
      await h.call("channels.set", {
        id: "sales",
        channel: { type: "whatsapp", label: "Sales", enabled: false, agent_id: "superagent" },
      });
      const { agent: luz } = await h.call("channels.answerer", { id: "sales", name: "Luz" });
      const spoke = await h.call("threads.create", { kind: "agent", agent_id: luz, title: "Opening hours" });
      const sent = await h.call("threads.send", { thread: spoke.id, text: "Hello" });
      await h.call("runs.wait", { run: sent.run.id, timeout_s: 20 });
      // One it was only given: somebody else spoke there.
      store.threads.create({ kind: "agent", title: "An old chat", agent_ids: [luz] });
      const task = (title: string, assignee: string, n = title.length) =>
        store.tasks.create({ title, assignee, status: "todo", by: "owner", thread_id: `made-${n}` });
      const own = task("Call Northwind back", luz);
      task("Somebody else's task", "superagent");

      const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}-${width}-${colorScheme}.png`) });
      await page.emulateMedia({ colorScheme });
      await page.addInitScript(() => {
        if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
      });
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${h.env.core.url}/#view=agents`);
      const place = page.locator(width === 1280 ? ".agentsmap__map" : ".agentsmap__list");
      await place.getByRole("button", { name: /Luz/ }).first().click();
      const card = agentCard(page);
      await expect(card.getByRole("button", { name: /^Chats/ })).toContainText("El último");
      await expect(card.getByRole("button", { name: /^Tareas/ })).toContainText("1 abierta");
      await expect(card.getByRole("button", { name: /^Rutinas/ })).toContainText("Ninguna");
      await shot("card");

      // Its face, its name, how it talks and its model, all without a page to come back from.
      await card.getByRole("button", { name: "Cambiar foto" }).click();
      await expect(card.locator(".agentedit__blobs")).toBeVisible();
      await shot("photo");
      await card.getByRole("button", { name: "Cambiar foto" }).click();
      await card.getByRole("button", { name: /^Personalidad/ }).click();
      await card.getByRole("textbox", { name: "Personalidad" }).fill("Short and warm.");
      await card.getByLabel("Nombre", { exact: true }).fill("Lucía");
      await expect(card.getByRole("heading", { name: "Lucía" })).toBeVisible();
      await expect(card.getByRole("button", { name: /^Modelo de / })).toBeVisible();
      await shot("in-place");
      await card.locator(".drawer__foot").getByRole("button", { name: "Guardar", exact: true }).click();
      await expect.poll(() => store.agents.get(luz)?.name).toBe("Lucía");
      await expect.poll(async () => (await h.call("channels.guide", { agent: luz })).text).toBe("Short and warm.");

      await card.getByRole("button", { name: /^Tareas/ }).click();
      await expect(card.getByText("Call Northwind back")).toBeVisible();
      await expect(card.getByText("Somebody else's task")).toHaveCount(0);
      await shot("tasks");
      await card.getByText("Call Northwind back").click();
      const opened = page.locator(".drawer--peek");
      await expect(opened.getByText("Call Northwind back").first()).toBeVisible();
      await shot("task-open");
      await opened.getByRole("button", { name: "Cerrar", exact: true }).click();
      await card.getByRole("button", { name: /^Volver a / }).click();
      await card.getByRole("button", { name: /^Chats/ }).click();
      await expect(card.getByText("Opening hours")).toBeVisible();
      await expect(card.getByText("An old chat")).toHaveCount(0);
      await shot("chats");
      await card.getByRole("button", { name: /^Volver a / }).click();

      // A list that does not arrive says so and is asked for again, never an empty box.
      await page.route("**/rpc/runs.list", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, error: { code: "unavailable", message: "Not now" } }),
        }),
      );
      await card.getByRole("button", { name: /^Qué hizo/ }).click();
      await expect(card.getByText("No se pudo cargar")).toBeVisible();
      await shot("not-loaded");
      await page.unroute("**/rpc/runs.list");
      await card.getByRole("button", { name: "Reintentar" }).click();
      await expect(card.getByText("Opening hours")).toBeVisible();
      await card.getByRole("button", { name: /^Volver a / }).click();

      await card.getByRole("button", { name: "Borrar agente" }).click();
      const ask = page.getByRole("dialog", { name: "¿Borrar a Lucía?" });
      await expect(ask.getByText("Contestarle a la gente en Sales")).toBeVisible();
      await expect(ask.getByText("1 tarea abierta")).toBeVisible();
      await shot("delete");
      await ask.getByRole("button", { name: "Borrar agente" }).click();
      await expect(ask).toHaveCount(0);
      const sales = store.settings.read("channels").find((c) => c.id === "sales");
      expect([sales?.agent_id, sales?.contacts_agent_id]).toEqual(["superagent", undefined]);
      expect(store.tasks.get(own.id)?.assignee).toBe("superagent");
    } finally {
      await page.goto("about:blank");
      await h.close();
    }
  });
