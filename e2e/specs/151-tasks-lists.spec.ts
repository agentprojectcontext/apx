// The Tasks screen: what agents keep, what waits for the owner first, read as its progress; and what the owner has
// pending as ideas, errands and commitments, each with its one action (DECISIONS.md#d-326).
import { expect, open, openPending, rpc, test } from "./kit.ts";

const later = "2099-01-05T12:00:00Z";
type Task = { id: string };

test("an agent's task shows where it stands, stops and goes on, and takes the owner's words to Home", async ({
  page,
}, info) => {
  await rpc("setup.finish", {});
  const make = (title: string) =>
    rpc<Task>("tasks.create", { title, description: "Compare the lists", assignee: "superagent", start_at: later });
  const asks = await make("Northwind contract terms");
  const plain = await make("Acme landing copy");
  await rpc("tasks.update", { task: asks.id, awaits_owner: true, why: "Which of the two terms?" });
  await rpc("tasks.create", { title: "Buy batteries", kind: "errand" });
  await open(page, "#view=tasks");
  const list = page.getByRole("list", { name: "Tareas" });
  await expect(list.getByRole("listitem").first()).toContainText("Northwind contract terms");
  await expect(list.getByRole("listitem").first()).toContainText("Te espera");
  await expect(list).not.toContainText("Buy batteries");

  await list.getByText("Acme landing copy").click();
  const drawer = page.getByRole("complementary", { name: "Acme landing copy" });
  await expect(drawer.getByRole("region", { name: "Progreso" })).toContainText("Tarea iniciada");
  await drawer.getByRole("button", { name: "Más", exact: true }).click();
  await page.getByRole("menuitem", { name: "Detener", exact: true }).click();
  await expect(drawer.getByText("La detuviste.", { exact: false })).toBeVisible();
  const paused = async () =>
    (await rpc<{ task: { paused_at?: string } }>("tasks.get", { task: plain.id })).task.paused_at;
  expect(await paused()).toBeTruthy();
  await drawer.getByRole("button", { name: "Seguir", exact: true }).click();
  await expect.poll(paused).toBeUndefined();
  await page.screenshot({ path: info.outputPath("task.png") });

  const sent = page.waitForRequest((r) => r.url().endsWith("/rpc/threads.send"));
  await drawer.getByRole("textbox", { name: /sobre esta tarea$/ }).fill("Use the short version");
  await page.keyboard.press("Enter");
  expect((await sent).postDataJSON()).toMatchObject({ about_task: plain.id, text: "Use the short version" });
  await expect(page).toHaveURL(/thread=home/);
});

test("words about a task sent again after a lost answer reach Home once", async ({ page }) => {
  await rpc("setup.finish", {});
  await rpc("tasks.create", {
    title: "Quote for Northwind",
    assignee: "superagent",
    start_at: later,
  });
  await open(page, "#view=tasks");
  await page.getByRole("list", { name: "Tareas" }).getByText("Quote for Northwind").click();
  const keys: Array<string | undefined> = [];
  let losing = true;
  await page.route("**/rpc/threads.send", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    if (!losing) return route.continue();
    await route.fetch();
    await route.abort("aborted");
  });
  const box = page.getByRole("textbox", { name: /sobre esta tarea$/ });
  await box.fill("Use the old price");
  await box.press("Enter");
  await expect.poll(() => keys.length).toBeGreaterThan(0);
  await expect(page.getByRole("complementary").getByRole("button", { name: "Enviar", exact: true })).toBeEnabled();
  await expect(box).toHaveValue("Use the old price");
  losing = false;
  await box.press("Enter");
  await expect(page).toHaveURL(/thread=home/);
  expect(keys.length).toBeGreaterThan(1);
  expect(new Set(keys).size).toBe(1);
  expect(keys[0]).toBeTruthy();
  const { messages } = await rpc<{ messages: Array<{ author: { kind: string }; parts: unknown[] }> }>("threads.get", {
    thread: "home",
  });
  expect(
    messages.filter((m) => m.author.kind === "user" && JSON.stringify(m.parts).includes("Use the old price")),
  ).toHaveLength(1);
});

