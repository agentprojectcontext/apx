import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const language of ["en", "es"] as const) {
  test(`the ${language} board names the actual proposer without inferring legacy provenance`, async ({
    page,
  }, info) => {
    const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Ready.")) });
    try {
      await env.client.call("setup.finish", {});
      await env.client.call("agents.create", { slug: "creator", name: "Creator" });
      await env.client.call("agents.create", { slug: "proposer", name: "Proposer" });
      const store = env.core.store;
      const create = (title: string) =>
        store.tasks.create({
          title,
          status: "todo",
          proposed: true,
          by: "creator",
          thread_id: store.threads.create({ kind: "task", title, agent_ids: ["creator"] }).id,
        });
      const handoff = create("Review the handoff");
      store.tasks.change(handoff.id, { proposed: true }, "proposer");
      const legacy = create("Review the legacy proposal");
      const unknown = create("Review the unknown proposer");
      store.tasks.change(unknown.id, { proposed: true }, "unknown-proposer");
      // Legacy rows predate structured proposal provenance.
      const db = new DatabaseSync(path.join(env.home, "apx.db"));
      try {
        db.prepare("UPDATE tasks SET proposed_by = NULL WHERE id = ?").run(legacy.id);
      } finally {
        db.close();
      }
      const before = store.tasks.get(handoff.id);
      expect(before).toMatchObject({ created_by: "creator", proposed_by: "proposer", proposed: true });
      expect(store.tasks.get(legacy.id)?.proposed_by).toBeUndefined();
      await page.goto(`${env.core.url}/?lang=${language}#view=tasks`);
      await page.getByRole("tab", { name: /^Ideas/ }).click();
      const row = (title: string) => page.locator(".tasklist__row", { has: page.getByText(title, { exact: true }) });
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(row(handoff.title).locator(".tasklist__meta")).toHaveText(
          language === "es"
            ? /^Propone Proposer · Creada hoy \d\d:\d\d$/
            : /^Proposed by Proposer · Created today \d\d:\d\d [ap]m$/i,
        );
        for (const task of [legacy, unknown]) {
          await expect(row(task.title).locator(".tasklist__meta")).toHaveText(
            language === "es" ? /^Propuesta · Creada hoy \d\d:\d\d$/ : /^Proposed · Created today \d\d:\d\d [ap]m$/i,
          );
        }
        await expect(row(handoff.title)).not.toContainText("Creator");
        await page.screenshot({ path: info.outputPath(`proposer-${language}-${width}.png`), fullPage: true });
      }
      expect(store.tasks.get(handoff.id)).toEqual(before);
      expect(store.tasks.get(legacy.id)?.proposed_by).toBeUndefined();
      expect(store.tasks.get(unknown.id)?.proposed_by).toBe("unknown-proposer");
      expect(store.threads.byTask(handoff.id)).toEqual([]);
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
