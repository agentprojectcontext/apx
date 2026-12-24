// Several chats at once: Shift over the list offers the marks, the marked ones are pinned, archived or deleted
// together; and an "@name" in a message is a link only when it is one of the owner's agents.
import { agentCard } from "../card.ts";
import { expect, open, rpc, test, until } from "./kit.ts";

const make = async (title: string) =>
  (await rpc<{ id: string }>("threads.create", { kind: "loose", agent_id: "superagent", title })).id;
const thread = async (id: string) =>
  (
    await rpc<{ threads: Array<{ id: string; pinned?: boolean; archived?: boolean }> }>("threads.list", {
      include_archived: true,
    })
  ).threads.find((th) => th.id === id);

test("Shift marks chats to pin, archive or delete them together; without it a click opens", async ({ page }) => {
  await rpc("setup.finish");
  const [one, two, three] = [await make("Precios"), await make("Propuesta"), await make("Horarios")];
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const inbox = page.locator(".inbox");
  const row = (title: string) => inbox.locator(".threadrow", { hasText: title });
  const bar = page.getByRole("toolbar", { name: "Chats elegidos" });

  // Shift shows the marks while it is held over the list, and marks nothing on its own.
  await row("Precios").hover();
  await page.keyboard.down("Shift");
  await expect(row("Precios")).toHaveAttribute("aria-pressed", "false");
  await expect(row("Home")).not.toHaveAttribute("aria-pressed");
  await page.keyboard.up("Shift");
  await expect(row("Precios")).not.toHaveAttribute("aria-pressed");
  await expect(bar).toHaveCount(0);
  await row("Horarios").click();
  await expect(page.locator(".chat__header")).toContainText("Horarios");

  // Marked, they stay marked once it is let go; a click then marks instead of opening.
  await row("Precios").click({ modifiers: ["Shift"] });
  await page.mouse.move(1000, 400);
  await row("Propuesta").click();
  await expect(bar).toContainText("Elegidos: 2");
  await expect(page.locator(".chat__header")).toContainText("Horarios");
  await bar.getByRole("button", { name: "Fijar" }).click();
  await expect(bar).toHaveCount(0);
  await expect.poll(async () => [(await thread(one))?.pinned, (await thread(two))?.pinned]).toEqual([true, true]);

  // Escape marks none; from the row's own menu there is no need for the keyboard.
  await row("Precios").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Seleccionar", exact: true }).click();
  await expect(bar).toContainText("Elegidos: 1");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);

  await row("Precios").click({ modifiers: ["Shift"] });
  await bar.getByRole("button", { name: "Archivar" }).click();
  await expect.poll(async () => (await thread(one))?.archived).toBe(true);
  expect((await thread(two))?.archived).toBeFalsy();

  // Deleting asks first, says how many, and leaves the rest.
  await row("Propuesta").click({ modifiers: ["Shift"] });
  await row("Horarios").click();
  await bar.getByRole("button", { name: "Borrar" }).click();
  const dialog = page.getByRole("dialog", { name: "Borrar 2 chats" });
  await expect(dialog).toContainText("Se borran los 2 chats elegidos y todos sus mensajes.");
  expect(await thread(three)).toBeTruthy();
  await dialog.getByRole("button", { name: "Borrar", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => [await thread(two), await thread(three)]).toEqual([undefined, undefined]);
  expect(await thread(one)).toBeTruthy();
  // The specs after this one start without an archived chat.
  await rpc("threads.delete", { thread: one });
});

test("an @name that is an agent opens it; any other, or an address, is plain text", async ({ page }) => {
  await rpc("setup.finish");
  const id = await make("Menciones");
  await rpc("threads.send", { thread: id, text: "Pasale esto a @scout, a @acme1 y a @scout.app" });
  await until(async () => (await rpc<{ messages: unknown[] }>("threads.get", { thread: id })).messages.length > 1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#thread=${id}`);
  const said = page.locator(".transcript__usertext");
  await expect(said).toHaveText("Pasale esto a @Scout, a @acme1 y a @scout.app");
  await expect(said.locator(".apx-mention")).toHaveCount(1);
  await said.getByRole("button", { name: "@Scout" }).click();
  await expect(agentCard(page).getByRole("heading", { name: "Scout" })).toBeVisible();
});
