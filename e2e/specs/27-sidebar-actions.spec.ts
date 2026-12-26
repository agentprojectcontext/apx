import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, menuRow, open, projectList, rpc, test, world } from "./kit.ts";

test.beforeAll(async () => {
  await rpc("setup.finish");
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

const channelIds = ["telegram", "discord", "whatsapp", "slack", "email"];
async function mockChannels(page: Page) {
  await page.route("**/rpc/channels.list", async (route) =>
    route.fulfill({
      json: {
        ok: true,
        result: {
          channels: channelIds.map((id) => ({
            id,
            type: id,
            label: id === "telegram" ? "Telegram con nombre largo de canal" : id[0]?.toUpperCase() + id.slice(1),
            enabled: true,
            agent_id: "superagent",
            strangers: "pair",
            concurrency: "queue",
            owner_thread: "own",
            token_set: true,
            status: "running",
          })),
        },
      },
    }),
  );
}

test("Canales: acciones integradas en la fila y el mismo menú con clic derecho", async ({ page }) => {
  await page.setViewportSize({ width: 1480, height: 900 });
  await mockChannels(page);
  await open(page, "#view=tasks");
  await (await menuRow(page, "Canales")).click();
  const list = page.getByRole("dialog", { name: "Canales" });
  await expect(list.locator("[data-channel-id]")).toHaveCount(channelIds.length);
  const row = list.locator('[data-channel-id="telegram"]');
  const options = row.getByRole("button", { name: "Opciones de Telegram con nombre largo de canal" });
  await row.hover();
  await expect(row.locator(".sidebar-navrow__actions")).toHaveCSS("opacity", "1");
  const geometry = await row.evaluate((row) => {
    const nav = row.querySelector(".apx-nav")?.getBoundingClientRect();
    const action = row.querySelector(".sidebar-navrow__options")?.getBoundingClientRect();
    if (!nav || !action) throw new Error("Missing navigation row controls");
    return {
      inside: action.left >= nav.left && action.right <= nav.right,
      nested: row.querySelectorAll("button button").length,
    };
  });
  expect(geometry).toEqual({ inside: true, nested: 0 });
  await options.click();
  await expect(page.getByRole("menuitem", { name: "Abrir", exact: true })).toBeVisible();
  // The row names the account: its menu does not say it again.
  await expect(page.locator(".apx-menu")).not.toContainText("Telegram con nombre largo de canal");
  const labels = await page.getByRole("menuitem").allTextContents();
  await page.keyboard.press("Escape");
  if (!(await row.isVisible())) await (await menuRow(page, "Canales")).click();
  await row.click({ button: "right" });
  await expect.poll(() => page.getByRole("menuitem").allTextContents()).toEqual(labels);
});

test("Proyectos: último acceso, arrastre, menús v1, copia y confirmación antes de quitar registro", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1480, height: 900 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const info = await world.info();
  const projects: Array<{ id: string; path: string; name: string }> = [];
  for (const name of ["Acme", "Northwind", "Amber", "Birch", "Cedar", "Delta", "Elm"]) {
    const dir = path.join(info.dir, "sidebar-projects", name);
    fs.mkdirSync(dir, { recursive: true });
    const { project } = await rpc<{ project: { id: string } }>("projects.register", { path: dir, init: true });
    projects.push({ id: project.id, path: dir, name });
  }
  const acme = projects[0];
  const northwind = projects[1];
  if (!acme || !northwind) throw new Error("Missing project fixtures");
  // Its own first in the list, however many other specs left: the drag below needs both rows in view.
  await page.addInitScript(
    (projectOrder) => {
      const prefs = JSON.parse(localStorage.getItem("apx.prefs") ?? "{}");
      if (!prefs.projectOrder) localStorage.setItem("apx.prefs", JSON.stringify({ ...prefs, projectOrder }));
    },
    projects.map((p) => p.id),
  );
  await open(page, "#view=tasks");
  const list = await projectList(page);
  const ids = () =>
    list.locator("[data-project-id]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-project-id")));
  await expect.poll(async () => (await ids())[0]).toBe("~default");
  const north = list.locator(`[data-project-id="${northwind.id}"]`);
  await north.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Configuración del proyecto", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Configuración de Northwind" })).toBeVisible();
  await page.keyboard.press("Escape");
  await projectList(page);
  // One among the first keeps its place: opening it reorders none of them, not even after a reload.
  const first = (await ids()).slice(0, 5);
  const third = list.locator(`[data-project-id="${first[3]}"]`);
  await third.locator(".apx-nav").click();
  await expect(list).toBeHidden();
  await projectList(page);
  await expect(third.locator(".apx-nav")).toHaveAttribute("aria-current", "page");
  expect((await ids()).slice(0, 5)).toEqual(first);
  await page.reload();
  await projectList(page);
  await expect.poll(async () => (await ids()).slice(0, 5)).toEqual(first);
  const row = list.locator(`[data-project-id="${acme.id}"]`);
  await row.hover();
  await row.getByRole("button", { name: "Opciones de Acme" }).click();
  await expect(page.getByRole("menuitem", { name: "Abrir", exact: true })).toBeVisible();
  const labels = await page.getByRole("menuitem").allTextContents();
  await page.getByRole("menuitem", { name: "Copiar ruta", exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(acme.path);
  await projectList(page);
  await row.click({ button: "right" });
  await expect.poll(() => page.getByRole("menuitem").allTextContents()).toEqual(labels);
  let removals = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/rpc/projects.unregister")) removals++;
  });
  await page.getByRole("menuitem", { name: "Quitar registro del proyecto" }).click();
  const confirm = page.getByRole("dialog", { name: "¿Quitar registro de Acme?" });
  await expect(confirm).toBeVisible();
  expect(removals).toBe(0);
  await confirm.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(confirm).toBeHidden();
  await projectList(page);
  await expect(row).toBeVisible();
  await north.dragTo(row, { targetPosition: { x: 20, y: 1 } });
  await expect
    .poll(async () => {
      const now = await ids();
      return now.indexOf(acme.id) - now.indexOf(northwind.id);
    })
    .toBe(1);
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Quitar registro del proyecto" }).click();
  await confirm.getByRole("button", { name: "Quitar registro del proyecto" }).click();
  await expect(confirm).toBeHidden();
  await projectList(page);
  await expect(row).toHaveCount(0);
  expect(removals).toBe(1);
  expect(fs.existsSync(path.join(acme.path, "AGENTS.md"))).toBe(true);
  await list.locator('[data-project-id="~default"]').click({ button: "right" });
  await expect(page.locator(".apx-menu")).toBeFocused();
  await expect(page.getByRole("menuitem", { name: "Abrir", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Quitar registro del proyecto" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await (await projectList(page)).getByRole("button", { name: "Nuevo proyecto", exact: true }).hover();
  await expect(page.locator(".apx-tooltip")).toContainText("Nuevo proyecto");
});

test("Sesiones externas: orden por acceso y mismas opciones en ambos menús", async ({ page }) => {
  await page.setViewportSize({ width: 1480, height: 900 });
  await page.route("**/rpc/engines.status", async (route) =>
    route.fulfill({
      json: {
        ok: true,
        result: {
          engines: ["claude", "codex"].map((id) => ({
            id,
            label: id === "claude" ? "Claude Code" : "Codex",
            installed: true,
            logged_in: false,
            default: false,
          })),
        },
      },
    }),
  );
  await open(page, "#view=tasks");
  const nav = await menuRow(page, "Sesiones externas");
  const list = page.getByRole("dialog", { name: "Sesiones externas" });
  const ids = () =>
    list.locator("[data-engine-id]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-engine-id")));
  const codex = list.locator('[data-engine-id="codex"]');
  await nav.click();
  await expect.poll(ids).toEqual(["claude", "codex"]);
  await codex.locator(".apx-nav").click();
  await expect(list).toBeHidden();
  await page.reload();
  await (await menuRow(page, "Sesiones externas")).click();
  await expect.poll(ids).toEqual(["codex", "claude"]);
  await codex.hover();
  await codex.getByRole("button", { name: "Opciones de Codex" }).click();
  await expect(page.getByRole("menuitem", { name: "Abrir", exact: true })).toBeVisible();
  const labels = await page.getByRole("menuitem").allTextContents();
  await page.keyboard.press("Escape");
  if (!(await codex.isVisible())) await nav.click();
  await codex.click({ button: "right" });
  await expect.poll(() => page.getByRole("menuitem").allTextContents()).toEqual(labels);
});

test("Resources sits under Tasks and the account menu offers Settings and Language, without a profile entry", async ({
  page,
}) => {
  await open(page);
  const top = page.locator(".sidebar__nav");
  await expect(top.getByRole("button", { name: "Recursos", exact: true })).toBeVisible();
  await expect(page.locator(".sidebar__foot").getByRole("button", { name: "Config", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^Cuenta/ }).click();
  await expect(page.getByRole("menuitem", { name: /^Configuración(?! inicial)/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Perfil y cuenta" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: /^Idioma/ }).hover();
  await expect(page.getByRole("menuitem", { name: "English", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Español", exact: true }).click();
  await page.getByRole("button", { name: /^Cuenta/ }).click();
  await page.getByRole("menuitem", { name: /^Configuración(?! inicial)/ }).click();
  await expect(page.getByRole("dialog", { name: "Configuración" })).toBeVisible();
});
