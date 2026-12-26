// An agent's card (the side drawer it opens in, from anywhere): its rows and the pages inside.
import { expect, type Page } from "@playwright/test";

export const agentCard = (page: Page) => page.locator(".acard");

/** Opens one of the card's settings by its row, under it or on its own page, from the card or from another page. */
export async function cardPage(page: Page, row: string) {
  const card = agentCard(page);
  await expect(card).toBeVisible();
  const back = card.locator(".drawer__head").getByRole("button", { name: /^Volver a / });
  if (await back.isVisible()) await back.click();
  await expect(card.locator(".acard__head")).toBeVisible();
  // Some settings are in the card itself: nothing to open.
  if (await card.locator(".acard__field > span:first-child").getByText(row, { exact: true }).isVisible()) return;
  const target = card
    .locator(".apx-pickrow")
    .filter({ has: page.locator(".apx-pickrow__title").getByText(row, { exact: true }) });
  if (!(await target.isVisible())) await card.locator(".acard__more > summary").click();
  const folded = await target.getAttribute("aria-expanded");
  if (folded === "true") return;
  await target.click();
  if (folded) await expect(target).toHaveAttribute("aria-expanded", "true");
  else await expect(card.getByRole("heading", { name: row, exact: true })).toBeVisible();
}

/** Saves what was changed and closes it. */
export async function saveCard(page: Page) {
  const card = agentCard(page);
  await card.locator(".drawer__foot").getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(card.getByText("Cambios sin guardar")).toHaveCount(0);
  await closeCard(page);
}

export async function closeCard(page: Page) {
  await agentCard(page).getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(agentCard(page)).toHaveCount(0);
}
