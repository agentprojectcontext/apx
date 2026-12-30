import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { SUPER_AGENT_ID } from "../../packages/protocol/src/constants.ts";
import { expect, test } from "./kit.ts";

for (const [width, scheme] of [
  [1280, "dark"],
  [390, "light"],
] as const) {
  test(`a specialty and Home keep different faces with the same hat (${width}px)`, async ({ page }, info) => {
    const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Daily report.")) });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      await env.client.call("setup.finish", {});
      const { hat } = await env.client.call("hats.save", {
        name: "Markets",
        instructions: "Check the daily trend.",
        shape: "tophat",
      });
      const run = async (name: string, agent: string, wear?: string | null) => {
        const routine = await env.client.call("routines.set", {
          name,
          agent,
          schedule: { kind: "manual" },
          prompt: "Report the daily trend.",
        });
        const { thread_id } = await env.client.call("routines.run", { routine: routine.id });
        await env.settle(thread_id);
        if (wear !== undefined) await env.client.call("threads.hat", { thread: thread_id, hat: wear });
        return page.locator(`[data-chat-drag="routine:${routine.id}"] .apx-convrow`);
      };
      const personal = await run("Agenda", SUPER_AGENT_ID);
      const dressed = await run("Agenda · Mercados", SUPER_AGENT_ID, hat.id);
      const plain = await run("Resumen diario", hat.id, null);
      const morning = await run("btc-morning", hat.id);
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.goto(`${env.core.url}/?lang=es#view=inbox`);
      if (width < 600) await page.getByRole("button", { name: "Volver a los chats", exact: true }).first().click();
      const inbox = page.getByRole("region", { name: "Inbox", exact: true });
      await inbox.getByRole("radio", { name: /^Rutinas/ }).click();
      for (const row of [morning, plain]) {
        await expect(row.locator(".apx-blob__body")).toHaveAttribute("src", /base-robot/);
        await expect(row.locator(".apx-blob__eyes")).toHaveCount(0);
      }
      for (const row of [personal, dressed])
        await expect(row.locator(".apx-blob__body")).toHaveAttribute("src", /menta/);
      for (const row of [morning, dressed])
        await expect(row.locator(".apx-hat--worn image")).toHaveAttribute("href", /tophat/);
      for (const row of [plain, personal]) await expect(row.locator(".apx-hat--worn")).toHaveCount(0);
      await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode())));
      await inbox.screenshot({ path: info.outputPath(`faces-${width}.png`) });
      await morning.click();
      await expect(page.locator(".rtchat__run").first()).toBeVisible();
      const signature = page.locator(".rtchat__run .apx-msgmeta__agent");
      await expect(signature).toHaveText("Agente genérico");
      await expect(signature.locator(".apx-blob__body")).toHaveAttribute("src", /base-robot/);
      await expect(page.locator(".rtchat__run .noticeline.is-hat")).toHaveText(
        "Agente genérico se puso el sombrero de Markets",
      );
      await page.screenshot({ path: info.outputPath(`chat-${width}.png`) });
      if (width > 600) {
        const { agents } = await env.client.call("agents.list", {});
        const home = agents.find((a) => a.id === SUPER_AGENT_ID);
        if (!home) throw new Error("Missing Home agent");
        await dressed.click();
        await expect(signature).toHaveText(home.name);
        await plain.click();
        await expect(signature).toHaveText("Agente genérico");
      }
      expect(errors).toEqual([]);
    } finally {
      try {
        if (!page.isClosed()) await page.goto("about:blank");
      } finally {
        await env.core.close();
        await env.cleanup();
      }
    }
  });
}
