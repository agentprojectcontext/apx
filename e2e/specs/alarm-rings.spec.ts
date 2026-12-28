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

    await env.client.call("alarms.set", { text: "Solo en el celu", on: "phone", insist: true });
    const alarm = await env.client.call("alarms.set", { text: "Sacar el pan", on: "all", insist: true });
    await expect.poll(async () => (await seen()).shown).toEqual(["Sacar el pan"]);
    await expect.poll(async () => (await seen()).beats, { timeout: 8_000 }).toBeGreaterThan(1);

    // Its card is up in the app too, with its own chat or any other open, until it is answered.
    const card = page.getByRole("alert").filter({ hasText: "Sacar el pan" });
    await expect(card).toBeVisible();
    await expect(page.getByText("Solo en el celu")).toHaveCount(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/alarm.png` });
    await env.client.call("alarms.dismiss", { id: alarm.id });
    await expect(card).toHaveCount(0);
    await expect.poll(async () => (await seen()).closed).toBe(1);
    const { beats } = await seen();
    // Longer than the gap between two beats.
    await page.waitForTimeout(2_500);
    expect((await seen()).beats).toBe(beats);

    await env.client.call("alarms.set", { text: "Llamar al banco", on: "computer", insist: true });
    await page.getByRole("button", { name: "En 10 minutos" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Llamar al banco" })).toHaveCount(0);
    const [again] = (await env.client.call("alarms.list", {})).alarms;
    expect(again?.text).toBe("Llamar al banco");
    expect(again?.on).toBe("computer");

    // A notice sounds once, with nothing to stop; its words stay in the bell.
    const before = (await seen()).beats;
    await env.client.call("alarms.set", { text: "Terminé el informe", on: "computer" });
    const notice = page.getByRole("alert").filter({ hasText: "Terminé el informe" });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("button", { name: "Parar" })).toHaveCount(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/notice.png` });
    await page.waitForTimeout(2_500);
    expect((await seen()).beats).toBe(before + 1);
    await expect(notice).toHaveCount(0, { timeout: 15_000 });
    await page
      .getByRole("button", { name: /avisos|notific/i })
      .first()
      .click();
    await expect(page.getByText("Terminé el informe")).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});

test("the small chat window shows an alarm and stops it", async ({ page }) => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")), webDist });
  try {
    await env.client.call("setup.finish", {});
    await page.goto(`${env.core.url}/?quick`);
    await expect(page.getByRole("region", { name: /chat/i }).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await env.client.call("alarms.set", { text: "Sacar el pan", on: "computer", insist: true });
    const card = page.getByRole("alert").filter({ hasText: "Sacar el pan" });
    await card.getByRole("button", { name: "Parar" }).click();
    await expect(card).toHaveCount(0);
    const { notifications } = await env.client.call("notifications.list", {});
    expect(notifications.find((n) => n.title === "Sacar el pan")?.read_at).toBeTruthy();
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
