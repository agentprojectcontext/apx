// The switch that keeps the super-agent to its owner, at the bottom of Channels: who would have nobody is listed and
// the account says so; at desktop and phone width.
import { ACCOUNT_NAME, expect, open, rpc, test, until } from "./kit.ts";

type Others = { super_agent: boolean; unattended: Array<{ channel: string; label: string }> };
const TITLE = "Tu super-agente les contesta a otras personas";

test("the owner keeps the super-agent to themself and sees where nobody answers", async ({ page }) => {
  await open(page, "#view=channels");
  const section = page.getByRole("region", { name: TITLE });
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByText("Contesta en", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/others-on.png" });

  await section.getByRole("switch", { name: TITLE }).click();
  await expect(section.getByText("Nadie contesta en", { exact: true })).toBeVisible();
  const now = await rpc<Others>("channels.others");
  expect(now.super_agent).toBe(false);
  expect(now.unattended.some((u) => u.channel === "telegram")).toBe(true);
  await page.screenshot({ path: "test-results/others-off.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/others-phone.png" });
  await page.setViewportSize({ width: 1440, height: 900 });

  await section.getByRole("button", { name: `Elegir quién contesta en ${ACCOUNT_NAME.telegram}` }).click();
  await expect(page.getByRole("dialog").getByText(/Nadie les responde: .* te contesta solo a vos/)).toBeVisible();
  await page.screenshot({ path: "test-results/others-account.png" });

  await rpc("channels.others.set", { super_agent: true });
  await until(async () => (await rpc<Others>("channels.others")).super_agent);
});
