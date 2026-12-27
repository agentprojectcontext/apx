// The Tasks screen: what agents keep, what waits for the owner first, read as its progress; the owner's errands, ideas
// and commitments, each with its one action; and the one filter and search of the four (DECISIONS.md#d-326).
import { expect, open, openTaskList, rpc, taskView, test } from "./kit.ts";

const later = "2099-01-05T12:00:00Z";
type Task = { id: string };

test("an agent's task shows how it stands, stops, resumes and is written to without leaving it", async ({
  page,
}, info) => {
  await rpc("setup.finish", {});
  const make = (title: string, more: object = {}) =>
    rpc<Task>("tasks.create", { title, description: "Compare the lists", assignee: "superagent", ...more });
  const asks = await make("Northwind contract terms", { start_at: later });
  const plain = await make("Acme landing copy");
  await rpc("tasks.update", { task: asks.id, awaits_owner: true, why: "Which of the two terms?" });
  await rpc("tasks.create", { title: "Buy batteries", kind: "errand" });
  await open(page, "#view=tasks");
  // Under whose turn it is, in words said the same everywhere.
  const turn = page.getByRole("region", { name: "Te toca a vos", exact: true });
  await expect(turn.getByRole("listitem").filter({ hasText: "Northwind contract terms" })).toContainText("Te necesita");
  await expect(page.locator(".tasks__main")).not.toContainText("Buy batteries");
  await expect(
    page
      .getByRole("region", { name: "En marcha", exact: true })
      .getByRole("listitem")
      .filter({ hasText: "Acme landing" }),
  ).toContainText("En curso");

  await page.locator(".tasks__main").getByText("Acme landing copy").click();
  const drawer = page.getByRole("complementary", { name: "Acme landing copy" });
  await expect(drawer.getByRole("region", { name: "Progreso" })).toContainText("Tarea iniciada");
  await drawer.getByRole("button", { name: "Detener", exact: true }).click();
  await expect(drawer.getByText("La detuviste", { exact: true })).toBeVisible();
  await expect(drawer.locator(".taskstate")).toHaveText("Detenida desde hoy");
  const paused = async () =>
    (await rpc<{ task: { paused_at?: string } }>("tasks.get", { task: plain.id })).task.paused_at;
  expect(await paused()).toBeTruthy();
  await drawer.getByRole("button", { name: "Reanudar", exact: true }).click();
  await expect.poll(paused).toBeUndefined();
  await expect(drawer.locator(".taskstate")).toHaveText("En curso");
  await page.screenshot({ path: info.outputPath("task.png") });

  // Stopped, words to it are the "go on"; they are said and answered in the task.
  await drawer.getByRole("button", { name: "Detener", exact: true }).click();
  await expect.poll(paused).toBeTruthy();
  const { primary_session } = await rpc<{ primary_session?: { id: string } }>("tasks.get", { task: plain.id });
  const sent = page.waitForRequest((r) => r.url().endsWith("/rpc/threads.send"));
  await drawer.getByRole("textbox", { name: "Escribile a Roby y la reanuda" }).fill("Use the short version");
  await page.keyboard.press("Enter");
  expect((await sent).postDataJSON()).toMatchObject({ thread: primary_session?.id });
  await expect(drawer.locator(".transcript").getByText("Use the short version", { exact: true })).toBeVisible();
  await expect.poll(paused).toBeUndefined();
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
  await page.locator(".tasks__main").getByText("Quote for Northwind").click();
  const keys: Array<string | undefined> = [];
  let losing = true;
  await page.route("**/rpc/threads.send", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    if (!losing) return route.continue();
    await route.fetch();
    await route.abort("aborted");
  });
  const box = page.getByRole("textbox", { name: /^Escribile a Roby/ });
  await expect(box).toHaveAccessibleName("Escribile a Roby y la empieza");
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
  // They go to who works it, in the task's own chat, made with those words.
  const { sessions: chats } = await rpc<{ sessions: Array<{ id: string }> }>("tasks.get", { task: quote.id });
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

  await row.getByRole("button", { name: "Empezar: Film the workshop" }).click();
  const dialog = page.getByRole("dialog", { name: "¿Quién empieza esta idea?" });
  await dialog.getByRole("combobox", { name: /Quién|Responsable|Agente/ }).click();
  await page.getByRole("option").first().click();
  await dialog.getByRole("button", { name: "Empezar", exact: true }).click();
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
      /^Compromisos\s*1$/,
      /^Ideas\s*1$/,
      /^Recados\s*0$/,
    ]);

    // Your turn: the task that waits, and every open idea and commitment.
    await bar.getByRole("button", { name: "Filtrar", exact: true }).click();
    const filter = page.getByRole("dialog", { name: "Filtrar", exact: true });
    await expect(filter.getByRole("button", { name: /^Te toca a vos/ })).toContainText("3");
    await page.screenshot({ path: info.outputPath(`filter-${width}.png`) });
    await filter.getByRole("button", { name: /^Te toca a vos/ }).click();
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
    await main.getByRole("button", { name: "Te toca a vos", exact: true }).click();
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

test("a finished stage opens the chat where it was done, on a wide screen and a narrow one", async ({ page }, info) => {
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
    await drawer.getByRole("button", { name: /^Ver en el chat/ }).click();
    await expect(taskView(drawer, "Chat")).toBeChecked();
    await expect(drawer.locator(".transcript")).toBeVisible();
    await page.screenshot({ path: info.outputPath(`stage-${width}.png`) });
    await taskView(drawer, "Resumen").click();
    await expect(drawer.getByRole("region", { name: "Progreso" })).toBeVisible();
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
  await expect(page.locator(".tasks__main")).toContainText("Northwind price list");
  const { task: back } = await rpc<{ task: { paused_at?: string } }>("tasks.get", { task: task.id });
  expect(back.paused_at).toBeTruthy();
});
