// The strip of runs in a routine's chat: on the left, away from the scrollbar and the text, with a wave under the pointer.
import { expect, open, rpc, test, until } from "./kit.ts";

// Fill a page of runs so compact marks overflow the short viewport.
const RUNS = 20;
let id = "";

test.beforeAll(async () => {
  await rpc("setup.finish");
  const routine = await rpc<{ id: string }>("routines.set", {
    name: "Vigilar stock",
    agent: "superagent",
    schedule: { kind: "manual" },
    prompt: "nothing worth telling unless the stock is low",
  });
  id = routine.id;
  for (let n = 1; n <= RUNS; n++) {
    await rpc("routines.run", { routine: id });
    await until(async () => {
      const { runs } = await rpc<{ runs: { delivered?: boolean }[] }>("routines.runs", { routine: id });
      return runs.length === n && runs.every((r) => r.delivered !== undefined);
    });
  }
});

for (const width of [1440, 900, 390]) {
  test(`the strip of runs keeps to the left and waves around the pointer (${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page, `#routine=${id}`);
    const marks = page.locator(".rtchat__body .timeline__mark");
    await expect(marks).toHaveCount(RUNS);
    const lines = () =>
      marks.evaluateAll((all) => all.map((el) => Number.parseFloat(getComputedStyle(el, "::before").width)));
    const chat = await page.locator(".rtchat__body").boundingBox();
    const text = await page.locator(".rtchat__divider").last().boundingBox();
    if (!chat || !text) throw new Error("the routine's chat is not on screen");
    await page.screenshot({ path: info.outputPath(`strip-rest-${width}.png`) });

    await marks.nth(4).hover();
    await expect(page.getByText(/· Sin novedades/).last()).toBeVisible();
    // Settled: full under the pointer, then less and less on both sides, down to a short line.
    await expect
      .poll(async () => {
        const w = (await lines()).map(Math.round);
        const at = (i: number) => w[i] ?? 0;
        const falls = at(4) > at(3) && at(3) > at(2) && at(2) > at(1) && at(1) > at(0);
        return falls && at(5) === at(3) && at(6) === at(2) && at(7) === at(1) && at(0) === 6;
      })
      .toBe(true);
    // At its widest it is still clear of the text, and nowhere near the scrollbar.
    const mark = await marks.nth(4).boundingBox();
    expect(mark?.x ?? 0).toBeGreaterThan(chat.x);
    expect((mark?.x ?? 0) + (mark?.width ?? 0)).toBeLessThanOrEqual(text.x);
    await page.screenshot({ path: info.outputPath(`strip-wave-${width}.png`) });

    await marks.first().click();
    await expect(marks.first()).toHaveAttribute("aria-current", "step");
  });
}

test("with more runs than fit, how many came before stays clear of the text", async ({ page }, info) => {
  await page.setViewportSize({ width: 900, height: 235 });
  await open(page, `#routine=${id}`);
  const before = page.locator(".rtchat__body .timeline__more").first();
  await expect(before).toBeVisible();
  const [box, text] = [await before.boundingBox(), await page.locator(".rtchat__divider").last().boundingBox()];
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(text?.x ?? 0);
  await page.screenshot({ path: info.outputPath("strip-short.png") });
});
