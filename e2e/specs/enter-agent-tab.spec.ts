// An agent needs the owner in a page of its browser: the card on the task and in its chat takes them to that very tab.

import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { ApxClient } from "../../packages/protocol/src/client.ts";
import { expect, test } from "./kit.ts";

for (const width of [1280, 390])
  test(`an agent's page is entered from its task, and Done lets it go on (${width}px)`, async ({ page }, info) => {
    // A real picture, as the browser sends it.
    await page.goto("about:blank");
    const PAGE = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 800;
      c.height = 600;
      const g = c.getContext("2d") as CanvasRenderingContext2D;
      g.fillStyle = "white";
      g.fillRect(0, 0, 800, 600);
      g.fillStyle = "#111";
      g.font = "34px sans-serif";
      g.fillText("Elegí tu cuenta de Acme", 60, 90);
      g.fillStyle = "#eef2ff";
      g.fillRect(60, 130, 460, 70);
      g.fillStyle = "#111";
      g.font = "24px sans-serif";
      g.fillText("user@example.com", 84, 174);
      return c.toDataURL("image/jpeg").split(",")[1] as string;
    });
    const llm = scriptedLlm((req) => {
      const done = (tool: string) => JSON.stringify(req.messages).includes(`"${tool}"`);
      if (!JSON.stringify(req.tools ?? []).includes("browser_handoff")) return say("Sigo.");
      if (!done("o1")) return callTool("o1", "browser_open", { url: "http://127.0.0.1:9000/elegir" });
      if (!done("h1"))
        return callTool("h1", "browser_handoff", { tab: "t1", reason: "Elegí la cuenta de Acme para seguir" });
      return say("Gracias, sigo con la cuenta elegida.");
    });
    const env = await startCore({ port: 0, llm });
    const node = await new ApxClient({ url: env.core.url }).connect("node", ["browser"]);
    const tab = {
      tab: "t1",
      url: "http://127.0.0.1:9000/elegir",
      title: "Elegir cuenta",
      profile: "shared",
      live: true,
      control: { kind: "idle" } as Record<string, unknown>,
    };
    let handed: ((v: unknown) => void) | undefined;
    const modes: string[] = [];
    node.onRequest(async (method, raw) => {
      const p = (raw ?? {}) as Record<string, string>;
      if (method === "browser.hold") return { ok: true };
      if (method === "browser.tabs") return { tabs: [tab] };
      if (method === "browser.open") return Object.assign(tab, { profile: p.profile });
      if (method === "browser.handoff") {
        tab.control = { kind: "handoff", by: p.by, reason: p.reason, since: new Date().toISOString() };
        return new Promise((resolve) => {
          handed = resolve;
        });
      }
      if (method === "browser.frame") {
        if (Number(p.after ?? 0) > 0) return new Promise(() => {});
        return { seq: 1, mime: "image/jpeg", data: PAGE, width: 800, height: 600 };
      }
      if (method === "browser.control") {
        modes.push(p.mode ?? "");
        tab.control = { kind: "idle" };
        handed?.({ resolved: true, url: tab.url, title: tab.title });
        return tab;
      }
      throw new Error(`unexpected ${method}`);
    });
    try {
      await env.client.call("setup.finish", {});
      const { id } = await env.client.call("tasks.create", {
        title: "Publicar la app de Acme",
        description: "Dejarla publicada.",
        status: "doing",
        assignee: "vera",
      });
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${id}`);
      await expect
        .poll(() => env.core.store.inputs.pending(env.core.store.threads.byTask(id)[0]?.id ?? "").length)
        .toBe(1);
      const card = page.getByRole("region", { name: "Necesita tu respuesta para seguir" });
      await expect(card).toContainText("Elegí la cuenta de Acme para seguir");
      await expect(card).toContainText("Elegir cuenta");
      const enter = card.getByRole("button", { name: "Entrar a la página" });
      await expect(enter).toBeVisible();
      await page.screenshot({ path: info.outputPath(`entrar-${width}.png`) });
      const entered = page.waitForResponse((r) => r.url().endsWith("/rpc/browser.enter"));
      await enter.click();
      expect((await entered).ok()).toBe(true);
      const image = page.locator(".browser").getByRole("img", { name: "Vista en vivo de la pestaña" });
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(800);
      await page.screenshot({ path: info.outputPath(`adentro-${width}.png`) });
      await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${id}`);
      await card.getByRole("button", { name: "Listo", exact: true }).click();
      await expect(card).toHaveCount(0);
      expect(modes).toContain("done");
      await expect.poll(() => env.core.store.tasks.get(id)?.awaits_owner).toBe(false);
    } finally {
      await page.goto("about:blank");
      node.close();
      await env.core.close();
      await env.cleanup();
    }
  });
