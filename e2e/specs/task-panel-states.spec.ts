// The task panel follows the work: one action per state at its foot, dropping in its ⋯ menu, what waits on the owner
// at the top, and the result readable in review.
import type { Page } from "@playwright/test";
import { expect, open, rpc, test } from "./kit.ts";

type Task = { id: string; thread_id: string };

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** A session as tasks.get lists it. */
function session(id: string, title: string, state: string, preview: string, minutes: number, kind = "loose") {
  return {
    id,
    kind,
    title,
    agent_ids: ["superagent"],
    state,
    preview,
    unread: 0,
    created_at: ago(minutes + 30),
    updated_at: ago(minutes),
  };
}

/**
 * The work this task was done in, as the core would list it: a main session and three of its own. A test that opens
 * the main session passes the task's real thread, whose live state then shows instead of the scripted one.
 */
async function withSessions(page: Page, task: Task, extra: Record<string, unknown> = {}, mainId = "thr_main_e2e") {
  const main = session(mainId, "", "working", "Integró el arreglo; espera el slide.", 2);
  await page.route("**/rpc/tasks.get", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (body.result?.task?.id !== task.id) return route.fulfill({ response });
    await route.fulfill({
      json: {
        ...body,
        result: {
          ...body.result,
          task: {
            ...body.result.task,
            asked: [
              {
                at: ago(300),
                by: "superagent",
                text: "Sacá un hotfix aislado para el corte de respuestas y sumale el slide a «Lo nuevo».",
              },
            ],
          },
          primary_session: main,
          sessions: [
            main,
            session(
              "thr_cut_e2e",
              "Reproducir el corte",
              "completed",
              "Se corta cuando la respuesta trae una imagen.",
              200,
            ),
            session("thr_fix_e2e", "Aislar el arreglo en una rama", "completed", "3 archivos, 14 pruebas pasan.", 120),
            session("thr_slide_e2e", "Slide animado de «Lo nuevo»", "input-required", "", 12),
          ],
          consults: [session("thr_ask_e2e", "Consulta de diseño", "completed", "Listo.", 60, "a2a")],
          usage: [{ model: "northwind-large", runs: 58, input: 150_000, output: 62_000 }],
          ...extra,
        },
      },
    });
  });
}

async function newTask(title: string, more: Record<string, unknown> = {}): Promise<Task> {
  const { project } = await rpc<{ project: { id: string } }>("projects.create", { name: `Northwind ${title}` });
  return rpc<Task>("tasks.create", {
    title,
    project: project.id,
    goal: "La versión probada en escritorio y teléfono, con el slide en «Lo nuevo».",
    description: "Hotfix aislado del corte de respuestas.",
    due_at: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
    ...more,
  });
}

async function panelOf(page: Page, task: Task, title: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await open(page, `#view=tasks&task=${task.id}`);
  const drawer = page.getByRole("complementary", { name: title });
  await expect(drawer).toBeVisible();
  // One way out of the panel: no second X that drops the task.
  await expect(drawer.getByRole("button", { name: "Cerrar", exact: true })).toHaveCount(1);
  await expect(drawer.locator(".drawer__head").getByRole("button", { name: "Descartar", exact: true })).toHaveCount(0);
  await expect(drawer.getByRole("button", { name: "Sobre las columnas" })).toHaveCount(0);
  return drawer;
}

