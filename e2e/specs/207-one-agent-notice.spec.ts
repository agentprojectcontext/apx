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
    const ask = page.getByRole("dialog", { name: "Vamos a pasar a un solo agente por proyecto" });
    await expect(ask).toBeVisible();
    await expect(ask.getByText("Queda para leer 1 chat con")).toBeVisible();
    await expect(ask.getByText("Es un cambio obligatorio de esta versión.")).toBeVisible();
    await shot("ask-1280");
    // It is answered, not closed.
    await page.keyboard.press("Escape");
    await expect(ask).toBeVisible();
    await expect(ask.getByRole("button", { name: "Cerrar" })).toHaveCount(0);

    await ask.getByRole("button", { name: "Rosa es el agente principal de Acme. Cambiar" }).click();
    await expect(page.getByText("Cambiar el agente principal de Acme")).toBeVisible();
    await shot("pick-1280");
    await page.getByRole("menuitem", { name: /Writer/ }).click();
    await expect(ask.getByRole("button", { name: "Writer es el agente principal de Acme. Cambiar" })).toBeVisible();
    await ask.getByRole("button", { name: "Ver los otros 2 proyectos" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("ask-390");
    await page.setViewportSize({ width: 1280, height: 860 });

    await ask.getByRole("button", { name: "Pasar mis proyectos" }).click();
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
    await page.getByRole("button", { name: "Pasar mis proyectos" }).click();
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

test("a project with many agents offers every one of them, down to the last", async ({ page }, info) => {
  const h = await hatsProject({ port: 0, oneAgent: true });
  try {
    const names = Array.from({ length: 16 }, (_, i) => `Desk ${String.fromCharCode(65 + i)}`);
    await h.register(
      "Aaa",
      Object.fromEntries(
        names.map((n) => [n.toLowerCase().replace(" ", "-"), `---\nname: ${n}\nrole: Helper\n---\nHelp.\n`]),
      ),
    );
    await h.call("setup.finish", {});
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(h.env.core.url);
    await page.getByRole("button", { name: /es el agente principal de Aaa\. Cambiar/ }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByText("Cambiar el agente principal de Aaa")).toBeVisible();
    const box = await menu.boundingBox();
    if (!box) throw new Error("no menu");
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    await page.screenshot({ path: info.outputPath("many-1280.png") });
    const last = menu.getByRole("menuitem", { name: /Desk P/ });
    await expect(last).not.toBeInViewport();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 2000);
    await expect(last).toBeInViewport();
    // It shows at once, before the core answers, and a change in the projects does not bring the other one back.
    let answer = () => {};
    const held = new Promise<void>((go) => {
      answer = go;
    });
    await page.route("**/rpc/projects.hats_preview", async (route) => {
      await held;
      await route.continue();
    });
    await last.click();
    const picked = page.getByRole("button", { name: "Desk P es el agente principal de Aaa. Cambiar" });
    await expect(picked).toBeVisible({ timeout: 1_000 });
    answer();
    const reads = page.waitForResponse("**/rpc/projects.hats_all");
    await h.register("Later", TEAM);
    await reads;
    await expect(page.getByRole("button", { name: /agente principal de Later/ })).toBeVisible();
    await expect(picked).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});

test("put away, it goes on as a card among the notices, with how far along it is", async ({ page }, info) => {
  const h = await hatsProject({ port: 0, oneAgent: true });
  try {
    const shop = await h.register("Shop", TEAM);
    await h.call("setup.finish", {});
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(h.env.core.url);
    const ask = page.getByRole("dialog", { name: "Vamos a pasar a un solo agente por proyecto" });
    await expect(ask).toBeVisible();
    // The real one takes a blink here: its steps are answered by hand.
    const step = (state: string, first: string, second = "waiting") => ({
      id: "s1",
      state,
      at: new Date().toISOString(),
      backup: "copy.db",
      projects: [
        { project: h.project, agent: h.lead, id: "a", state: first },
        { project: shop.project, agent: h.lead, id: "b", state: second },
      ],
    });
    let now = step("copying", "waiting");
    const answer = (result: unknown) => ({ json: { ok: true, result } });
    await page.route("**/rpc/projects.hats_start", (route) => route.fulfill(answer(now)));
    await page.route("**/rpc/projects.hats_switch", (route) => route.fulfill(answer({ due: [], switch: now })));
    await ask.getByRole("button", { name: "Pasar mis proyectos" }).click();
    const going = page.getByRole("dialog", { name: "Pasando tus proyectos" });
    await expect(going.getByText("Guardando una copia de tus datos")).toBeVisible();
    await page.screenshot({ path: info.outputPath("going-1280.png") });
    await going.getByRole("button", { name: "Seguir usando APX" }).click();
    await expect(going).toHaveCount(0);
    const card = page.locator('[data-card="one-agent"]');
    const bar = card.getByRole("progressbar", { name: "Pasando tus proyectos" });
    await expect(card.getByText("Guardando una copia de tus datos")).toBeVisible();
    await expect(bar).not.toHaveAttribute("value");
    now = step("going", "done");
    await h.register("Later", TEAM);
    await expect(card.getByText("1 de 2")).toBeVisible();
    await expect(bar).toHaveAttribute("value", "1");
    await page.screenshot({ path: info.outputPath("card-1280.png") });
    await card.getByRole("button", { name: "Ver cómo va" }).click();
    await expect(going.getByText("1 de 2")).toBeVisible();
    await expect(card).toHaveCount(0);
    await going.getByRole("button", { name: "Seguir usando APX" }).click();
    await expect(card).toBeVisible();
    now = step("done", "done", "done");
    await h.register("Last", TEAM);
    await expect(page.getByRole("dialog", { name: "Listo, un agente por proyecto" })).toBeVisible();
    await expect(card).toHaveCount(0);
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
