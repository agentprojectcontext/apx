// What Auto decided about each deletion or other call shows on the chat's step and in Settings › Agents
// (DECISIONS.md#d-281, DECISIONS.md#d-283).
import { mkdir, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { workDir } from "../../apps/core/src/tools/folders.ts";
import { expect, test } from "./kit.ts";

const JUDGE = "You decide whether an AI agent may run a deletion";
const ACTION_JUDGE = "You decide whether an AI agent working for its owner";

const auto = test.extend<{ autoCore: Awaited<ReturnType<typeof startCore>> & { runnerCommand: string } }>({
  autoCore: async ({ baseURL: _baseURL }, use) => {
    // A local peer closes SSH immediately: the test needs the remote policy, not DNS or an outside runner.
    await using runner = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => runner.listen(0, "127.0.0.1", resolve));
    const address = runner.address();
    if (!address || typeof address === "string") throw new Error("Missing runner address");
    const runnerCommand = `ssh -o BatchMode=yes -o ConnectTimeout=1 -p ${address.port} 127.0.0.1 'docker ps'`;
    const env = await startCore({
      port: 0,
      llm: scriptedLlm((req, { said, afterTool }) => {
        if (String(req.messages[0]?.content).startsWith(JUDGE))
          return say('{"decision":"run","why":"registros de esta tarea"}');
        if (String(req.messages[0]?.content).startsWith(ACTION_JUDGE))
          return say('{"decision":"run","why":"Para revisar el runner."}');
        if (afterTool) return say("Listo.");
        if (said.includes("coverage")) return callTool("c1", "shell", { command: "rm -rf coverage" });
        if (said.includes("runner")) return callTool("r1", "shell", { command: runnerCommand });
        if (said.includes("registros"))
          return callTool("j1", "shell", { command: "find tmp-logs -name '*.log' -exec rm -f {} +" });
        return callTool("g1", "shell", { command: "rm -rf logs/*" });
      }),
    });
    try {
      await use({ ...env, runnerCommand });
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  },
});

auto("the step says what Auto decided and the settings list every decision", async ({ page, autoCore: env }, info) => {
  try {
    await env.client.call("setup.finish", {});
    await env.client.call("panel.set_mode", { mode: "advanced" });
    env.core.store.settings.set("model_aux", "openai/gpt-4o-mini");
    const cwd = workDir(env.core.store, env.home, {});
    await mkdir(path.join(cwd, "coverage", "all"), { recursive: true });
    await mkdir(path.join(cwd, "tmp-logs"), { recursive: true });
    await writeFile(path.join(cwd, "tmp-logs", "run.log"), "x\n");
    await mkdir(path.join(cwd, "logs"), { recursive: true });
    await writeFile(path.join(cwd, "logs", "app.log"), "the owner's\n");
    const born = (await stat(path.join(cwd, "logs", "app.log"))).birthtimeMs;
    await expect.poll(() => Date.now() > born + 2).toBe(true);
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", title: "Limpieza" });
    for (const text of ["borrá coverage", "borrá los registros", "mirá el runner"]) {
      await env.client.call("threads.send", { thread: chat.id, text });
      try {
        await env.settle(chat.id);
      } catch (error) {
        await info.attach("auto-run-state", {
          body: JSON.stringify({
            text,
            chat: await env.client.call("threads.get", { thread: chat.id }),
            pending: await env.client.call("runs.pending", { thread: chat.id }),
          }),
          contentType: "application/json",
        });
        throw error;
      }
    }
    await env.client.call("threads.send", { thread: chat.id, text: "vaciá logs" });
    await expect.poll(async () => (await env.client.call("runs.pending", { thread: chat.id })).inputs.length).toBe(1);

    const lines = page.locator(".turn__autodel");
    for (const [width, layout] of [
      [1280, "desktop"],
      [390, "phone"],
    ] as const) {
      await page.setViewportSize({ width, height: 844 });
      // Changing only the fragment retains the open disclosure from the previous viewport.
      await page.goto("about:blank");
      await page.goto(`${env.core.url}/#thread=${chat.id}`);
      // Only what went ahead has a line: what waited for the owner is its card.
      await expect(lines).toHaveCount(3);
      await expect(lines.nth(0)).toHaveText("Auto lo aprobó");
      await expect(lines.nth(2)).toHaveText("Auto lo aprobó");
      await lines.nth(0).getByRole("button").first().click();
      await expect(lines.nth(0)).toContainText("Regla fija");
      // The why waits for the line to open.
      await expect(lines.nth(2)).not.toContainText("para revisar el runner");
      await lines.nth(2).getByRole("button").first().click();
      await expect(lines.nth(2)).toContainText("fake-1 · para revisar el runner");
      await lines.nth(2).scrollIntoViewIfNeeded();
      const file = info.outputPath(`auto-decisions-${layout}-chat.png`);
      await page.screenshot({ path: file, animations: "disabled" });
      await info.attach(`auto-decisions-${layout}-chat`, { path: file, contentType: "image/png" });

      await page.getByRole("button", { name: /^Cuenta/ }).click();
      await page.getByRole("menuitem", { name: /^Configuración(?! inicial)/ }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Agentes", exact: true }).click();
      const list = page.locator(".autodels");
      await expect(list.locator(".autodels__row")).toHaveCount(4);
      await expect(list.locator(".autodels__row").first()).toContainText("Auto te preguntó");
      const judged = list.locator(".autodels__row").nth(1);
      await expect(judged).toContainText("Auto lo aprobó");
      await expect(judged.locator(".autodels__who")).toHaveText(
        `Roby · Ejecutó ${env.runnerCommand.replace(" 'docker ps'", "…")}`,
      );
      await judged.getByRole("button").first().click();
      await expect(judged).toContainText("fake-1 · para revisar el runner");
      await list.scrollIntoViewIfNeeded();
      const shot = info.outputPath(`auto-decisions-${layout}-settings.png`);
      await page.screenshot({ path: shot, animations: "disabled" });
      await info.attach(`auto-decisions-${layout}-settings`, { path: shot, contentType: "image/png" });
      await list.getByRole("radio", { name: "Aprobados" }).click();
      await expect(list.locator(".autodels__row")).toHaveCount(3);
      await list.getByRole("radio", { name: "Todos" }).click();
      await expect(list.locator(".autodels__row")).toHaveCount(4);
      await page.keyboard.press("Escape");
    }
    // A decision opens its chat.
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto(`${env.core.url}/#thread=home`);
    await page.getByRole("button", { name: /^Cuenta/ }).click();
    await page.getByRole("menuitem", { name: /^Configuración(?! inicial)/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Agentes", exact: true }).click();
    const first = page.locator(".autodels__row").first();
    await first.getByRole("button").first().click();
    await first.getByRole("button", { name: "Abrir el chat" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`thread=${chat.id}`));
  } finally {
    if (!page.isClosed()) await page.goto("about:blank");
  }
});
