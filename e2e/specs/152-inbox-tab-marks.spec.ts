// The Inbox's tabs tell from outside what goes on in them: a spinner by the count while something in a tab runs, a dot
// over its name while it holds unread news the owner is not looking at.
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

test("a tab shows a spinner while its chat runs and a dot for its news until it is shown", async ({ page }) => {
  // A core of its own: the shared world's chats run and get answers of their own, so its tabs never sit still.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const env = await startCore({
    port: 0,
    llm: scriptedLlm(async () => {
      await held;
      return say("Listo, ya está.");
    }),
  });
  const snapshot = Promise.withResolvers<void>();
  try {
    await env.client.call("setup.finish", {});
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    // Hold the initial snapshot until the live running state has reached the panel.
    await page.route("**/rpc/surfaces.list", async (route) => {
      const response = await route.fetch();
      await snapshot.promise;
      await route.fulfill({ response });
    });
    const listed = page.waitForResponse("**/rpc/threads.list");
    await page.goto(`${env.core.url}/`);
    await listed;
    const inbox = page.getByRole("region", { name: "Inbox" });
    const tab = (name: string) => inbox.getByRole("radio", { name: new RegExp(`^${name}`) });
    await tab("Rutinas").click();
    await expect(tab("Rutinas")).toBeChecked();

    await env.client.call("threads.send", { thread: chat.id, text: "revisá el contrato de Northwind" });
    await expect(tab("Chats").getByRole("img", { name: "1 en curso" })).toBeVisible();
    snapshot.resolve();
    await expect(page.locator(".chat__header")).toBeVisible();
    await expect(tab("Chats").getByRole("img", { name: "1 en curso" })).toBeVisible();
    await expect(tab("Chats").locator(".apx-spinner")).toBeVisible();
    await expect(tab("Rutinas").getByRole("img", { name: /en curso$/ })).toHaveCount(0);

    release();
    await env.settle(chat.id);
    await expect(tab("Chats").getByRole("img", { name: /en curso$/ })).toHaveCount(0);
    // Done: the same count, now what waits to be read, by a still dot instead of the spinner.
    await expect(tab("Chats").getByRole("img", { name: "1 sin leer" })).toBeVisible();
    await expect(tab("Chats").locator(".apx-spinner")).toHaveCount(0);
    await expect(tab("Rutinas").getByRole("img", { name: /sin leer$/ })).toHaveCount(0);

    // Shown, the tab keeps its count until the chat is read.
    await tab("Chats").click();
    await expect(tab("Chats").getByRole("img", { name: "1 sin leer" })).toBeVisible();
    await expect(inbox.locator(".apx-convrow.is-unread")).toHaveCount(1);
  } finally {
    // A failed check must not leave the model held: closing the core waits for its run.
    snapshot.resolve();
    release();
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});

test("a chat deleted before its first snapshot arrives does not reappear", async ({ page }) => {
  const held = Promise.withResolvers<void>();
  const env = await startCore({
    port: 0,
    llm: scriptedLlm(async () => {
      await held.promise;
      return say("ok");
    }),
  });
  const snapshot = Promise.withResolvers<void>();
  try {
    await env.client.call("setup.finish", {});
    const chat = await env.client.call("threads.create", {
      kind: "loose",
      agent_id: "superagent",
      title: "Transient chat",
    });
    await page.route("**/rpc/surfaces.list", async (route) => {
      const response = await route.fetch();
      await snapshot.promise;
      await route.fulfill({ response });
    });
    const listed = page.waitForResponse("**/rpc/threads.list");
    await page.goto(`${env.core.url}/`);
    await listed;
    await env.client.call("threads.delete", { thread: chat.id });
    const marker = await env.client.call("threads.create", {
      kind: "loose",
      agent_id: "superagent",
      title: "Live marker",
    });
    await env.client.call("threads.send", { thread: marker.id, text: "Hold this reply" });
    const inbox = page.getByRole("region", { name: "Inbox" });
    await expect(inbox.getByRole("radio", { name: /^Chats/ }).getByRole("img", { name: "1 en curso" })).toBeVisible();
    snapshot.resolve();
    await expect(page.locator(".chat__header")).toBeVisible();
    await expect(inbox.getByText("Transient chat", { exact: true })).toHaveCount(0);
    await expect(inbox.getByText("Live marker", { exact: true })).toBeVisible();
  } finally {
    held.resolve();
    snapshot.resolve();
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});

test("a tab picked while the chats still load stays picked once they arrive", async ({ page }) => {
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("ok")) });
  try {
    await env.client.call("setup.finish", {});
    // The panel opens on Home, a Chats chat; its list arrives late, as on a slow machine.
    let letThrough = () => {};
    const late = new Promise<void>((resolve) => {
      letThrough = resolve;
    });
    await page.route("**/rpc/threads.list", async (route) => {
      await late;
      await route.continue();
    });
    await page.goto(`${env.core.url}/`);
    const inbox = page.getByRole("region", { name: "Inbox" });
    const tab = (name: string) => inbox.getByRole("radio", { name: new RegExp(`^${name}`) });
    await tab("Rutinas").click();
    await expect(tab("Rutinas")).toBeChecked();
    letThrough();
    await page.waitForResponse("**/rpc/threads.list");
    await expect(page.locator(".chat__header")).toBeVisible();
    await expect(tab("Rutinas")).toBeChecked();
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
