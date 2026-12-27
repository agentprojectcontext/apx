import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const width of [1280, 390]) {
  test(`an answer shows the task it worked with, how it stands now, and opens it (${width}px)`, async ({
    page,
  }, info) => {
    let task = "";
    const llm = scriptedLlm((_req, { afterTool }) =>
      afterTool ? say("The cover is still missing.") : callTool("read", "task_get", { task }),
    );
    const env = await startCore({ port: 0, llm });
    try {
      await env.client.call("setup.finish", {});
      const { store } = env.core;
      // Held from the start, so nothing runs behind the test.
      const made = store.tasks.create({
        title: "Renew the Acme catalog",
        status: "doing",
        by: "owner",
        assignee: "vera",
        thread_id: store.threads.create({ kind: "task", title: "Renew the Acme catalog", agent_ids: ["vera"] }).id,
      });
      task = made.id;
      await env.client.call("tasks.pause", { task, paused: true });
      await env.client.call("threads.send", { thread: "home", text: "How is the catalog going?" });
      await env.settle("home");
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/?lang=es&thread=home`);
      const chip = page.locator(".turn__tasks").getByRole("button", { name: /Renew the Acme catalog/ });
      await expect(chip).toHaveCount(1);
      await expect(chip).toContainText("Detenida desde hoy");
      await page.screenshot({ path: info.outputPath(`chip-${width}.png`) });
      // It says how the task stands now, not when it was read.
      await env.client.call("tasks.close", { task, state: "done" });
      await expect(chip).toContainText("Hecha");
      await chip.click();
      await expect(page.locator(".taskpanel").getByText("Renew the Acme catalog").first()).toBeVisible();
      await page.screenshot({ path: info.outputPath(`chip-open-${width}.png`) });
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
