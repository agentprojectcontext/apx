// Working and thinking stay as compact as the tool steps, and neither becomes chat history.
import { expect, open, rpc, test, world } from "./kit.ts";

for (const [language, width, launch] of [
  ["es", 1280, "public"],
  ["es", 365, "spring"],
  ["en", 1280, "internal"],
  ["en", 365, "summer"],
] as const) {
  test(`live agent activity matches the steps (${language}, ${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((lang) => localStorage.setItem("apx.prefs", JSON.stringify({ language: lang })), language);
    await rpc("setup.finish");
    type Agent = { id: string; name: string };
    const agent =
      language === "es"
        ? (await rpc<{ agent: Agent }>("agents.get", { agent: "superagent" })).agent
        : await rpc<Agent>("agents.create", { slug: `${launch}-launch-helper`, name: "Launch helper" });
    const chat = await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: agent.id, title: "Launch" });
    await open(page, `#thread=${chat.id}`);
    await page.clock.install();
    const prompt = `Think first about the ${launch} launch`;
    await world.streamGate(prompt, "hold");
    const transcript = page.locator(".transcript");
    const activity = transcript.getByRole("status").filter({ has: page.locator(".apx-activity__label") });
    const label = activity.locator(".apx-activity__label");
    const pill = activity.locator(".apx-activity__pill");
    const avatar = activity.locator(".apx-activity__who > *");
    const dots = activity.locator(".apx-activity__dots");
    const thinking = transcript.locator(".transcript__thinking");
    const step = transcript.locator(".apx-actions__item").first();
    const middle = async (part: typeof activity) => {
      const b = await part.boundingBox();
      return b ? b.y + b.height / 2 : Number.NaN;
    };
    const checkActivity = async (state: "working" | "thinking", words: string) => {
      await activity.scrollIntoViewIfNeeded();
      await expect(label).toContainText(`${agent.name} ${words}… · `);
      await expect(label).toHaveText(/· [0-9]+ s$/);
      await expect(label).toHaveCSS("font-size", await step.evaluate((el) => getComputedStyle(el).fontSize));
      await expect(avatar).toHaveAccessibleName(agent.name);
      await expect(avatar).toHaveCSS("height", "26px");
      await expect(pill).toHaveCSS("height", "26px");
      await expect(dots.locator("i")).toHaveCount(3);
      for (const part of [avatar, dots]) {
        expect(Math.abs((await middle(part)) - (await middle(pill)))).toBeLessThan(4);
      }
      if (state === "thinking") {
        // The detail enters with an animation; compare after it reaches its resting alignment.
        await expect.poll(async () => Math.abs((await middle(thinking)) - (await middle(pill)))).toBeLessThan(4);
      }
      await page.screenshot({ path: info.outputPath(`${state}-${language}-${width}.png`), animations: "disabled" });
    };
    try {
      const box = page.getByRole("textbox", { name: /^(Escribile a|Message) / });
      await box.fill(prompt);
      await box.press("Enter");
      const stepsToggle = transcript.locator(".apx-actions__head").first();
      await expect(stepsToggle).toBeVisible();
      if ((await stepsToggle.getAttribute("aria-expanded")) !== "true") await stepsToggle.click();
      await expect(step).toBeVisible();
      await expect.poll(() => world.modelCarried(`Review the ${launch} launch dates`)).toBe(true);
      await expect(activity).toHaveClass(/apx-tone--neutral/);
      await expect(thinking).toHaveCount(0);
      await page.clock.fastForward(3000);
      await checkActivity("working", language === "es" ? "está trabajando" : "is working");
      await world.streamGate(prompt, "next");
      await expect(thinking).toHaveText("The owner wants a plan.");
      await checkActivity("thinking", language === "es" ? "está pensando" : "is thinking");
      await world.streamGate(prompt, "next");
      await expect(thinking).toHaveText("Launch is close.");
      await world.streamGate(prompt, "next");
      await expect(transcript.getByText(`Got it: ${prompt}`)).toBeVisible();
      await expect(activity).toHaveCount(0);
      await expect(thinking).toHaveCount(0);
      // The avatar under the answer stays at its own size.
      const face = transcript.locator(".apx-msgmeta__agent").last().locator("> *").first();
      await expect(face).toHaveCSS("height", "16px");
      await page.reload();
      await expect(transcript.getByText(`Got it: ${prompt}`)).toBeVisible();
      await expect(transcript.getByText("Launch is close.")).toHaveCount(0);
    } finally {
      await world.streamGate(prompt, "clear");
    }
  });
}
