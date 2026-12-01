import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

test("task bundle drags its first chat; expanded sessions and menu open their own chats", async ({ page }, info) => {
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Ready.")) });
  try {
    await env.client.call("setup.finish", {});
    const task = await env.client.call("tasks.create", { title: "Northwind split task", status: "doing" });
    const first = env.core.store.threads.create({
      kind: "loose",
      title: task.title,
      agent_ids: ["superagent"],
      task_id: task.id,
      at: "2026-01-01T00:00:00.000Z",
    });
    const other = env.core.store.threads.create({ kind: "loose", title: "Planning", agent_ids: ["superagent"] });
    const second = env.core.store.threads.create({
      kind: "code",
      title: "Second task chat",
      agent_ids: ["superagent"],
      parent_id: task.thread_id,
      engine: "claude",
      task_id: task.id,
    });
    env.core.store.threads.settle(second.id, "2099-01-01T00:00:00.000Z", "Second task chat");
    await info.attach("runtime", {
      body: JSON.stringify(await env.client.call("system.health", {})),
      contentType: "application/json",
    });
    await page.setViewportSize({ width: 1560, height: 960 });
    await page.goto(`${env.core.url}/?lang=es#thread=${other.id}`);
    const inbox = page.getByRole("region", { name: "Inbox", exact: true });
    await inbox.getByRole("radio", { name: /^Tareas/ }).click();
    const bundle = inbox.locator(".taskbundle", { hasText: task.title });
    const row = bundle.locator(".inboxtask");
    await row.dragTo(page.locator(".chatpanes"));
    await expect(page.locator(`[data-chat-pane="${first.id}"]`)).toBeVisible();
    await expect(page.locator(`[data-chat-pane="${second.id}"]`)).toHaveCount(0);
    await expect(bundle.locator(":scope > .threadrow-wrap .rowfold")).toHaveAttribute("aria-expanded", "true");
    const session = bundle.locator(`.tree__session[data-chat-drag="${first.id}"]`);
    await expect(session).toBeVisible();
    await session.dragTo(page.locator(".chatpanes"));
    await expect(page.locator("[data-chat-pane]")).toHaveCount(2);
    await page
      .locator(`[data-chat-pane="${first.id}"]`)
      .getByRole("button", { name: /^Cerrar panel:/ })
      .click();
    await inbox.getByRole("radio", { name: /^Tareas/ }).click();
    await session.dragTo(page.locator(".chatpanes"));
    await expect(page.locator(`[data-chat-pane="${first.id}"]`)).toBeVisible();
    await page
      .locator(`[data-chat-pane="${first.id}"]`)
      .getByRole("button", { name: /^Cerrar panel:/ })
      .click();
    await inbox.getByRole("radio", { name: /^Tareas/ }).click();
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Abrir en vista dividida" }).click();
    await expect(page.locator(`[data-chat-pane="${first.id}"]`)).toBeVisible();
    await page.screenshot({ path: info.outputPath("desktop-task-split.png") });
  } finally {
    try {
      if (!page.isClosed()) await page.goto("about:blank");
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  }
});

test("routine drag and menu preserve all runs, drafts and resizing alongside ordinary chats", async ({
  page,
}, info) => {
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Routine report.")) });
  try {
    await env.client.call("setup.finish", {});
    const routine = await env.client.call("routines.set", {
      name: "Northwind daily",
      agent: "superagent",
      schedule: { kind: "manual" },
      prompt: "Report the latest progress.",
    });
    for (const count of [1, 2]) {
      await env.client.call("routines.run", { routine: routine.id });
      await expect
        .poll(async () => {
          const { runs } = await env.client.call("routines.runs", { routine: routine.id });
          return runs.length === count && runs.every((r) => r.state === "completed");
        })
        .toBe(true);
    }
    const other = env.core.store.threads.create({ kind: "loose", title: "Planning", agent_ids: ["superagent"] });
    const third = env.core.store.threads.create({ kind: "loose", title: "Release", agent_ids: ["superagent"] });
    await info.attach("runtime", {
      body: JSON.stringify(await env.client.call("system.health", {})),
      contentType: "application/json",
    });
    await page.setViewportSize({ width: 1560, height: 960 });
    await page.goto(`${env.core.url}/?lang=es#thread=${other.id}`);
    const ordinary = page.locator(`[data-chat-pane="${other.id}"]`);
    const draft = ordinary.getByRole("textbox", { name: /^Escribile a/ });
    await draft.fill("Keep planning");
    const inbox = page.getByRole("region", { name: "Inbox", exact: true });
    await inbox.getByRole("radio", { name: /^Rutinas/ }).click();
    const row = inbox.locator(`[data-chat-drag="routine:${routine.id}"] .apx-convrow`);
    await row.dragTo(page.locator(".chatpanes"));
    const aggregate = page.locator(`[data-chat-pane="routine:${routine.id}"]`);
    await expect(aggregate.locator(".rtchat__run")).toHaveCount(2);
    await expect(page).toHaveURL(new RegExp(`routine=${routine.id}`));
    await expect(draft).toHaveValue("Keep planning");
    const routineDraft = aggregate.locator("textarea");
    await routineDraft.fill("Follow up on both runs");
    await ordinary.click();
    await expect(aggregate.locator(".rtchat__run")).toHaveCount(2);
    await expect(routineDraft).toHaveValue("Follow up on both runs");
    const divider = page.getByRole("separator", { name: "Cambiar el ancho de Northwind daily" });
    // The divider is named for the pane before it.
    await page.locator(".chatpanes").getByRole("separator").press("ArrowRight");
    await aggregate.getByRole("button", { name: "Cerrar panel: Northwind daily" }).click();
    await inbox.getByRole("radio", { name: /^Rutinas/ }).click();
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Abrir en vista dividida" }).click();
    await expect(aggregate.locator(".rtchat__run")).toHaveCount(2);
    await expect(routineDraft).toHaveValue("Follow up on both runs");
    await aggregate.getByRole("button", { name: "Enviar", exact: true }).click();
    const { runs } = await env.client.call("routines.runs", { routine: routine.id });
    const latestThread = runs[0]?.thread_id;
    if (!latestThread) throw new Error("Routine has no latest conversation");
    await expect
      .poll(async () => JSON.stringify(await env.client.call("threads.get", { thread: latestThread })))
      .toContain("Follow up on both runs");
    await expect(draft).toHaveValue("Keep planning");
    await inbox.getByRole("radio", { name: /^Chats/ }).click();
    await inbox.locator(`[data-chat-drag="${third.id}"] .apx-convrow`).dragTo(page.locator(".chatpanes"));
    await expect(page.locator("[data-chat-pane]")).toHaveCount(3);
    await expect(divider).toBeVisible();
    await page.screenshot({ path: info.outputPath("desktop-routine-split.png") });
    await aggregate.click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(aggregate).toBeVisible();
    await expect(ordinary).toBeHidden();
    await expect(aggregate.locator(".rtchat__run")).toHaveCount(2);
    await page.screenshot({ path: info.outputPath("phone-routine-split.png") });
  } finally {
    try {
      if (!page.isClosed()) await page.goto("about:blank");
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  }
});
