// A delegated session is labelled as such and can become the owner's: "Pasar a sesión" in its read-only banner or its
// row's menu opens the new session; the old one says where it goes on (DECISIONS.md#d-322).
import net from "node:net";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { test as base, expect } from "./kit.ts";

/** This spec's own core, on a port known up front: the busy refusal is a deliberate 409 the page logs once. */
const port = await new Promise<number>((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address() as net.AddressInfo;
    server.close(() => resolve(port));
  });
});
const test = base.extend({
  expectedConsoleErrors: [
    {
      path: `http://127.0.0.1:${port}/rpc/sessions.promote`,
      text: "Failed to load resource: the server responded with a status of 409 (Conflict)",
    },
  ],
});

type Env = Awaited<ReturnType<typeof startCore>>;

/** A chat of the super-agent's that delegated to Vera: sessions done, one still working, and an engine's. */
function seed(env: Env) {
  const { store } = env.core;
  const vera = store.agents.get("vera")?.id ?? "";
  const deadline = () => new Date(Date.now() + 3_600_000).toISOString();
  const root = store.threads.create({ kind: "loose", title: "Informe trimestral", agent_ids: ["superagent"] });
  const parent = store.runs.create({
    thread_id: root.id,
    agent_id: "superagent",
    trigger: "user",
    input: { origin: { kind: "user" }, text: "Armá el informe" },
    deadline_at: deadline(),
  });
  store.runs.setState(parent, "completed", undefined, { reason: "normal" });
  const delegated = (title: string, working: boolean) => {
    const sub = store.threads.create({
      kind: "a2a",
      title,
      agent_ids: [vera, "superagent"],
      parent_id: root.id,
      session: title,
    });
    const run = store.runs.create({
      thread_id: sub.id,
      agent_id: vera,
      trigger: "a2a",
      parent_run_id: parent.id,
      depth: 1,
      input: {
        origin: { kind: "agent", id: "superagent", name: "Roby", thread_id: root.id, run_id: parent.id },
        text: `Revisá ${title}`,
      },
      deadline_at: deadline(),
    });
    const answer = store.messages.add({
      thread_id: sub.id,
      author: { kind: "agent", id: vera },
      parts: [{ type: "text", text: "Encontré tres fuentes; la de 2021 es la mejor." }],
      run_id: run.id,
    });
    store.runs.patch(run, { message_id: answer.id });
    if (working) store.runs.setState(store.runs.get(run.id) ?? run, "working");
    else store.runs.setState(store.runs.get(run.id) ?? run, "completed", undefined, { reason: "normal" });
    return sub;
  };
  const done = delegated("Fuentes del informe", false);
  const busy = delegated("Gráficos del informe", true);
  const code = store.threads.create({
    kind: "code",
    title: "Arreglar el script del informe",
    agent_ids: [vera],
    parent_id: root.id,
    engine: "claude",
    session: "script",
  });
  // The caller's chat keeps the card of what it asked Vera.
  store.messages.add({
    thread_id: root.id,
    author: { kind: "agent", id: "superagent" },
    parts: [
      { type: "subthread", thread_id: done.id, agent_id: vera, title: "Fuentes del informe", state: "completed" },
    ],
  });
  return { root, done, busy, code };
}

for (const width of [1280, 390]) {
  test(`a delegated session is labelled and becomes the owner's, at ${width}px`, async ({ page }, info) => {
    const env = await startCore({ port, llm: scriptedLlm(() => say("Listo.")) });
    try {
      await env.client.call("setup.finish", {});
      const { root, done, busy, code } = seed(env);
      await page.addInitScript(() => {
        if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
      });
      await page.setViewportSize({ width, height: 844 });
      const shot = (name: string) => page.screenshot({ path: info.outputPath(`t10-${name}-${width}.png`) });
      const banner = page.locator(".chat__readonly");
      const promote = banner.getByRole("button", { name: "Pasar a sesión" });
      /** The chat list, which a phone shows instead of the chat. */
      const toList = async () => {
        await page.goto(`${env.core.url}/#thread=home`);
        if (width < 768) await page.getByRole("button", { name: "Volver a los chats" }).click();
      };

      // The list: delegated sessions say so where an engine's said who started it.
      await toList();
      const engineRow = page.locator(".threadrow-wrap", { hasText: "Arreglar el script del informe" });
      await expect(engineRow).toContainText("Delegada");
      await expect(page.locator(".threadrow-wrap", { hasText: "Informe trimestral" })).not.toContainText("Delegada");
      await shot("inbox-rows");

      // A delegated session: read only, labelled, with the button.
      await page.goto(`${env.core.url}/#thread=${done.id}`);
      await expect(banner).toContainText("Conversación entre agentes · solo lectura");
      await expect(page.locator(".chat__header")).toContainText("Delegada");
      await expect(promote).toBeVisible();
      await shot("delegated");

      // Pressing it opens the new session, the owner's, which links back.
      await promote.click();
      await expect.poll(() => env.core.store.threads.get(done.id)?.moved_to).toBeTruthy();
      const made = env.core.store.threads.get(done.id)?.moved_to ?? "";
      await expect(page).toHaveURL(new RegExp(`thread=${made}`));
      await expect(page.getByRole("textbox", { name: /^Escribile a/ })).toBeVisible();
      const back = page.getByRole("button", { name: "Viene de una sesión delegada" });
      await expect(back).toBeVisible();
      await shot("new");

      // The old one says where it goes on, and no longer offers the button.
      await back.click();
      await expect(page).toHaveURL(new RegExp(`thread=${done.id}`));
      const onward = banner.getByRole("button", { name: "Sigue en tu sesión" });
      await expect(onward).toBeVisible();
      await expect(promote).toHaveCount(0);
      await shot("moved");
      await onward.click();
      await expect(page).toHaveURL(new RegExp(`thread=${made}`));

      // The caller's card of that session opens where it goes on.
      await page.goto(`${env.core.url}/#thread=${root.id}`);
      await page
        .getByRole("button", { name: /Fuentes del informe/ })
        .and(page.locator(".apx-subthread__head"))
        .click();
      await page.getByRole("button", { name: "Abrir el chat de Vera" }).click();
      await expect(page).toHaveURL(new RegExp(`thread=${made}`));

      // A session still working is refused with its line.
      await page.goto(`${env.core.url}/#thread=${busy.id}`);
      await promote.click();
      await expect(page.getByText("Todavía está trabajando: detenela primero.")).toBeVisible();
      expect(env.core.store.threads.get(busy.id)?.moved_to).toBeUndefined();
      await shot("busy");

      // The row's menu does the same.
      await toList();
      await engineRow.click({ button: "right" });
      await page.getByRole("menuitem", { name: "Pasar a sesión" }).click();
      await expect.poll(() => env.core.store.threads.get(code.id)?.moved_to).toBeTruthy();
      const fromMenu = env.core.store.threads.get(code.id)?.moved_to ?? "";
      await expect(page).toHaveURL(new RegExp(`thread=${fromMenu}`));
      expect(env.core.store.threads.get(fromMenu)?.parent_id).toBeUndefined();
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
