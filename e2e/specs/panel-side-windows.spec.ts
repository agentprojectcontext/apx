import type { Page } from "@playwright/test";
import type { Task } from "../../packages/protocol/src/index.ts";
import { expect, open, rpc, test } from "./kit.ts";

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
  await page.getByRole("list", { name: "Tareas" }).getByText(task.title).click();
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

test("a task's work is a pane between its page and the task, resizable, that closes on its own or with the task", async ({
  page,
}) => {
  const task = await worked("Northwind winter catalog");
  await page.setViewportSize({ width: 1600, height: 900 });
  await open(page, `#view=tasks&task=${task.id}`);
  const drawer = page.getByRole("complementary", { name: task.title });
  const see = drawer.locator(".drawer__bar").getByRole("button", { name: "Ver el trabajo", exact: true });
  const work = page.getByRole("complementary", { name: "El trabajo", exact: true });
  await see.click();
  await expect(see).toHaveAttribute("aria-pressed", "true");
  // It says which task it is of and how that stands.
  await expect(work).toContainText(task.title);
  await expect(work.locator(".taskstate")).toHaveText("Detenida");
  await expect(drawer).toBeVisible();
  await apart(page, ".page--tasks", ".sidepane");
  await apart(page, ".sidepane", ".drawer");

  const before = (await box(page, ".sidepane")).width;
  const grip = await work.getByRole("separator").boundingBox();
  if (!grip) throw new Error("The work has no edge to drag");
  await page.mouse.move(grip.x + grip.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 60, 400, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await box(page, ".sidepane")).width).toBeGreaterThan(before + 30);
  await apart(page, ".page--tasks", ".sidepane");

  // Escape closes the work first, then the task.
  await page.keyboard.press("Escape");
  await expect(work).toBeHidden();
  await expect(drawer).toBeVisible();
  await see.click();
  await expect(work).toBeVisible();
  await drawer.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(work).toBeHidden();
});

test("beside a chat the task and its work both fit, and on a phone the work takes the task's place", async ({
  page,
}) => {
  const task = await worked("Northwind spring catalog");
  const { primary_session: session } = await rpc<{ primary_session?: { id: string } }>("tasks.get", { task: task.id });
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#thread=${session?.id}`);
  await page.locator(".chat__header .chat__taskbtn").click();
  const drawer = page.getByRole("complementary", { name: task.title });
  const see = drawer.locator(".drawer__bar").getByRole("button", { name: "Ver el trabajo", exact: true });
  await expect(drawer).toBeVisible();
  await apart(page, ".chat", ".drawer");
  await expect(page.locator(".listcol")).toBeVisible();
  await see.click();
  await apart(page, ".chat", ".sidepane");
  await apart(page, ".sidepane", ".drawer");
  expect((await box(page, ".chat")).width).toBeGreaterThanOrEqual(360);

  await page.setViewportSize({ width: 390, height: 844 });
  const work = page.getByRole("complementary", { name: "El trabajo", exact: true });
  await expect.poll(async () => (await box(page, ".sidepane")).width).toBe(390);
  await expect(work.locator(".taskstate")).toHaveText("Detenida");
  await work.getByRole("button", { name: "Volver a la tarea", exact: true }).click();
  await expect(work).toBeHidden();
  await expect(drawer).toBeVisible();
});

test("a task that says what it is about has its icon, though its agent gave it none", async ({ page }) => {
  const icons = async (title: string) => {
    await rpc("tasks.create", { title, assignee: "superagent", start_at: later });
    const row = page.getByRole("list", { name: "Tareas" }).getByRole("listitem").filter({ hasText: title });
    return row.getByRole("button", { name: new RegExp(`^${title}`) }).locator("svg");
  };
  await open(page, "#view=tasks");
  await expect(await icons("Book the flight to Lisbon")).toHaveClass(/lucide-map-pin/);
  await expect(await icons("Answer the week's emails")).toHaveClass(/lucide-mail/);
  await expect(await icons("The usual thing")).toHaveClass(/lucide-list-checks|lucide-list-todo/);
});

test("an idea is dropped from its foot, in sight", async ({ page }) => {
  const idea = await rpc<Task>("tasks.create", { title: "Film the workshop" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#view=tasks&task=${idea.id}`);
  const drawer = page.getByRole("complementary", { name: idea.title });
  await expect(drawer.locator(".drawer__bar").getByRole("combobox").first()).toBeInViewport();
  await drawer.locator(".drawer__foot").getByRole("button", { name: "Descartar", exact: true }).click();
  await expect
    .poll(async () => (await rpc<{ task: { state: string } }>("tasks.get", { task: idea.id })).task.state)
    .toBe("dropped");
});
