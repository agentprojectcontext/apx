// The tasks agents are on are also in the Inbox, each opened in the chat's place with its two views; whoever wants it
// takes the work to a chat of theirs (DECISIONS.md#d-355). The Tasks screen keeps its own list and panel.
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, taskView, test } from "./kit.ts";

for (const width of [1280, 390]) {
  test(`a task is read in the Inbox and followed in a chat at ${width}px`, async ({ page }, info) => {
    const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Fourteen photos are blurry.")) });
    try {
      const { client, core } = env;
      await client.call("setup.finish", {});
      const vera = await client.call("agents.create", { slug: "vera-inbox", name: "Vera" });
      const make = (title: string) =>
        client.call("tasks.create", { title, description: "Photos and texts.", assignee: vera.id });
      const task = await make("Renew the Acme catalog");
      await client.call("tasks.create", { title: "Buy batteries", kind: "errand" });
      const { primary_session } = await client.call("tasks.get", { task: task.id });
      if (!primary_session) throw new Error("no work");
      await env.settle(primary_session.id);

      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${core.url}/?lang=es#thread=home`);
      if (width < 600) await page.getByRole("button", { name: "Volver a los chats", exact: true }).click();
      const inbox = page.getByRole("region", { name: "Inbox" });
      await inbox.getByRole("radio", { name: /^Tareas/ }).click();
      const list = inbox.locator(".inbox__list");
      await expect(list).toContainText("Renew the Acme catalog");
      await expect(list).not.toContainText("Buy batteries");
      await page.screenshot({ path: info.outputPath("list.png") });

      await list.getByText("Renew the Acme catalog").click();
      await expect(page).toHaveURL(new RegExp(`inbox_task=${task.id}`));
      const opened = page.getByRole("complementary", { name: "Renew the Acme catalog" });
      await expect(opened.getByRole("region", { name: "Progreso" })).toBeVisible();
      await expect(opened.getByRole("textbox", { name: /^Escribile a Vera/ })).toBeVisible();
      // Read again from its address.
      await page.reload();
      await expect(opened).toBeVisible();
      await page.screenshot({ path: info.outputPath("task.png") });
      if (width < 600) {
        await opened.getByRole("button", { name: "Volver a las tareas", exact: true }).click();
        await expect(list).toBeVisible();
        await list.getByText("Renew the Acme catalog").click();
      } else await expect(list.locator("[aria-current]")).toContainText("Renew the Acme catalog");

      await taskView(opened, "Chat").click();
      await expect(page).toHaveURL(new RegExp(`thread=${primary_session.id}`));
      await expect(page.locator(".transcript")).toContainText("Fourteen photos are blurry.");
      await expect(page.getByRole("textbox", { name: "Escribile a Vera", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /^En curso/ })).toBeVisible();
      await taskView(page, "Resumen").click();
      await expect(opened.getByRole("region", { name: "Progreso" })).toBeVisible();

      await opened.getByRole("button", { name: "Más", exact: true }).click();
      await page.getByRole("menuitem", { name: /^Sacar a un chat suelto/ }).click();
      await expect(page.locator(".taskhead")).toHaveCount(0);
      await expect(page.getByRole("textbox", { name: /^Escribile a Vera/ })).toBeVisible();
      await expect(page.locator(".transcript")).toContainText("Fourteen photos are blurry.");
      await page.screenshot({ path: info.outputPath("chat.png") });
      expect((await client.call("tasks.get", { task: task.id })).task.paused_at).toBeTruthy();
      await page.getByRole("button", { name: /^Viene de la tarea/ }).click();
      await expect(page.getByRole("button", { name: "Abrir ese chat", exact: true })).toBeVisible();

      // Gone on and stopped again, that chat no longer has all the task did.
      const session = (await client.call("tasks.get", { task: task.id })).primary_session?.id ?? "";
      await client.call("tasks.pause", { task: task.id, paused: false });
      await env.settle(session);
      await client.call("tasks.pause", { task: task.id, paused: true });
      await expect(page.getByRole("button", { name: "Abrir ese chat", exact: true })).toHaveCount(0);

      // A task that is gone leaves a way to the list, where the list is not in sight.
      if (width < 600) {
        await page.goto("about:blank");
        await page.route("**/rpc/tasks.get", (route) =>
          route.fulfill({ json: { ok: false, error: { code: "not_found", message: "no task" } } }),
        );
        await page.goto(`${core.url}/?lang=es#inbox_task=task_0000000000000000`);
        await page.getByRole("button", { name: "Volver a las tareas", exact: true }).click();
        await expect(inbox).toBeVisible();
      }
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
