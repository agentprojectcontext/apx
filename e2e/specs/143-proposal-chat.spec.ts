import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

test("a work proposal in chat is created from its card and starts one responsible session", async ({ page }, info) => {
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
    const card = page.locator(".taskoffer").filter({ hasText: title });
    const open = card.getByRole("button", { name: "Crear tarea", exact: true });
    await expect(open).toBeVisible();
    const task = (await env.client.call("tasks.list", {})).tasks.find((t) => t.title === title);
    expect(task).toBeDefined();
    if (!task) throw new Error("Missing proposal");
    expect(env.core.store.threads.byTask(task.id)).toHaveLength(0);
    // Nobody is on it yet: Options opens on its own to pick who does it before it can be created.
    await expect(open).toBeDisabled();
    await card.getByRole("combobox", { name: "Agente", exact: true }).click();
    await page.getByRole("option", { name: /^Scout/ }).click();
    await page.screenshot({ path: info.outputPath("chat-accept-es-390.png") });
    await open.click();
    await expect(open).toBeHidden();
    await expect
      .poll(() => env.core.store.threads.byTask(task.id).map((session) => session.agent_ids[0]))
      .toEqual(["scout"]);
    await env.client.call("tasks.update", {
      task: task.id,
      proposed: false,
      proposal_updated_at: task.updated_at,
    });
    expect(env.core.store.threads.byTask(task.id)).toHaveLength(1);
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
