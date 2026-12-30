// A task an agent proposed in a chat is created, scheduled or discarded from its card, with the project, model and
// mode under Change options (DECISIONS.md#d-322).
import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";
import { expectAlignedProposal } from "./proposal-alignment.ts";

/** Tomorrow at 10:00 here: the card says "Mañana · 10:00". */
const tomorrowAtTen = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return d.toISOString();
};

for (const width of [1280, 390]) {
  test(`a proposed task is created, scheduled or discarded from its card, at ${width}px`, async ({ page }, info) => {
    const start = tomorrowAtTen();
    const proposals: Record<string, Record<string, unknown>> = {
      "proponé la lectura": { title: "Read the revised outline", description: "List any missing sections." },
      "proponé las claves": { title: "Rotate the staging keys", description: "Rotate them all.", start_at: start },
      "proponé el borrador": { title: "Draft the newsletter", description: "A short one." },
    };
    const env = await startCore({
      port: 0,
      providers: [
        {
          id: "acme",
          transport: "openai-chat",
          base_url: "http://fake.test",
          key: "none",
          models: ["acme-1", "acme-2"],
        },
      ],
      llm: scriptedLlm((_req, { said, system, afterTool }) => {
        if (system.startsWith("You are Scout")) return say("Outline checked.");
        if (afterTool) return say("Te dejé la propuesta.");
        const proposal = proposals[said.split("\n")[0]?.trim() ?? ""];
        return proposal
          ? callTool("p", "task_create", { ...proposal, assignee: "scout", propose: true, proposal_intent: "work" })
          : say("Listo.");
      }),
    });
    try {
      await env.client.call("setup.finish", {});
      const thread = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
      await page.addInitScript(() => {
        if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
      });
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/#thread=${thread.id}`);
      const input = page.getByRole("textbox", { name: /^Escribile a/ });
      const ask = async (text: string) => {
        await input.fill(text);
        await input.press("Enter");
      };
      const taskOf = async (title: string) => {
        const found = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === title);
        if (!found) throw new Error(`missing ${title}`);
        return found;
      };
      const noSideScroll = async () =>
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      // No date: what happens, Options, Discard and Create task.
      await ask("proponé la lectura");
      const outline = page.locator(".taskoffer").filter({ hasText: "Read the revised outline" });
      await expect(outline.getByText("Tarea propuesta")).toBeVisible();
      await expect(outline.locator(".taskoffer__summary")).toContainText("Scout");
      await expect(outline.locator(".taskoffer__panel")).toHaveCount(0);
      const create = outline.getByRole("button", { name: "Crear tarea", exact: true });
      await expect(create).toBeVisible();
      await expect(outline.getByRole("button", { name: "Descartar", exact: true })).toBeVisible();
      await outline.scrollIntoViewIfNeeded();
      await noSideScroll();
      await outline.screenshot({ path: info.outputPath(`compact-${width}.png`) });
      await page.screenshot({ path: info.outputPath(`t13-card-${width}.png`) });

      await outline.getByRole("button", { name: "Ver todo" }).click();
      await expect(outline.getByText("Empieza apenas la creás.")).toBeVisible();
      await expect(outline.getByText("List any missing sections.")).toBeVisible();
      await expect(outline.locator(".taskoffer__panel")).toHaveCount(0);
      await outline.getByRole("button", { name: "Ver menos" }).click();
      // Options: the model changes; nothing else has to be touched.
      await outline.getByRole("button", { name: "Cambiar opciones" }).click();
      await expect(outline.getByRole("combobox", { name: "Proyecto", exact: true })).toBeVisible();
      await expect(outline.getByRole("combobox", { name: "Modo", exact: true })).toContainText("Como el agente");
      await outline.getByRole("button", { name: "Modelo", exact: true }).click();
      await page
        .locator(".mchoice")
        .getByRole("option", { name: /acme-2/ })
        .click();
      await page.keyboard.press("Escape");
      await expect(outline.locator(".taskoffer__summary")).toContainText("acme-2");
      await outline.screenshot({ path: info.outputPath(`panel-${width}.png`) });
      await expectAlignedProposal(outline);
      // From something read outside: the card says so, and a mode that asks less is warned about, still allowed.
      const outlineId = (await taskOf("Read the revised outline")).id;
      env.core.store.tasks.change(outlineId, { proposal_from: "web" }, "owner");
      await expect(outline.getByText("Esto salió de algo que leyó afuera (una web).")).toBeVisible();
      const warning = outline.getByText("No te va a preguntar antes de actuar.");
      await expect(warning).toHaveCount(0);
      await outline.getByRole("combobox", { name: "Modo", exact: true }).click();
      await page.getByRole("option", { name: "Total", exact: true }).click();
      await expect(warning).toBeVisible();
      await outline.scrollIntoViewIfNeeded();
      await noSideScroll();
      await page.screenshot({ path: info.outputPath(`t13-options-${width}.png`) });
      await create.click();
      const answered = page.locator(".taskcard").filter({ hasText: "Read the revised outline" });
      await expect(answered.getByRole("button", { name: "Read the revised outline" })).toBeVisible();
      await expect.poll(async () => (await taskOf("Read the revised outline")).model_choice?.model).toBe("acme/acme-2");
      expect((await taskOf("Read the revised outline")).mode).toBe("total");
      const outlineTask = await taskOf("Read the revised outline");
      expect(outlineTask.proposed).toBeFalsy();
      await expect.poll(() => env.core.store.threads.byTask(outlineTask.id).length).toBe(1);
      await answered.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`t13-answered-${width}.png`) });

      // A start date: Schedule task with the date; it waits for it instead of starting.
      await ask("proponé las claves");
      const keys = page.locator(".taskoffer").filter({ hasText: "Rotate the staging keys" });
      const schedule = keys.getByRole("button", { name: /^Programar tarea/ });
      await expect(schedule).toContainText("Mañana · 10:00");
      await expect(keys.getByText("Empieza: Mañana · 10:00")).toBeVisible();
      await keys.scrollIntoViewIfNeeded();
      await noSideScroll();
      await page.screenshot({ path: info.outputPath(`t13-scheduled-${width}.png`) });
      // A mode the owner set before goes back to the agent's own when they pick it on the card.
      await env.client.call("tasks.update", { task: (await taskOf("Rotate the staging keys")).id, mode: "plan" });
      await keys.getByRole("button", { name: "Cambiar opciones" }).click();
      const keysMode = keys.getByRole("combobox", { name: "Modo", exact: true });
      await expect(keysMode).toContainText("Plan");
      await keysMode.click();
      await page.getByRole("option", { name: /^Como el agente/ }).click();
      await schedule.click();
      await expect(page.locator(".taskcard").filter({ hasText: "Rotate the staging keys" })).toBeVisible();
      await expect.poll(async () => (await taskOf("Rotate the staging keys")).proposed).toBeFalsy();
      const keysTask = await taskOf("Rotate the staging keys");
      expect(keysTask.start_at).toBe(start);
      expect(keysTask.mode).toBeUndefined();
      expect(env.core.store.threads.byTask(keysTask.id)).toHaveLength(0);

      // Discard drops it.
      await ask("proponé el borrador");
      const draft = page.locator(".taskoffer").filter({ hasText: "Draft the newsletter" });
      await draft.getByRole("button", { name: "Descartar", exact: true }).click();
      expect((await taskOf("Draft the newsletter")).state).toBe("open");
      await draft.getByRole("button", { name: "Sí, descartar" }).click();
      await expect.poll(async () => (await taskOf("Draft the newsletter")).state).toBe("dropped");
      await page.reload();
      await expect(page.locator(".workoffer--done").filter({ hasText: "Draft the newsletter" })).toContainText(
        "Descartada",
      );
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
