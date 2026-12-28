import { fileURLToPath } from "node:url";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

const webDist = fileURLToPath(new URL("../../apps/web/dist", import.meta.url));

test("an alarm rings again and again on the computer until it is stopped; one for the phone does not", async ({
  page,
}) => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")), webDist });
  try {
    await env.client.call("setup.finish", {});
    await page.addInitScript(() => {
      const seen = { shown: [] as string[], closed: 0, beats: 0 };
      Object.assign(window, { __alarm: seen });
      class FakeNotification {
        static permission = "granted";
        constructor(title: string, options: NotificationOptions) {
          if (options.requireInteraction) seen.shown.push(title);
        }
        close() {
          seen.closed++;
        }
      }
      Object.assign(window, { Notification: FakeNotification });
      HTMLMediaElement.prototype.play = async () => {
        seen.beats++;
      };
    });
    const seen = () =>
      page.evaluate(
        () => (window as unknown as { __alarm: { shown: string[]; closed: number; beats: number } }).__alarm,
      );
    await page.goto(`${env.core.url}/#thread=home`);
    await expect(page.getByRole("button", { name: /avisos|notific/i }).first()).toBeVisible();
    // The listener loads after the first paint.
    await page.waitForLoadState("networkidle");

    await env.client.call("alarms.set", { text: "Solo en el celu", on: "phone" });
    const alarm = await env.client.call("alarms.set", { text: "Sacar el pan", on: "all" });
    await expect.poll(async () => (await seen()).shown).toEqual(["Sacar el pan"]);
    await expect.poll(async () => (await seen()).beats, { timeout: 8_000 }).toBeGreaterThan(1);

    await env.client.call("alarms.dismiss", { id: alarm.id });
    await expect.poll(async () => (await seen()).closed).toBe(1);
    const { beats } = await seen();
    // Longer than the gap between two beats.
    await page.waitForTimeout(2_500);
    expect((await seen()).beats).toBe(beats);
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
