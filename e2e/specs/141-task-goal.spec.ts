import net, { type AddressInfo } from "node:net";
import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

// The owner asks in a chat and the super-agent keeps it as a task: its stages read as progress and the owner's words
// stay as written (DECISIONS.md#d-187, #d-326).
test("a task shows where it must arrive, its progress and what the owner asked", async ({ page }) => {
  const listener = net.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const asked = "The cursor in the reference moves smooth and animated, it must look like that";
  const env = await startCore({
    port,
    llm: scriptedLlm((_req, { said, afterTool }) => {
      if (afterTool) return say("Handed on.");
      if (said.includes(asked))
        return callTool("create", "task_create", {
          title: "Smooth pointer",
          goal: "Computer use moves like the reference: an animated cursor per agent",
          description: "## Context\n- The reference draws its cursor\n- The real pointer jumps in two steps",
        });
      return say("Noted.");
    }),
  });
  try {
    await env.client.call("setup.finish", {});
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: chat.id, text: asked });
    let id = "";
    await expect
      .poll(async () => {
        id = (await env.client.call("tasks.list", {})).tasks.find((t) => t.title === "Smooth pointer")?.id ?? "";
        return id;
      })
      .not.toBe("");
    // Under way: with stages alone it would still be an idea.
    await env.client.call("tasks.update", {
      task: id,
      status: "doing",
      plan: "- [x] Read the reference\n- [~] Draw the cursor\n- [ ] Record the video",
    });
    await page.goto(env.core.url);
    await page.getByRole("button", { name: "Tareas", exact: true }).first().click();
    await page.getByText("Smooth pointer", { exact: true }).click();
    const drawer = page.getByRole("complementary", { name: "Smooth pointer" });
    await expect(drawer).toContainText("Computer use moves like the reference: an animated cursor per agent");
    const progress = drawer.getByRole("region", { name: "Progreso" });
    await expect(progress).toContainText("Tarea iniciada");
    await expect(progress.getByRole("listitem").filter({ hasText: "Draw the cursor" })).toBeVisible();
    await expect(progress.getByRole("listitem").filter({ hasText: "Record the video" })).toContainText("Pendiente");
    await drawer.getByText("Lo que pediste", { exact: true }).click();
    await expect(drawer.locator(".taskdetail__said p")).toHaveText(asked);
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
