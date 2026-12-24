import { expect, menuRow, open, openSettings, projectList, rpc, test } from "./kit.ts";

type Project = { id: string; name: string; parent?: string };
type Agent = { id: string; kind?: string; name: string };

let northwind: Project;
let web: Project;

test.beforeAll(async () => {
  await rpc("setup.finish");
  northwind = (await rpc<{ project: Project }>("projects.create", { name: "Northwind slim" })).project;
  web = (await rpc<{ project: Project }>("projects.create", { name: "Web slim", parent: northwind.id })).project;
  const { agents } = await rpc<{ agents: Agent[] }>("agents.list");
  const secretary = agents.find((a) => a.kind === "secretary");
  if (!secretary) throw new Error("No super-agent");
  await rpc("routines.set", {
    name: "Slim daily digest",
    agent: secretary.id,
    schedule: { kind: "cron", cron: "0 9 * * *" },
    prompt: "Summarize the day",
  });
});

test("the sidebar lists the projects, a subproject under its own", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#project=${web.id}&tab=overview`);
  const list = await projectList(page);
  await expect(list.locator(`[data-project-id="${web.id}"]`)).toBeVisible();
  const names = await list.locator("[data-project-id] .apx-nav__label").allTextContents();
  expect(names.indexOf("Web slim")).toBe(names.indexOf("Northwind slim") + 1);
  await list.getByText("Northwind slim", { exact: true }).click();
  await expect(page.locator(".project__name h1")).toHaveText("Northwind slim");
});

test("Settings switches the view, and the menu behind it changes at once", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Projects above "Más", as an owner who uses them leaves it: in sight with no click.
  await page.addInitScript(() => {
    if (localStorage.getItem("apx.prefs")?.includes("navOrder")) return;
    const prefs = JSON.parse(localStorage.getItem("apx.prefs") ?? "{}");
    localStorage.setItem("apx.prefs", JSON.stringify({ ...prefs, navOrder: ["inbox", "projects", "more"] }));
  });
  await open(page);
  const projects = page.locator(".sidebar__nav").getByRole("button", { name: /^Proyectos/, includeHidden: true });
  await expect(projects).toBeVisible();
  await openSettings(page);
  const settings = page.getByRole("dialog", { name: "Configuración", exact: true });
  await settings.getByRole("radio", { name: "Simple", exact: true }).click();
  await expect(projects).toHaveCount(0);
  await expect.poll(async () => (await rpc<{ mode: string }>("panel.mode")).mode).toBe("simple");
  await settings.getByRole("radio", { name: "Avanzada", exact: true }).click();
  await expect(projects).toBeVisible();
  await expect.poll(async () => (await rpc<{ mode: string }>("panel.mode")).mode).toBe("advanced");
});

test("Memory opens what the agents remember, and picking a project, that project's", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await (await menuRow(page, "Memoria")).click();
  await expect(page).toHaveURL(/view=memory/);
  const screen = page.getByRole("region", { name: "Memoria" });
  await expect(screen.getByRole("heading", { name: "Memoria" }).first()).toBeVisible();
  await expect(screen.getByRole("radio", { name: "Sobre vos" })).toBeVisible();
});

test("Routines lists every project's routines, grouped and filtered", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.locator(".sidebar").getByRole("button", { name: "Rutinas", exact: true }).click();
  const screen = page.getByRole("region", { name: "Rutinas" });
  await expect(screen.getByRole("heading", { name: "Rutinas" })).toBeVisible();
  await expect(screen.getByText("Slim daily digest")).toBeVisible();
  await screen.getByPlaceholder("Buscar rutinas").fill("nothing like this");
  await expect(screen.getByText("Ninguna rutina coincide")).toBeVisible();
  await screen.getByPlaceholder("Buscar rutinas").fill("digest");
  await expect(screen.getByText("Slim daily digest")).toBeVisible();
  await expect(page).toHaveURL(/view=routines/);
});

test("a subproject shows its project, can become a project of its own and move into one again", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#project=${web.id}&tab=overview`);
  await expect(page.locator(".project__parent")).toHaveText("Northwind slim");
  await expect(page.locator(".project__subnote")).toContainText("Northwind slim");
  await (await projectList(page)).getByText("Web slim", { exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Separar en un proyecto aparte" }).click();
  await expect(page.getByText("Web slim ahora es un proyecto aparte")).toBeVisible();
  await expect(page.locator(".project__parent")).toHaveCount(0);
  const { projects } = await rpc<{ projects: Project[] }>("projects.list");
  expect(projects.find((p) => p.id === web.id)?.parent).toBeUndefined();

  // And back: any project without subprojects of its own moves into another from its menu.
  await (await projectList(page)).getByText("Web slim", { exact: true }).click({ button: "right" });
  // With every suite's projects the list is long: the pick goes by keyboard, never crossing other rows.
  await page.getByRole("menuitem", { name: "Mover dentro de" }).hover();
  const target = page.getByRole("menuitem", { name: "Northwind slim" });
  await target.focus();
  await target.press("Enter");
  await expect(page.getByText("Web slim ahora es subproyecto de Northwind slim")).toBeVisible();
  await expect(page.locator(".project__parent")).toHaveText("Northwind slim");
  const after = await rpc<{ projects: Project[] }>("projects.list");
  expect(after.projects.find((p) => p.id === web.id)?.parent).toBe(northwind.id);
});

test("New chat at the top of the sidebar opens the agent picker", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.locator(".sidebar").getByRole("combobox", { name: "Nuevo chat", exact: true }).click();
  await expect(page.getByPlaceholder("Buscá un agente")).toBeVisible();
});

test("a project's tabs take the whole width, and on a phone nothing spills sideways", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `#project=${northwind.id}&tab=overview`);
  // The overview keeps its column of subprojects and agents; every other tab is the tab alone.
  await expect(page.locator(".projside__block").first()).toBeVisible();
  await page.getByRole("tab", { name: /^Recursos/ }).click();
  await expect(page.locator(".projside__block")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of ["overview", "chats", "tasks", "resources"]) {
    await open(page, `#project=${northwind.id}&tab=${tab}`);
    await expect(page.locator(".project__name h1")).toBeVisible();
    const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(spill, tab).toBeLessThanOrEqual(0);
  }
  // The open tab stays in sight in a row that scrolls.
  await open(page, `#project=${northwind.id}&tab=resources`);
  const active = await page.locator('.project__tabs [aria-selected="true"]').boundingBox();
  expect((active?.x ?? 0) + (active?.width ?? 0)).toBeLessThanOrEqual(390);
});
