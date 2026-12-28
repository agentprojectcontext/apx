import type { Page } from "@playwright/test";
import type { Task } from "../../packages/protocol/src/index.ts";
import { changeTask, expect, open, rpc, taskView, test } from "./kit.ts";

const later = new Date(Date.now() + 9 * 86_400_000).toISOString();

test.beforeAll(async () => {
  await rpc("setup.finish", {});
});

/** A task its agent worked on already: it has something to look at, and it is stopped so it stays still. */
async function worked(title: string): Promise<Task> {
  const task = await rpc<Task>("tasks.create", { title, description: "Check the photos", assignee: "superagent" });
  await expect
    .poll(async () => (await rpc<{ entries: unknown[] }>("tasks.work", { task: task.id })).entries.length)
    .toBeGreaterThan(0);
  await rpc("tasks.pause", { task: task.id, paused: true });
  return task;
}

const box = async (page: Page, selector: string) => {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`${selector} is not on screen`);
  return { left: b.x, right: b.x + b.width, width: b.width };
};

/** Nothing of `under` is under `over`, once the page has finished moving aside. */
const apart = (page: Page, under: string, over: string) =>
  expect
    .poll(async () => Math.round((await box(page, under)).right - (await box(page, over)).left))
    .toBeLessThanOrEqual(0);

test("a task pushes its page aside and gives the room back; a narrow window is covered instead", async ({ page }) => {
  const task = await rpc<Task>("tasks.create", {
    title: "Northwind summer catalog",
    assignee: "superagent",
    start_at: later,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "#view=tasks");
  const whole = await box(page, ".page--tasks");
  await page.locator(".tasks__main").getByText(task.title).click();
  const drawer = page.getByRole("complementary", { name: task.title });
  await expect(drawer).toBeVisible();
  // The whole page moves, its title row too, not only the list under it.
  await apart(page, ".page--tasks", ".drawer");
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(drawer).toBeVisible();
  await expect.poll(async () => (await box(page, ".page--tasks")).right).toBeGreaterThan(780);
  await page.setViewportSize({ width: 1440, height: 900 });
  await apart(page, ".page--tasks", ".drawer");
  await drawer.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect.poll(async () => (await box(page, ".page--tasks")).right).toBe(whole.right);
});

test("a routine pushes the page it is opened from, the list or its chat", async ({ page }) => {
  const routine = await rpc<{ id: string }>("routines.set", {
    name: "Northwind morning summary",
    agent: "superagent",
    schedule: { kind: "manual" },
    prompt: "Say what is new",
  });
  await rpc("routines.run", { routine: routine.id });
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "#view=routines");
  await page.locator("main").getByText("Northwind morning summary").first().click();
  await expect(page.getByRole("complementary", { name: "Northwind morning summary" })).toBeVisible();
  await apart(page, "main .page, main .secpage", ".drawer");
  // Its row keeps its controls in sight in the narrower list.
  await apart(page, ".rtrow.is-open .rtrow__actions", ".drawer");

  await open(page, `#routine=${routine.id}`);
  await page.getByRole("button", { name: "Ver rutina", exact: true }).click();
  await apart(page, ".chat", ".drawer");
  // The chat is still one to write in.
  expect((await box(page, ".chat")).width).toBeGreaterThanOrEqual(360);
});

test("a task's chat takes the task's own window, beside its page, and never leaves it", async ({ page }) => {
  const task = await worked("Northwind winter catalog");
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#view=tasks&task=${task.id}`);
  const drawer = page.getByRole("complementary", { name: task.title });
  await expect(drawer.locator(".taskstate")).toHaveText("Detenida desde hoy");
  await taskView(drawer, "Chat").click();
  await expect(drawer.locator(".transcript")).toBeVisible();
  await expect(drawer.locator(".taskstate")).toHaveText("Detenida desde hoy");
  await apart(page, ".page--tasks", ".drawer");
  await expect(page).toHaveURL(new RegExp(`task=${task.id}`));
  // What was being written stays from one view to the other: it is the same box.
  await drawer.getByRole("textbox", { name: /^Escribile a / }).fill("Use the big photos");
  await taskView(drawer, "Resumen").click();
  await expect(drawer.getByRole("region", { name: "Progreso" })).toBeVisible();
  await expect(drawer.getByRole("textbox", { name: /^Escribile a / })).toHaveValue("Use the big photos");
  await drawer.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(drawer).toBeHidden();
});

test("a task opened large is the page, with its list beside it; on a phone it is the whole screen", async ({
  page,
}) => {
  const task = await worked("Northwind spring catalog");
  const { primary_session: session } = await rpc<{ primary_session?: { id: string } }>("tasks.get", { task: task.id });
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#view=tasks&task=${task.id}`);
  const opened = page.getByRole("complementary", { name: task.title });
  await opened.getByRole("button", { name: "Ver en grande", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`inbox_task=${task.id}`));
  await expect(page.locator(".listcol")).toBeVisible();
  await taskView(opened, "Chat").click();
  await expect(page).toHaveURL(new RegExp(`thread=${session?.id}`));
  await expect(page.locator(".listcol")).toBeVisible();
  await expect(page.locator(".taskhead")).toHaveCount(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".taskhead .taskstate")).toHaveText("Detenida desde hoy");
  await taskView(page, "Resumen").click();
  await expect(opened.getByRole("region", { name: "Progreso" })).toBeVisible();
  await expect.poll(async () => (await box(page, ".taskhead")).width).toBeGreaterThan(320);
});

test("a task that says what it is about has its icon, though its agent gave it none", async ({ page }) => {
  const icons = async (title: string) => {
    await rpc("tasks.create", { title, assignee: "superagent", start_at: later });
    const row = page.locator(".tasks__main").getByRole("listitem").filter({ hasText: title });
    return row.getByRole("button", { name: new RegExp(`^${title}`) }).locator("svg");
  };
  await open(page, "#view=tasks");
  await expect(await icons("Book the flight to Lisbon")).toHaveClass(/lucide-map-pin/);
  await expect(await icons("Answer the week's emails")).toHaveClass(/lucide-mail/);
  await expect(await icons("The usual thing")).toHaveClass(/lucide-list-checks|lucide-list-todo/);
});

test("an idea is dropped from its state, in sight", async ({ page }) => {
  const idea = await rpc<Task>("tasks.create", { title: "Film the workshop" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#view=tasks&task=${idea.id}`);
  const drawer = page.getByRole("complementary", { name: idea.title });
  await expect(drawer.getByRole("button", { name: "Empezar", exact: true })).toBeInViewport();
  await changeTask(page, drawer, "Descartar");
  await expect
    .poll(async () => (await rpc<{ task: { state: string } }>("tasks.get", { task: idea.id })).task.state)
    .toBe("dropped");
});