test("pending things: an errand is done from its row, an idea becomes a task, a deleted one comes back", async ({
  page,
}, info) => {
  await rpc("setup.finish", {});
  const idea = await rpc<Task>("tasks.create", { title: "Film the workshop" });
  const errand = await rpc<Task>("tasks.create", { title: "Buy tape", kind: "errand" });
  await rpc("tasks.create", { title: "Call the plumber", due_at: later });
  await open(page, "#view=tasks");
  await openPending(page);
  await expect(page.getByRole("region", { name: "Compromisos" })).toContainText("Call the plumber");
  await expect(page.getByRole("region", { name: "Ideas" })).toContainText("Film the workshop");
  await page.screenshot({ path: info.outputPath("pending.png") });

  await page.getByRole("button", { name: "Hecho: Buy tape" }).click();
  await expect
    .poll(async () => (await rpc<{ task: { state: string } }>("tasks.get", { task: errand.id })).task.state)
    .toBe("done");

  const row = page.getByRole("listitem").filter({ hasText: "Film the workshop" });
  await row.getByText("Film the workshop").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Eliminar", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Eliminar", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Deshacer", exact: true }).click();
  await expect(row).toBeVisible();

  await row.getByRole("button", { name: "Convertir en tarea" }).click();
  const dialog = page.getByRole("dialog", { name: "¿Convertir esta idea en tarea?" });
  await dialog.getByRole("textbox").first().fill("A one-minute film of the workshop");
  await dialog.getByRole("combobox", { name: /Quién|Responsable|Agente/ }).click();
  await page.getByRole("option").first().click();
  await dialog.getByRole("button", { name: "Convertir en tarea", exact: true }).click();
  await expect(dialog).toBeHidden();
  const list = async () => (await rpc<{ task: { list?: string } }>("tasks.get", { task: idea.id })).task.list;
  await expect.poll(list).toBe("tasks");
});

test("the work of a task is a log to look at, on a wide screen and a narrow one", async ({ page }, info) => {
  await rpc("setup.finish", {});
  const task = await rpc<Task>("tasks.create", {
    title: "Renew the Northwind catalog",
    description: "Check the photos and write the texts",
    assignee: "superagent",
  });
  const work = async () =>
    (await rpc<{ entries: Array<{ kind: string }> }>("tasks.work", { task: task.id })).entries.map((e) => e.kind);
  await expect.poll(work).toContain("said");
  await rpc("tasks.update", { task: task.id, plan: "- [x] Photos\n- [ ] Texts" });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await open(page, `#view=tasks&task=${task.id}`);
    const drawer = page.getByRole("complementary", { name: "Renew the Northwind catalog" });
    await drawer.getByRole("button", { name: "Más", exact: true }).click();
    await page.getByRole("menuitem", { name: "Ver el trabajo", exact: true }).click();
    const log = page.getByRole("complementary", { name: "El trabajo", exact: true });
    await expect(log.getByRole("heading", { name: "Hoy", exact: true })).toBeVisible();
    await expect(log.getByRole("listitem").first()).toBeVisible();
    await expect(log.getByRole("textbox")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`log-${width}.png`) });
    await log.getByRole("button", { name: "Volver a la tarea", exact: true }).click();
    await expect(drawer).toBeVisible();
    await open(page);
  }
});

test("a deleted task comes back from Deleted, stopped, once its Undo is gone", async ({ page }, info) => {
  await rpc("setup.finish", {});
  const task = await rpc<Task>("tasks.create", {
    title: "Northwind price list",
    description: "Compare the lists",
    assignee: "superagent",
    start_at: later,
  });
  await rpc("tasks.delete", { task: task.id });
  await open(page, "#view=tasks");
  await page.getByRole("button", { name: "Eliminadas", exact: true }).click();
  const list = page.getByRole("list", { name: "Tareas eliminadas" });
  await expect(list).toContainText("Northwind price list");
  await page.screenshot({ path: info.outputPath("deleted.png") });
  await page.getByRole("button", { name: "Recuperar “Northwind price list”" }).click();
  await expect(list.getByText("Northwind price list")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("list", { name: "Tareas", exact: true })).toContainText("Northwind price list");
  const { task: back } = await rpc<{ task: { paused_at?: string } }>("tasks.get", { task: task.id });
  expect(back.paused_at).toBeTruthy();
});