async function noSideScroll(page: Page, title: string) {
  const body = page.getByRole("complementary", { name: title }).locator(".taskpanel__body");
  await expect.poll(() => body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
}

/** Every themed root (the app, the drawer, menus) switches together; the shot does not wait on color transitions. */
async function setMode(page: Page, mode: "light" | "dark") {
  await page.evaluate((m) => {
    for (const el of document.querySelectorAll("[data-apx-mode]")) el.setAttribute("data-apx-mode", m);
  }, mode);
}

/** The panel as built, light and dark, tall enough to show it whole. */
async function shots(page: Page, name: string, width: number, info: { outputPath: (p: string) => string }) {
  await page.setViewportSize({ width, height: 1700 });
  const still = await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
  for (const mode of ["light", "dark"] as const) {
    await setMode(page, mode);
    await page.screenshot({ path: info.outputPath(`panel-${name}-${width}-${mode}.png`) });
  }
  await setMode(page, "light");
  await still.evaluate((el) => (el as Element).remove());
  await page.setViewportSize({ width, height: 900 });
}

for (const width of [1280, 390]) {
  test(`in progress: its sessions in one card, done at the foot and dropping in ⋯ at ${width}px`, async ({
    page,
  }, info) => {
    await rpc("setup.finish", {});
    const title = `Hotfix en curso ${width}`;
    const task = await newTask(title, { status: "doing" });
    await withSessions(page, task);
    const drawer = await panelOf(page, task, title, width);
    await expect(drawer.getByRole("button", { name: /^Abrir Northwind/ })).toBeVisible();
    await expect(drawer.getByRole("combobox", { name: "Columna", exact: true })).toContainText("En curso");
    await expect(drawer.locator(".taskpanel__since")).toContainText("Empezó");
    await expect(drawer.locator(".taskpanel__goal")).toContainText("La versión probada en escritorio");
    const main = drawer.locator(".taskpanel__main");
    await expect(main).toContainText("Sesión principal");
    await expect(main).toContainText("Trabajando · Integró el arreglo");
    await expect(drawer.locator(".taskpanel__kid")).toHaveCount(3);
    await expect(drawer.getByText("2 de 3 terminaron", { exact: true })).toBeVisible();
    const foot = drawer.locator(".taskpanel__cardfoot");
    await expect(foot).toContainText("212K tokens · 58 turnos");
    await noSideScroll(page, title);
    await shots(page, "en-curso", width, info);
    await foot.getByRole("button", { name: "Consultas · 1" }).click();
    await expect(drawer.getByText("Consulta", { exact: true })).toBeVisible();
    await expect(drawer.getByRole("region", { name: "Resultado" })).toHaveCount(0);
    const done = drawer.locator(".drawer__foot").getByRole("button", { name: "Marcar como hecha", exact: true });
    await expect(done).toBeInViewport();

    await drawer.getByRole("button", { name: "Más", exact: true }).click();
    await page.getByRole("menuitem", { name: "Descartar tarea", exact: true }).click();
    await expect
      .poll(async () => (await rpc<{ task: { state: string } }>("tasks.get", { task: task.id })).task.state)
      .toBe("dropped");
    await expect(drawer.locator(".drawer__foot").getByRole("button", { name: "Reabrir", exact: true })).toBeVisible();
  });

  test(`waiting on the owner: the ask at the top and a way into its session at ${width}px`, async ({ page }, info) => {
    await rpc("setup.finish", {});
    const title = `Hotfix te espera ${width}`;
    const task = await newTask(title, { status: "doing" });
    await rpc("tasks.update", {
      task: task.id,
      awaits_owner: true,
      why: "El clip dura 9 s y «Lo nuevo» acepta hasta 6. ¿Lo acorto o lo parto en dos slides?",
    });
    await withSessions(page, task, {}, task.thread_id);
    const drawer = await panelOf(page, task, title, width);
    await expect(drawer.locator(".taskpanel__status")).toContainText("Te espera");
    const notice = drawer.getByRole("region", { name: "Necesita tu respuesta para seguir" });
    await expect(notice).toContainText("¿Lo acorto o lo parto en dos slides?");
    await expect(drawer.locator(".taskpanel__kid").filter({ hasText: "Te espera" })).toHaveCount(1);
    await expect(drawer.locator(".drawer__foot").getByRole("button", { name: "Marcar como hecha" })).toBeVisible();
    await noSideScroll(page, title);
    await shots(page, "te-espera", width, info);
    await notice.getByRole("button", { name: "Responder en la sesión", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`thread=${task.thread_id}`));
  });

  test(`in review: the delivery, its evidence and approve or ask for changes at ${width}px`, async ({ page }, info) => {
    await rpc("setup.finish", {});
    const title = `Hotfix en revisión ${width}`;
    const task = await newTask(title, { status: "doing" });
    await rpc("tasks.update", { task: task.id, status: "review", why: "Entregado: 14 de 14 pruebas pasan." });
    // What the core reads in review, before anything else is shown.
    const read = await rpc<{ result?: { text: string } }>("tasks.get", { task: task.id });
    expect(read.result?.text).toBe("Entregado: 14 de 14 pruebas pasan.");
    await withSessions(page, task, {
      result: {
        text: "Arregló el corte de respuestas cuando traen una imagen y sumó el slide animado a «Lo nuevo».",
        verified: "14 de 14 pruebas. La respuesta con imagen llega entera en escritorio y en Android.",
        at: ago(30),
        thread_id: task.thread_id,
        message_id: "msg_delivery_e2e",
        evidence: [
          { kind: "changes", name: "~/work/northwind", files: 3 },
          { kind: "video", name: "lo-nuevo-slide.mp4", media_id: "med_video_e2e" },
          { kind: "image", name: "Respuesta completa en Android", media_id: "med_image_e2e" },
        ],
      },
    });
    const drawer = await panelOf(page, task, title, width);
    await expect(drawer.locator(".taskpanel__since")).toContainText("Entregada");
    const result = drawer.getByRole("region", { name: "Resultado" });
    await expect(result).toContainText("Qué hizo");
    await expect(result).toContainText("Qué verificó");
    await expect(result).toContainText("Evidencia · 3");
    await expect(result.locator(".taskpanel__ev")).toHaveCount(3);
    await expect(result).toContainText("La revisás vos");
    // With the result showing, the sessions fold into one row.
    await expect(drawer.getByText("Sesiones · 4", { exact: true })).toBeVisible();
    await expect(drawer.locator(".taskpanel__main")).toBeHidden();
    const foot = drawer.locator(".drawer__foot");
    await expect(foot.getByRole("button", { name: "Pedir cambios", exact: true })).toBeVisible();
    await noSideScroll(page, title);
    await shots(page, "revision", width, info);
    await foot.getByRole("button", { name: "Aprobar y cerrar", exact: true }).click();
    await expect
      .poll(async () => (await rpc<{ task: { state: string } }>("tasks.get", { task: task.id })).task.state)
      .toBe("done");
    await expect(result).toContainText("Aprobada por vos");
    await expect(foot.getByRole("button", { name: "Reabrir", exact: true })).toBeVisible();
    await expect(drawer.locator(".taskpanel__since")).toContainText("Cerrada");
    await noSideScroll(page, title);
    await shots(page, "hecha", width, info);
  });

  test(`asking for changes sends it back to work and into its session at ${width}px`, async ({ page }) => {
    await rpc("setup.finish", {});
    const title = `Hotfix con cambios ${width}`;
    const task = await newTask(title, { status: "doing" });
    await rpc("tasks.update", { task: task.id, status: "review", why: "Listo para revisar." });
    await withSessions(page, task, {}, task.thread_id);
    const drawer = await panelOf(page, task, title, width);
    await expect(drawer.getByRole("region", { name: "Resultado" })).toContainText("Listo para revisar.");
    await drawer.locator(".drawer__foot").getByRole("button", { name: "Pedir cambios", exact: true }).click();
    await expect
      .poll(async () => (await rpc<{ task: { status: string } }>("tasks.get", { task: task.id })).task.status)
      .toBe("doing");
    await expect(page).toHaveURL(new RegExp(`thread=${task.thread_id}`));
  });

  test(`a proposal: nothing starts until accepted, accept or drop at its foot at ${width}px`, async ({
    page,
  }, info) => {
    await rpc("setup.finish", {});
    const title = `Probar el hotfix en el teléfono ${width}`;
    const task = await newTask(title, { propose: true });
    const drawer = await panelOf(page, task, title, width);
    await expect(drawer.locator(".taskpanel__status")).toContainText("Propuesta");
    await expect(drawer.getByRole("region", { name: "No empieza hasta que la aceptes" })).toBeVisible();
    await expect(drawer.getByRole("heading", { name: "Qué haría", exact: true })).toBeVisible();
    await expect(
      drawer.getByText("Todavía no tiene sesiones. Al aceptarla se abre su sesión principal."),
    ).toBeVisible();
    const foot = drawer.locator(".drawer__foot");
    await expect(foot.getByRole("button", { name: "Aceptar", exact: true })).toBeVisible();
    await drawer.getByRole("button", { name: "Más", exact: true }).click();
    await expect(page.getByRole("menuitem").first()).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Descartar tarea" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menuitem")).toHaveCount(0);
    await noSideScroll(page, title);
    await shots(page, "propuesta", width, info);
    await foot.getByRole("button", { name: "Descartar", exact: true }).click();
    await expect
      .poll(async () => (await rpc<{ task: { state: string } }>("tasks.get", { task: task.id })).task.state)
      .toBe("dropped");
  });
}
