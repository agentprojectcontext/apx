import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

test("a work proposal in chat opens the same decision and starts one responsible session", async ({ page }, info) => {
  const title = "Read the revised outline";
  const env = await startCore({
    port: 0,
    llm: scriptedLlm((_req, { said, system, afterTool }) => {
      if (system.startsWith("You are Scout")) return say("Outline checked.");
      if (said.includes("What should we review?") && !afterTool)
        return callTool("proposal", "task_create", {
          title,
          description: "Review the outline and list any missing sections.",
          propose: true,
        });
      return say("Here’s a proposal.");
    }),
  });
  try {
    await env.client.call("setup.finish", {});
    const thread = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${env.core.url}/#thread=${thread.id}`);
    const input = page.getByRole("textbox", { name: /^Escribile a/ });
    await input.fill("What should we review?");
    await input.press("Enter");
    const card = page.locator(".taskcard").filter({ hasText: title });
    const open = card.getByRole("button", { name: "Aceptar", exact: true });
    await expect(open).toBeVisible();
    const task = (await env.client.call("tasks.list", {})).tasks.find((t) => t.title === title);
    expect(task).toBeDefined();
    if (!task) throw new Error("Missing proposal");
    expect(env.core.store.threads.byTask(task.id)).toHaveLength(0);
    await open.click();
    const dialog = page.getByRole("dialog", { name: "¿Aceptar esta propuesta?" });
    const confirm = dialog.getByRole("button", { name: "Aceptar propuesta", exact: true });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("combobox", { name: "Responsable", exact: true }).click();
    await page.getByRole("option", { name: "Scout", exact: true }).click();
    await page.screenshot({ path: info.outputPath("chat-accept-es-390.png") });
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(open).toBeHidden();
    await expect
      .poll(() => env.core.store.threads.byTask(task.id).map((session) => session.agent_ids[0]))
      .toEqual(["scout"]);
    await env.client.call("tasks.update", { task: task.id, proposed: false });
    expect(env.core.store.threads.byTask(task.id)).toHaveLength(1);
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
