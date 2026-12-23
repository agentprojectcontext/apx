// The chats agents keep for one task are not among the project's chats: a link opens one, its header leads to the
// task's other sessions, and the task opens from inside its chat.
import { expect, open, rpc, test } from "./kit.ts";

type Session = { id: string; agent_ids: string[] };

test("a task's chats stay out of the project's Chats, and each leads to the others and to the task", async ({
  page,
}) => {
  await rpc("setup.finish", {});
  const { project } = await rpc<{ project: { id: string } }>("projects.create", { name: "Initech panel" });
  const ids: Record<string, string> = {};
  for (const [slug, name] of [
    ["builder", "Bea"],
    ["checker", "Quinn"],
  ] as const)
    ids[name] = (await rpc<{ id: string }>("agents.create", { project_id: project.id, slug, name })).id;
  const id = (name: string) => ids[name] ?? "";
  const task = await rpc<{ id: string }>("tasks.create", {
    title: "Build the stats panel",
    description: "Build the statistics dashboard panel with all metrics.",
    project: project.id,
    assignee: id("Bea"),
  });
  await rpc("tasks.update", { task: task.id, assignee: id("Quinn") });
  await expect
    .poll(async () => (await rpc<{ sessions: Session[] }>("tasks.get", { task: task.id })).sessions.length)
    .toBe(2);
  const { sessions } = await rpc<{ sessions: Session[] }>("tasks.get", { task: task.id });
  const chatOf = (name: string) => sessions.find((s) => s.agent_ids[0] === id(name))?.id ?? "";

  await open(page, `#project=${project.id}&tab=chats`);
  await expect(page.locator(".inbox .apx-empty__title")).toHaveText("No hay chats todavía");

  await open(page, `#project=${project.id}&tab=chats&thread=${chatOf("Bea")}`);
  const header = page.locator(".chat__header");
  await expect(header).toContainText("Build the stats panel");
  await expect(page.locator(".inbox__list .threadrow")).toHaveCount(0);
  // Whose session this is; the others are one pick away.
  await header.getByRole("button", { name: "Sesión de Bea", exact: true }).click();
  await page
    .getByRole("menuitem")
    .filter({ has: page.locator(".tasksess__name", { hasText: "Quinn" }) })
    .click();
  await expect(page).toHaveURL(new RegExp(`thread=${chatOf("Quinn")}`));
  await expect(header.getByRole("button", { name: "Sesión de Quinn", exact: true })).toBeVisible();
  // The task opens from inside its chat.
  await page.locator(".chat__taskbtn").click();
  await expect(page.getByRole("complementary", { name: "Build the stats panel" })).toBeVisible();
});
