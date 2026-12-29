import { expect, open, test } from "./kit.ts";

test("the smile opens one row of reactions; change and remove a vote without sending a message", async ({ page }) => {
  await open(page);
  const box = page.getByRole("textbox", { name: /^Escribile a/ });
  await box.fill("Reaction choices");
  await box.press("Enter");
  const answer = page.locator(".turn").filter({ hasText: "Got it: Reaction choices" });
  const smile = answer.getByRole("button", { name: "Reaccionar a la respuesta" });
  await expect(smile.locator("svg")).toBeAttached();
  await smile.click();
  const choices = page.getByRole("dialog", { name: "Reaccionar a la respuesta" });
  const buttons = choices.getByRole("button");
  await expect(buttons).toHaveCount(6);
  const rows = await buttons.evaluateAll((items) => new Set(items.map((i) => i.getBoundingClientRect().top)).size);
  expect(rows).toBe(1);
  await choices.getByRole("button", { name: "👍" }).click();
  await expect(answer.getByRole("img", { name: "Tu reacción: 👍" })).toBeVisible();
  await smile.click();
  await choices.getByRole("button", { name: "🔥" }).click();
  await expect(answer.getByRole("img", { name: "Tu reacción: 🔥" })).toBeVisible();
  await smile.click();
  await choices.getByRole("button", { name: "Quitar reacción: 🔥" }).click();
  await expect(answer.locator(".apx-msg__reactions")).toHaveCount(0);
});
