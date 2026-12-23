import { hatsProject, TEAM } from "../../apps/core/src/engine/hats.test-support.ts";
import { expect, test } from "./kit.ts";

test("every project switches to one agent from one notice: pick who stays, start, see how it ended", async ({
  page,
}, info) => {
  const h = await hatsProject({ port: 0, oneAgent: true });
  try {
    for (const name of ["Northwind", "Workshop", "Store", "Fair"]) await h.register(name, TEAM);
    // A routine of an agent that does more alone than the one that stays: it will ask from now on.
    const strict = await h.register("Papers", {
      lead: TEAM.lead.replace("total", "manual"),
      writer: TEAM.writer.replace("role:", "autonomy: total\nrole:"),
    });
    const agent = h.store.agents.list().find((a) => a.project_id === strict.project && a.slug === "writer");
    h.store.routines.create({
      name: "Weekly summary",
      agent_id: agent?.id ?? "",
      project_id: strict.project,
      action: "agent",
      call_model: "always",
      prompt: "Sum up the week",
      schedule: { kind: "every", minutes: 60 },
      enabled: false,
      next_run_at: undefined,
    });
    await h.send(await h.chat(h.project, h.writer), "Is the page ready?");
    await h.call("setup.finish", {});
    const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(h.env.core.url);
    const ask = page.getByRole("dialog", { name: "Cada proyecto pasa a tener un solo agente" });
    await expect(ask).toBeVisible();
    await expect(ask.getByText("Queda para leer 1 chat con")).toBeVisible();
    await shot("ask-1280");
    // It is answered, not closed.
    await page.keyboard.press("Escape");
    await expect(ask).toBeVisible();
    await expect(ask.getByRole("button", { name: "Cerrar" })).toHaveCount(0);

    await ask.getByRole("button", { name: "Rosa queda en Acme. Cambiar" }).click();
    await expect(page.getByText("¿Quién queda en Acme?")).toBeVisible();
    await shot("pick-1280");
    await page.getByRole("menuitem", { name: /Writer/ }).click();
    await expect(ask.getByRole("button", { name: "Writer queda en Acme. Cambiar" })).toBeVisible();
    await ask.getByRole("button", { name: "Ver los otros 2 proyectos" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("ask-390");
    await page.setViewportSize({ width: 1280, height: 860 });

    await ask.getByRole("button", { name: "Empezar" }).click();
    const done = page.getByRole("dialog", { name: "Listo, un agente por proyecto" });
    await expect(done).toBeVisible();
    await expect(done.getByText("Hay rutinas de Papers que te van a pedir permiso")).toBeVisible();
    await shot("done-1280");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("done-390");
    await page.setViewportSize({ width: 1280, height: 860 });
    expect(h.store.projects.get(h.project)?.hats).toBe(h.writer);
    await done.getByRole("button", { name: "Entendido" }).click();
    await expect(done).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".shell__view")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});

test("one with work under way is said and holds nothing back", async ({ page }, info) => {
  const h = await hatsProject({ port: 0, oneAgent: true });
  try {
    const shop = await h.register("Shop", TEAM);
    const writer = h.store.agents.list().find((a) => a.project_id === shop.project && a.slug === "writer")?.id ?? "";
    const thread = h.store.threads.create({
      kind: "loose",
      title: "Busy",
      agent_ids: [writer],
      project_id: shop.project,
    });
    const run = h.store.runs.create({
      thread_id: thread.id,
      agent_id: writer,
      trigger: "user",
      input: { origin: { kind: "user" }, text: "Go" },
      deadline_at: new Date(Date.now() + 600_000).toISOString(),
    });
    await h.call("setup.finish", {});
    await page.goto(h.env.core.url);
    await page.getByRole("button", { name: "Empezar", exact: true }).click();
    const done = page.getByRole("dialog", { name: "Listo, un agente por proyecto" });
    await expect(done.getByText("Espera a que termine un trabajo")).toBeVisible();
    await page.screenshot({ path: info.outputPath("waits-1280.png") });
    h.store.runs.setState(run, "completed");
    await expect(done.getByText("Espera a que termine un trabajo")).toHaveCount(0);
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
