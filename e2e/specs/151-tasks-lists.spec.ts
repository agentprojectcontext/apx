// The Tasks screen: what agents keep, what waits for the owner first, read as its progress; the owner's errands, ideas
// and commitments, each with its one action; and the one filter and search of the four (DECISIONS.md#d-326).
import { expect, open, openTaskList, rpc, test } from "./kit.ts";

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

  const made = page.waitForRequest((r) => r.url().endsWith("/rpc/threads.create"));
  await drawer.getByRole("textbox", { name: /sobre esta tarea$/ }).fill("Use the short version");
  await page.keyboard.press("Enter");
  expect((await made).postDataJSON()).toMatchObject({ about_task: plain.id });
  // It is said and answered in the task: nobody is taken out of it.
  await expect(drawer.locator(".tasktalk").getByText("Use the short version")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`task=${plain.id}`));
});

test("words about a task sent again after a lost answer are said once", async ({ page }) => {
  await rpc("setup.finish", {});
  const quote = await rpc<Task>("tasks.create", {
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
  await expect(box).toHaveValue("");
  expect(keys.length).toBeGreaterThan(1);
  expect(new Set(keys).size).toBe(1);
  expect(keys[0]).toBeTruthy();
  const { threads } = await rpc<{ threads: Array<{ id: string; about_task?: string }> }>("threads.list");
  const chats = threads.filter((chat) => chat.about_task === quote.id);
  expect(chats).toHaveLength(1);
  const { messages } = await rpc<{ messages: Array<{ author: { kind: string }; parts: unknown[] }> }>("threads.get", {
    thread: chats[0]?.id,
  });
  expect(
    messages.filter((m) => m.author.kind === "user" && JSON.stringify(m.parts).includes("Use the old price")),
  ).toHaveLength(1);
});

test("the owner's own lists: an errand is done from its row, an idea becomes a task, a deleted one comes back", async ({
  page,
}, info) => {
  await rpc("setup.finish", {});
  const idea = await rpc<Task>("tasks.create", { title: "Film the workshop" });
  const errand = await rpc<Task>("tasks.create", { title: "Buy tape", kind: "errand" });
  await rpc("tasks.create", { title: "Call the plumber", due_at: later });
  await open(page, "#view=tasks");
  await openTaskList(page, "commitments");
  await expect(page.getByRole("list", { name: "Compromisos" })).toContainText("Call the plumber");
  await openTaskList(page, "errands");
  await expect(page.getByText("Call the plumber")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("errands.png") });

  await page.getByRole("button", { name: "Hecho: Buy tape" }).click();
  await expect
    .poll(async () => (await rpc<{ task: { state: string } }>("tasks.get", { task: errand.id })).task.state)
    .toBe("done");

  await openTaskList(page, "ideas");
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

test("one filter and one search for the four lists, on a wide screen and a narrow one", async ({ page }, info) => {
  await rpc("setup.finish", {});
  // A project of its own: the lists of the whole office hold what other specs left.
  const { project } = await rpc<{ project: { id: string } }>("projects.create", { name: "Acme lists" });
  const make = (title: string, more: object = {}) => rpc<Task>("tasks.create", { title, project: project.id, ...more });
  const works = { assignee: "superagent", start_at: later };
  const asks = await make("Renovar el catálogo de Acme", works);
  await rpc("tasks.update", { task: asks.id, awaits_owner: true, why: "Which of the two covers?" });
  await make("Comparar precios de Northwind", works);
  await make("Mandar el catálogo a Northwind", { due_at: later });
  await make("Catálogo en video");
  const old = await make("Catálogo del año pasado");
  await rpc("tasks.close", { task: old.id, state: "done" });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await open(page, `#project=${project.id}&tab=tasks`);
    const bar = page.locator(".tasks__bar");
    const main = page.locator(".tasks__main");
    await expect(bar.getByRole("tab")).toHaveText([
      /^Tareas\s*2$/,
      /^Recados\s*0$/,
      /^Ideas\s*1$/,
      /^Compromisos\s*1$/,
    ]);

    // To-dos: the task that waits, and every open idea and commitment.
    await bar.getByRole("button", { name: "Filtrar", exact: true }).click();
    const filter = page.getByRole("dialog", { name: "Filtrar", exact: true });
    await expect(filter.getByRole("button", { name: /^Pendientes/ })).toContainText("3");
    await page.screenshot({ path: info.outputPath(`filter-${width}.png`) });
    await filter.getByRole("button", { name: /^Pendientes/ }).click();
    await page.keyboard.press("Escape");
    await expect(main.getByRole("listitem")).toHaveCount(1);
    await expect(main).not.toContainText("Comparar precios");

    // The search looks in the four with that filter on, and the filter stays at hand.
    await bar.getByRole("button", { name: /^Buscar tareas/ }).click();
    await bar.getByRole("searchbox").fill("catalogo");
    await expect(main.getByRole("listitem")).toHaveCount(3);
    for (const list of ["Tareas", "Ideas", "Compromisos"])
      await expect(main.getByRole("list", { name: list, exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`search-${width}.png`) });
    await main.getByRole("button", { name: "Pendientes", exact: true }).click();
    await main.getByRole("button", { name: /^Terminadas/ }).click();
    await expect(main).toContainText("Catálogo del año pasado");
    // What matches only among the finished ones shows at once, not "nothing matches".
    await bar.getByRole("searchbox").fill("pasado");
    await expect(main.getByRole("listitem")).toHaveCount(1);
    await expect(main).toContainText("Catálogo del año pasado");
    await bar.getByRole("searchbox").fill("nothing like it");
    await expect(main.getByText("Nada coincide con lo que buscás")).toBeVisible();
    await bar.getByRole("searchbox").press("Escape");
    await expect(bar.getByRole("tab")).toHaveCount(4);
    await expect(bar.getByRole("button", { name: /^Buscar tareas/ })).toBeFocused();
    await open(page);
  }
});

test("a new entry starts as what the open list holds", async ({ page }) => {
  await rpc("setup.finish", {});
  await open(page, "#view=tasks");
  await openTaskList(page, "errands");
  await page.locator(".tasks__bar").getByRole("button", { name: "Agregar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").first().fill("Buy tape");
  await dialog.getByRole("button", { name: /^Crear/ }).click();
  await expect(page.getByRole("list", { name: "Recados" }).getByText("Buy tape").first()).toBeVisible();

  // A task nobody was picked for is an idea: the owner is taken to where it is.
  await openTaskList(page, "tasks");
  await page.locator(".tasks__bar").getByRole("button", { name: "Agregar", exact: true }).click();
  await dialog.getByRole("textbox").first().fill("Repaint the workshop");
  await dialog.getByRole("button", { name: /^Crear/ }).click();
  await expect(page.getByRole("list", { name: "Ideas" }).getByText("Repaint the workshop")).toBeVisible();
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
