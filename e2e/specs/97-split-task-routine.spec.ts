import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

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
