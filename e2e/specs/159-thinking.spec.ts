// Thinking is visible while the model reasons, then disappears rather than becoming chat history.
import { randomUUID } from "node:crypto";
import { expect, open, test, world } from "./kit.ts";

test("while the agent thinks the chat shows what about, and the answer replaces it", async ({ page }, info) => {
  await open(page);
  const prompt = `Think first about the launch ${randomUUID()}`;
  await world.streamGate(prompt, "hold");
  const shot = async (name: string) => {
    for (const [at, width] of [
      ["pc", 1280],
      ["tel", 390],
    ] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.locator(".transcript > *").last().scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`${name}-${at}.png`), animations: "disabled" });
    }
    await page.setViewportSize({ width: 1280, height: 844 });
  };
  try {
    const box = page.getByRole("textbox", { name: /^Escribile a/ });
    await box.fill(prompt);
    await box.press("Enter");
    const thinking = page.locator(".transcript__thinking");
    await expect(page.locator(".transcript").getByText(/está pensando/)).toBeVisible();
    await expect(thinking).toHaveText("The owner wants a plan.");
    // The agent says it: a bubble in the chat's own colors, beside a face as tall as it.
    const bubble = page.locator(".transcript .apx-activity");
    await expect(bubble).toHaveClass(/apx-tone--neutral/);
    const height = async (part: string) => (await bubble.locator(part).boundingBox())?.height;
    expect(await height(".apx-activity__who > *")).toBe(await height(".apx-activity__pill"));
    // On the same line, after the seconds.
    const middle = async (el: typeof thinking) => {
      const b = await el.boundingBox();
      return b ? b.y + b.height / 2 : Number.NaN;
    };
    expect(Math.abs((await middle(thinking)) - (await middle(bubble.locator(".apx-activity__pill"))))).toBeLessThan(4);
    await shot("pensando");
    await world.streamGate(prompt, "next");
    await expect(thinking).toHaveText("Launch is close.");
    await world.streamGate(prompt, "next");
    await expect(page.locator(".transcript").getByText(`Got it: ${prompt}`)).toBeVisible();
    await expect(thinking).toHaveCount(0);
    // Under the answer, its face goes before its name.
    const face = page.locator(".apx-msgmeta__agent").last().locator("> *").first();
    expect((await face.boundingBox())?.height).toBe(16);
    await shot("respuesta");
    await page.reload();
    await expect(page.locator(".transcript").getByText(`Got it: ${prompt}`)).toBeVisible();
    await expect(page.locator(".transcript").getByText("Launch is close.")).toHaveCount(0);
  } finally {
    await world.streamGate(prompt, "clear");
  }
});
