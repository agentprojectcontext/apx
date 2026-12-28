import { fileURLToPath } from "node:url";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

const webDist = fileURLToPath(new URL("../../apps/web/dist", import.meta.url));

test("a long link button is cut short in a narrow chat, which never scrolls sideways", async ({ page }) => {
  const llm = scriptedLlm(() =>
    say("Ready: [the separate session that looks into the whole of Northwind planning and its budget](apx://inbox)."),
  );
  const env = await startCore({ llm, webDist });
  try {
    await env.client.call("setup.finish", {});
    await env.client.call("threads.send", { thread: "home", text: "Open it" });
    await env.settle("home");
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto(`${env.core.url}/#thread=home`);
    const button = page.locator(".transcript .applink");
    await expect(button).toBeVisible();
    const chat = page.locator(".chat__scroll").filter({ has: button });
    const widths = await chat.evaluate((el) => ({
      inside: el.scrollWidth,
      own: el.clientWidth,
      right: el.getBoundingClientRect().right,
    }));
    expect(widths.inside).toBeLessThanOrEqual(widths.own);
    const box = await button.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(widths.right);
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
