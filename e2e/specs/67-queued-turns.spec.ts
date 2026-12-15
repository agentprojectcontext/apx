// A helper's result that arrives while its caller is still working waits as a turn of that chat: the running
// popover and the chat's processes both list it under the working turn, named after the helper, with the same count;
// in the chat's agents it opens the helper's conversation.
import type { Agent, Thread } from "../../packages/protocol/src/domain.ts";
import { expect, open, rpc, test, world } from "./kit.ts";

test("a queued delegation result shows, named, with its chat's working turn in the popover and the processes", async ({
  page,
}) => {
  await rpc("setup.finish");
  const { agents } = await rpc<{ agents: Agent[] }>("agents.list");
  const agent = agents.find((a) => a.kind === "secretary");
  if (!agent) throw new Error("Missing super-agent");
  const root = await rpc<Thread>("threads.create", { kind: "loose", agent_id: agent.id, title: "Parity audit" });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page, `#thread=${root.id}&panel=agents`);
  // Other specs share this core and may leave chats working or waiting: the popover's counts are read as a change.
  const tabs = page.locator(".running__tabs .running__tabn");
  await page.locator("button.running").click();
  const was = (await tabs.allTextContents()).map(Number);
  await page.keyboard.press("Escape");
  const mainChat = page.locator(`[data-chat-pane="${root.id}"] .chat`);
  const composer = mainChat.getByRole("textbox").last();
  await composer.fill("start a worker and keep going");
  await composer.press("Enter");

  const side = page.getByRole("complementary", { name: "Panel lateral" });
  // The chat's own turn, the result queued behind it; the helper's conversation is over.
  await expect(side.getByText("Activos (2)")).toBeVisible();
  await expect(side.locator(".agents__row.is-own")).toContainText("En curso");
  await expect(side.locator(".turns__row")).toHaveCount(1);
  await expect(side.locator(".turns__row")).toContainText("Resultado de Scout");
  await expect(side.locator(".turns__row")).toContainText("En cola");
  await expect(side.getByText("Terminados (1)")).toBeVisible();

  await page.locator("button.running").click();
  await expect(tabs.nth(0)).toHaveText(String((was[0] ?? 0) + 2));
  await expect(tabs.nth(1)).toHaveText(String(was[1] ?? 0));
  const list = page.locator(".running__list");
  await expect(list.locator(".running__row").filter({ hasText: "Parity audit" })).toBeVisible();
  await expect(list.locator(".turns__row")).toHaveCount(1);
  await expect(list.locator(".turns__row")).toContainText("Resultado de Scout");
  await page.keyboard.press("Escape");

  // In the chat's agents it opens Scout's conversation, where it comes from.
  if (process.env.SHOTS) await side.screenshot({ path: `${process.env.SHOTS}/queued-turn.png` });
  await side.locator(".turns__row").click();
  await expect(side.getByRole("tab", { selected: true })).toContainText("Scout");
  await side.getByRole("tab", { name: /^Todos/ }).click();

  // Once the caller's turn ends, the result runs and nothing is left waiting.
  await expect(side.getByText("Activos (0)")).toBeVisible({ timeout: 20_000 });
  await expect(side.locator(".turns__row")).toHaveCount(0);
});

test("a working agent stops from the running popover, only once the owner confirms", async ({ page }, info) => {
  await rpc("setup.finish");
  const { agents } = await rpc<{ agents: Agent[] }>("agents.list");
  const agent = agents.find((a) => a.kind === "secretary");
  if (!agent) throw new Error("Missing super-agent");
  const root = await rpc<Thread>("threads.create", { kind: "loose", agent_id: agent.id, title: "Long audit" });
  await page.setViewportSize({ width: 1920, height: 1080 });
  const prompt = "write slowly while the owner reviews stop confirmation";
  await world.streamGate(prompt, "hold");
  const captured = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  let intercepted = false;
  try {
    const initialRead = page.waitForResponse(
      (response) =>
        response.url().endsWith("/rpc/threads.get") && response.request().postDataJSON()?.thread === root.id,
    );
    await open(page, `#thread=${root.id}`);
    await (await initialRead).finished();
    await page.route("**/rpc/threads.get", async (route) => {
      if (intercepted || route.request().postDataJSON()?.thread !== root.id) return route.continue();
      intercepted = true;
      const snapshot = await route.fetch();
      captured.resolve();
      await release.promise;
      await route.fulfill({ response: snapshot });
      delivered.resolve();
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await captured.promise;
    const composer = page.locator(`[data-chat-pane="${root.id}"] .chat`).getByRole("textbox").last();
    await composer.fill(prompt);
    await composer.press("Enter");

    const working = async () => (await rpc<{ thread: Thread }>("threads.get", { thread: root.id })).thread.state;
    await expect.poll(working).toBe("working");
    await page.locator("button.running").click();
    const line = page.locator(".running__line").filter({ hasText: "Long audit" });
    await expect(line).toBeVisible();
    release.resolve();
    await delivered.promise;
    await line.hover();
    await page.screenshot({ path: info.outputPath("working-desktop.png") });
    await line.getByRole("button", { name: "Detener" }).click();
    const dialog = page.getByRole("dialog", { name: `¿Detener a ${agent.name}?` });
    await expect(dialog).toContainText("Long audit");
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog).toBeHidden();
    expect(await working()).toBe("working");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: info.outputPath("working-phone.png") });
    await page.setViewportSize({ width: 1920, height: 1080 });

    await page.locator("button.running").click();
    await line.hover();
    await line.getByRole("button", { name: "Detener" }).click();
    await dialog.getByRole("button", { name: "Detener" }).click();
    await expect.poll(working).not.toBe("working");
  } finally {
    release.resolve();
    await world.streamGate(prompt, "clear");
  }
});
