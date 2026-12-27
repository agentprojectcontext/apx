import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, taskView, test } from "./kit.ts";

const QUESTION = "¿Qué portada va en el catálogo: la de la mesa o la del taller?";
const SAID = "La del taller, pero sin el logo de abajo";

for (const width of [1280, 390]) {
  test(`a task's question is answered in its one box, by who asked it (${width}px)`, async ({ page }, info) => {
    let asks = 0;
    const llm = scriptedLlm((_req, { afterTool }) =>
      afterTool || asks++ ? say("La portada quedó lista.") : callTool("ask", "ask_owner", { question: QUESTION }),
    );
    const env = await startCore({ port: 0, llm });
    try {
      await env.client.call("setup.finish", {});
      const { store } = env.core;
      const { id: task } = await env.client.call("tasks.create", {
        title: "Renovar el catálogo de Acme",
        description: "Dejar listo el catálogo de primavera.",
        status: "doing",
        assignee: "vera",
      });
      const asked = () => store.threads.byTask(task).flatMap((t) => store.inputs.pending(t.id));
      await expect.poll(() => asked().length).toBe(1);
      const input = asked()[0]?.id ?? "";
      const work = store.threads.byTask(task)[0]?.id ?? "";

      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${task}`);
      const drawer = page.getByRole("complementary", { name: "Renovar el catálogo de Acme" });
      const notice = drawer.getByRole("region", { name: "Necesita tu respuesta para seguir" });
      await expect(notice).toContainText(QUESTION);
      await expect(drawer.locator(".taskstate")).toHaveText("Te necesita");
      const field = drawer.getByRole("textbox", { name: "Respondele a Vera" });
      await expect(field).toBeInViewport();
      // The same box as any chat: files, dictation and the model.
      await expect(drawer.getByRole("button", { name: "Modelo de este chat" })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`pregunta-${width}.png`) });
      await field.fill(SAID);
      await field.press("Enter");

      // Their words show in the task's chat, which is who asked: no chat about it is made.
      await expect(taskView(drawer, "Chat")).toBeChecked();
      await expect(drawer.locator(".transcript").getByText(SAID).first()).toBeVisible();
      await expect(drawer.locator(".transcript").getByText("La portada quedó lista.").last()).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`task=${task}`));
      expect(JSON.stringify(store.inputs.get(input)?.answer)).toContain(SAID);
      await expect.poll(() => store.tasks.get(task)?.awaits_owner).toBe(false);
      expect(store.threads.list().filter((t) => t.about_task === task)).toHaveLength(0);
      expect(store.threads.byTask(task).map((t) => t.id)).toEqual([work]);
      await page.screenshot({ path: info.outputPath(`contestada-${width}.png`) });
      await taskView(drawer, "Resumen").click();
      await expect(notice).toHaveCount(0);
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}

test("words said in Home about a task show there as they were passed on, and answer it", async ({ page }, info) => {
  let task = "";
  let asks = 0;
  const llm = scriptedLlm((req, { afterTool }) => {
    const turn = String(req.messages.findLast((m) => m.role === "user")?.content ?? "");
    if (turn.includes("[about a task]"))
      return afterTool
        ? say("Listo, ya se lo pasé a la tarea y sigue sola.")
        : callTool("pass", "task_update", { task, awaits_owner: false });
    return afterTool || asks++ ? say("La portada quedó lista.") : callTool("ask", "ask_owner", { question: QUESTION });
  });
  const env = await startCore({ port: 0, llm });
  try {
    await env.client.call("setup.finish", {});
    const { store } = env.core;
    task = (
      await env.client.call("tasks.create", {
        title: "Renovar el catálogo de Acme",
        description: "Dejar listo el catálogo de primavera.",
        status: "doing",
        assignee: "vera",
      })
    ).id;
    const asked = () => store.threads.byTask(task).flatMap((t) => store.inputs.pending(t.id));
    await expect.poll(() => asked().length).toBe(1);
    const input = asked()[0]?.id ?? "";
    await env.client.call("threads.send", { thread: "home", text: SAID, about_task: task });
    await env.settle("home");
    await page.goto(`${env.core.url}/?lang=es#thread=home`);
    const passed = page.locator(".passedwords");
    await expect(passed).toHaveCount(1);
    await expect(passed).toContainText("Le pasé esto, tal cual");
    await expect(passed.locator("blockquote")).toHaveText(`“${SAID}”`);
    await expect(page.locator(".turn__tasks")).toContainText("Renovar el catálogo de Acme");
    expect(store.inputs.get(input)?.answer).toBe(SAID);
    await page.screenshot({ path: info.outputPath("tal-cual.png") });
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});

test("a task nobody works yet is talked about with the super-agent, in the one chat about it", async ({
  page,
}, info) => {
  const env = await startCore({ port: 0, llm: scriptedLlm((_req, { said }) => say(`Sobre eso: ${said}`)) });
  try {
    await env.client.call("setup.finish", {});
    const { store } = env.core;
    const { id: task } = await env.client.call("tasks.create", { title: "Renovar el catálogo de Acme" });
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${task}`);
    const drawer = page.getByRole("complementary", { name: "Renovar el catálogo de Acme" });
    const field = drawer.getByRole("textbox", { name: "Escribile a Roby sobre esto" });
    await field.fill(SAID);
    await field.press("Enter");
    await expect(taskView(drawer, "Chat")).toBeChecked();
    await expect(drawer.locator(".transcript").getByText(SAID, { exact: true })).toBeVisible();
    await expect(drawer.locator(".transcript").getByText(/^Sobre eso:/)).toBeVisible();
    expect(store.runs.list("home", 5)).toHaveLength(0);
    await page.screenshot({ path: info.outputPath("sobre-la-tarea.png") });
    // Written in again, it goes on in the same chat, which no chat list holds.
    await field.fill("Gracias");
    await field.press("Enter");
    const about = () => store.threads.list().filter((t) => t.about_task === task);
    await expect
      .poll(() => store.messages.list(about()[0]?.id ?? "", 20).filter((m) => m.author.kind === "user").length)
      .toBe(2);
    expect(about()).toHaveLength(1);
    await page.goto(`${env.core.url}/?lang=es#thread=home`);
    await expect(page.locator(".inbox .threadrow").first()).toBeVisible();
    await expect(page.locator(".inbox").getByText("Renovar el catálogo de Acme")).toHaveCount(0);
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});

test("a task that only stopped: writing about it takes its notice and its state off", async ({ page }, info) => {
  const NOTICE = "Vera lo intentó otra vez y frenó sin terminarla.";
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Por ahora no hace falta nada tuyo.")) });
  try {
    await env.client.call("setup.finish", {});
    const { store } = env.core;
    const { id } = await env.client.call("tasks.create", {
      title: "Leer las visitas de Acme",
      description: "Leer las visitas de la semana.",
      status: "doing",
      assignee: "vera",
    });
    await env.settle(store.threads.byTask(id)[0]?.id ?? "");
    store.tasks.change(id, { awaits_owner: true }, "system", NOTICE);
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${id}`);
    const notice = page.getByRole("region", { name: "Necesita tu respuesta para seguir" });
    await expect(notice).toContainText(NOTICE);
    const field = page.getByRole("textbox", { name: "Respondele a Vera" });
    await field.fill("¿Cómo te ayudo?");
    await field.press("Enter");
    await expect.poll(() => store.tasks.get(id)?.awaits_owner).toBe(false);
    await taskView(page, "Resumen").click();
    await expect(page.locator(".taskview")).toBeVisible();
    await expect(notice).toHaveCount(0);
    await expect(page.getByText("Te necesita", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("frenada.png") });
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});

for (const width of [1280, 390])
  test(`an agent that waits is answered on the task itself, and the notice goes (${width}px)`, async ({
    page,
  }, info) => {
    const ASKS = "Avisame cuando estés frente a la compu para elegir la cuenta de Acme.";
    const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Bien, sigo.")) });
    try {
      await env.client.call("setup.finish", {});
      const { store } = env.core;
      const { id } = await env.client.call("tasks.create", {
        title: "Publicar la app de Acme",
        description: "Dejarla publicada.",
        status: "doing",
        assignee: "vera",
      });
      const session = store.threads.byTask(id)[0]?.id ?? "";
      await env.settle(session);
      const run = store.runs.list(session, 1)[0]?.id ?? "";
      store.tasks.change(id, { awaits_owner: true }, "vera", ASKS, { thread: session, run });
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${id}`);
      const notice = page.getByRole("region", { name: "Necesita tu respuesta para seguir" });
      await expect(notice).toContainText(ASKS);
      await expect(notice.getByRole("textbox")).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`te-espera-${width}.png`) });
      await page.getByRole("textbox", { name: "Respondele a Vera" }).fill("Ya estoy");
      await page.locator(".taskpanel").getByRole("button", { name: "Enviar", exact: true }).click();
      await expect.poll(() => store.tasks.get(id)?.awaits_owner).toBe(false);
      await taskView(page, "Resumen").click();
      await expect(page.locator(".taskview")).toBeVisible();
      await expect(notice).toHaveCount(0);
      const said = store.messages.list(session, 20).filter((m) => m.author.kind === "user");
      expect(JSON.stringify(said.at(-1)?.parts)).toContain("Ya estoy");
      await page.screenshot({ path: info.outputPath(`contestada-${width}.png`) });
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });

