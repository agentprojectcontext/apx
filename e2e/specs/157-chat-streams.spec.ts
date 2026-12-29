// An answer shows as the model writes it: the chat holds part of it before the whole has come.
import { randomUUID } from "node:crypto";
import { expect, open, test, world } from "./kit.ts";

test("an agent's answer grows in the chat while it is written", async ({ page }) => {
  await open(page);
  const prompt = `Write slowly about the plan ${randomUUID()}`;
  await world.streamGate(prompt, "hold");
  try {
    const box = page.getByRole("textbox", { name: /^Escribile a/ });
    await box.fill(prompt);
    await box.press("Enter");
    const answer = page.locator(".transcript").getByText(`Got it: ${prompt}`);
    await expect(answer).toBeVisible();
    expect(await answer.textContent()).not.toContain("Done.");
    const turn = page.locator(".turn").filter({ hasText: prompt });
    await answer.click({ button: "right" });
    const menu = page.getByRole("dialog", { name: "Reaccionar a la respuesta" });
    await menu.getByRole("button", { name: "👏" }).click();
    const vote = turn.getByRole("button", { name: "Tu reacción: 👏" });
    await expect(vote).toBeVisible();
    await world.streamGate(prompt, "next");
    await expect(answer).toContainText("Done.");
    await expect(vote).toBeVisible();
    await vote.click();
    await menu.getByRole("button", { name: "Quitar reacción: 👏" }).click();
    await expect(vote).toHaveCount(0);
  } finally {
    await world.streamGate(prompt, "clear");
  }
});
