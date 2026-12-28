// A group chat (DECISIONS.md#d-218): the owner makes one from the new-chat picker with two agents, an @mention asks one
// by name, and otherwise the router picks who answers by what each one does; each member works in its own chat.
import type { Message, Thread } from "../../packages/protocol/src/index.ts";
import { expect, open, rpc, test } from "./kit.ts";

type Agent = { id: string; name: string };

test("a project keeps a group with the super-agent after leaving and reloading the panel", async ({ page }) => {
  await rpc("setup.finish", {});
  const { project } = await rpc<{ project: { id: string } }>("projects.create", { name: "Acme planning" });
  const agent = await rpc<Agent>("agents.create", { project_id: project.id, slug: "iris", name: "Iris" });
  const { agents } = await rpc<{ agents: (Agent & { kind?: string })[] }>("agents.list", {});
  const secretary = agents.find((a) => a.id === "superagent");
  expect(secretary).toBeDefined();
  await open(page, `#project=${project.id}&tab=chats`);
  await page
    .getByRole("region", { name: "Chats de Acme planning", exact: true })
    .getByRole("combobox", { name: "Nuevo chat" })
    .click();
  await page.getByRole("button", { name: "Nuevo grupo" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuevo grupo" });
  await dialog.getByText("Iris", { exact: true }).click();
  await dialog.getByText(secretary?.name ?? "", { exact: true }).click();
  await dialog.getByLabel("Nombre").fill("Planning team");
  await dialog.getByRole("button", { name: "Crear grupo" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".chat__header .chat__name")).toHaveText("Planning team");
  const { threads } = await rpc<{ threads: Thread[] }>("threads.list", { project_id: project.id });
  const group = threads.find((t) => t.title === "Planning team");
  expect(group?.project_id).toBe(project.id);
  expect(group?.agent_ids).toEqual([agent.id, "superagent"]);
  await page.goto("/#inbox");
  await page.goto(`/#project=${project.id}&tab=chats`);
  await page.reload();
  await page
    .getByRole("region", { name: "Chats de Acme planning", exact: true })
    .getByText("Planning team", { exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`thread=${group?.id}`));
  await expect(page.locator(".chat__header .chat__name")).toHaveText("Planning team");
  await test.info().attach("Project group after reload", { body: await page.screenshot(), contentType: "image/png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".chat__header .chat__name")).toHaveText("Planning team");
  await test.info().attach("Project group on phone", { body: await page.screenshot(), contentType: "image/png" });
});

// Names APX never gives a super-agent nobody named (AGENT_NAMES): the list shows both.
test("an owner makes a group of two agents and the right one answers", async ({ page }) => {
  await rpc("setup.finish", {});
  const { project } = await rpc<{ project: { id: string } }>("projects.create", { name: "Northwind launch" });
  const quentin = await rpc<Agent>("agents.create", {
    project_id: project.id,
    slug: "quentin",
    name: "Quentin",
    role: "Hosting",
  });
  const odile = await rpc<Agent>("agents.create", {
    project_id: project.id,
    slug: "odile",
    name: "Odile",
    role: "Pricing",
  });

  await open(page, `#project=${project.id}&tab=chats`);
  await page.getByRole("combobox", { name: "Nuevo chat" }).first().click();
  await page.getByRole("button", { name: "Nuevo grupo" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuevo grupo" });
  const create = dialog.getByRole("button", { name: "Crear grupo" });
  await dialog.getByText("Quentin", { exact: true }).click();
  await expect(create).toBeDisabled();
  await dialog.getByText("Odile", { exact: true }).click();
  await expect(dialog.getByText("2 de 5")).toBeVisible();
  await dialog.getByLabel("Nombre").fill("Launch team");
  await create.click();

  await expect(dialog).toBeHidden();
  const header = page.locator(".chat__header");
  await expect(header.locator(".chat__name")).toHaveText("Launch team");
  await expect(header.locator(".chat__members")).toHaveText("Quentin,Odile");
  await expect(page.getByText("Grupo con Quentin, Odile")).toBeVisible();
  const group = (await rpc<{ threads: Thread[] }>("threads.list", { project_id: project.id })).threads.find(
    (t) => t.kind === "group",
  );
  expect(group?.agent_ids).toEqual([quentin.id, odile.id]);
  await expect(page).toHaveURL(new RegExp(`thread=${group?.id}`));

  const said = async (n: number) => {
    await expect
      .poll(async () => (await rpc<{ messages: Message[] }>("threads.get", { thread: group?.id })).messages.length)
      .toBe(n);
    const { messages } = await rpc<{ messages: Message[] }>("threads.get", { thread: group?.id });
    const last = messages.at(-1)?.author;
    return last?.kind === "agent" ? last.id : last?.kind;
  };
  const box = page.getByRole("textbox", { name: "Escribile a Launch team…" });
  // Named, the one named answers, though the router would pick Quentin first.
  await box.fill("@Odile what should we charge?");
  await box.press("Enter");
  await expect(page.locator(".transcript").getByText("Got it: @Odile what should we charge?")).toBeVisible();
  expect(await said(2)).toBe(odile.id);

  // Not named: the router picks by what each one does.
  await box.fill("Which pricing tiers?");
  await box.press("Enter");
  await expect(page.locator(".transcript").getByText("Got it: Which pricing tiers?")).toBeVisible();
  expect(await said(4)).toBe(odile.id);
  await box.fill("And the hosting region?");
  await box.press("Enter");
  await expect(page.locator(".transcript").getByText("Got it: And the hosting region?")).toBeVisible();
  expect(await said(6)).toBe(quentin.id);

  // Each member worked in a chat of its own under the group, opened from its name in the header.
  await header.getByRole("button", { name: "Odile", exact: true }).click();
  await expect(page.locator(".chat__readonly")).toBeVisible();
  await expect(page.locator(".transcript").getByText("Got it: Which pricing tiers?")).toBeVisible();
});