for (const width of [1280, 390]) {
  test(`the whole chat of who works a task opens from it, also when a routine left it waiting (${width}px)`, async ({
    page,
  }, info) => {
    const WHY = "Hace falta que entres con tu cuenta de Acme.";
    let task = "";
    const llm = scriptedLlm((req, { afterTool }) => {
      const turn = String(req.messages.findLast((m) => m.role === "user")?.content ?? "");
      if (!afterTool && turn.includes("Control semanal"))
        return callTool("wait", "task_update", { task, awaits_owner: true, why: WHY });
      return say("Entrá con tu cuenta en mi navegador y avisame.");
    });
    const env = await startCore({ port: 0, llm });
    try {
      await env.client.call("setup.finish", {});
      const { store } = env.core;
      task = (
        await env.client.call("tasks.create", {
          title: "Leer las visitas de Acme",
          description: "Leer las visitas de la semana.",
          status: "doing",
          assignee: "vera",
        })
      ).id;
      const work = store.threads.byTask(task)[0]?.id ?? "";
      await env.settle(work);
      const other = store.threads.create({ kind: "loose", title: "Control semanal", agent_ids: ["superagent"] });
      await env.client.call("threads.send", { thread: other.id, text: "Control semanal" });
      await expect.poll(() => store.tasks.get(task)?.awaits_owner).toBe(true);

      await page.setViewportSize({ width, height: 844 });
      const there = `${env.core.url}/?lang=es#view=tasks&task=${task}`;
      await page.goto(there);
      const notice = page.getByRole("region", { name: "Necesita tu respuesta para seguir" });
      await expect(notice).toContainText(WHY);
      await expect(notice.getByRole("button", { name: "Ver dónde lo pidió" })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`espera-${width}.png`) });
      // Its chat is one press away, in the task: whole, to write in, and the task again with another press.
      await taskView(page, "Chat").click();
      const said = page.locator(".transcript").getByText("Entrá con tu cuenta en mi navegador y avisame.").last();
      await expect(said).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Respondele a Vera" })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`chat-${width}.png`) });
      if (width > 600) {
        await page.getByRole("button", { name: "Ver en grande", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`thread=${work}`));
        await expect(said).toBeVisible();
      }
      await taskView(page, "Resumen").click();
      await expect(page.locator(".taskview")).toContainText(WHY);
      await page.screenshot({ path: info.outputPath(`tarea-${width}.png`) });
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
