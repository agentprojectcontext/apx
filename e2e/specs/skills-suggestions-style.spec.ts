import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

const nearMiss = "native-release-readiness-checklist";
const description =
  "Check the release on a real device before shipping. Review startup, sign-in, notifications, and offline behavior. Record what passed and what still needs a check.";

for (const [language, width, colorScheme] of [
  ["es", 365, "dark"],
  ["en", 1280, "light"],
] as const) {
  test(`suggested skills are neutral and their details have room (${language}, ${width}px)`, async ({ page }, info) => {
    test.setTimeout(55_000);
    const env = await startCore({ llm: scriptedLlm(() => say("Ready.")) });
    try {
      await env.client.call("setup.finish", {});
      await env.client.call("skills.save", {
        name: nearMiss,
        target: "global",
        content: `---\nname: ${nearMiss}\ndescription: ${description}\n---\nReview the release evidence.\n`,
      });
      const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", title: "Release" });
      const answer = (parts: Parameters<typeof env.core.store.messages.add>[0]["parts"]) =>
        env.core.store.messages.add({ thread_id: chat.id, author: { kind: "agent", id: "superagent" }, parts });
      answer([
        { type: "skills", engine: "", loaded: ["release-notes"], hinted: [], scored: [] },
        { type: "text", text: "Release notes are ready." },
      ]);
      answer([
        {
          type: "skills",
          engine: "local/embeddinggemma",
          loaded: [],
          strong: ["release-plan"],
          hinted: ["device-check"],
          scored: [{ name: nearMiss, sim: 0.39 }],
        },
        { type: "text", text: "Here are the checks before shipping." },
      ]);
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 760 });
      await page.addInitScript((lang) => {
        if (window === window.top && location.protocol === "http:") {
          localStorage.setItem("apx.prefs", JSON.stringify({ language: lang }));
        }
      }, language);
      await page.goto(`${env.core.url}/#thread=${chat.id}`);
      const transcript = page.locator(".transcript");
      const trigger = transcript.getByRole("button", { name: `~${nearMiss}`, exact: true });
      await expect(transcript.getByText("Here are the checks before shipping.", { exact: true })).toBeVisible({
        timeout: 15_000,
      });
      await expect(trigger).toBeVisible();
      await page.screenshot({ path: info.outputPath(`suggestions-${width}.png`) });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const panel = page.getByRole("dialog", { name: nearMiss, exact: true });
      await expect(panel.getByText(description)).toBeVisible();
      const why = panel.getByText(language === "es" ? /^Considerada:/ : /^Considered:/);
      await expect(why).toBeVisible();
      await page.screenshot({ path: info.outputPath(`skill-detail-${width}.png`) });

      const muted = await why.evaluate((el) => getComputedStyle(el).color);
      for (const chip of [
        trigger,
        transcript.getByRole("button", { name: "release-plan", exact: true }),
        transcript.getByRole("button", { name: "device-check?", exact: true }),
        transcript.getByRole("img", { name: /local\/embeddinggemma/ }),
      ]) {
        expect.soft(await chip.evaluate((el) => getComputedStyle(el).color), `${chip} is neutral`).toBe(muted);
      }
      await expect(transcript.getByRole("button", { name: "release-notes", exact: true })).not.toHaveCSS(
        "color",
        muted,
      );
      expect.soft(await panel.evaluate((el) => getComputedStyle(el).padding), "room around the detail").toBe("16px");
      const bounds = await panel.boundingBox();
      expect(bounds?.x).toBeGreaterThanOrEqual(0);
      expect(bounds ? bounds.x + bounds.width : Infinity).toBeLessThanOrEqual(width);

      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(trigger).toBeFocused();
      await trigger.click();
      await panel.getByRole("button", { name: language === "es" ? "Abrir skill" : "Open skill" }).click();
      await expect(page.getByText("Review the release evidence.", { exact: true })).toBeVisible();
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
