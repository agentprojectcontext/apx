import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

const QUESTION = "¿Qué portada va en el catálogo: la de la mesa o la del taller?";
const SAID = "La del taller, pero sin el logo de abajo";

for (const width of [1280, 390]) {
  test(`a task's question is answered in the task itself with the owner's own words (${width}px)`, async ({
    page,
  }, info) => {
    let task = "";
    let asks = 0;
    const llm = scriptedLlm((req, { afterTool }) => {
      const turn = String(req.messages.findLast((m) => m.role === "user")?.content ?? "");
      if (turn.includes("[about a task]"))
        return afterTool
          ? say("Listo, ya se lo pasé a la tarea y sigue sola.")
          : callTool("pass", "task_update", { task, awaits_owner: false });
      if (afterTool) return say("La portada quedó lista.");
      if (asks++) return say("La portada quedó lista.");
      return callTool("ask", "ask_owner", { question: QUESTION });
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

      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${env.core.url}/?lang=es#view=tasks&task=${task}`);
      const notice = page.getByRole("region", { name: "Necesita tu respuesta para seguir" });
      await expect(notice).toContainText(QUESTION);
      // Its card is right there, with the way into the chat that holds it.
      await expect(page.getByRole("button", { name: "Abrir su chat" })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`pregunta-${width}.png`) });

      // The box writes to who works it; the super-agent, who may pass the words on, is one press away.
      const talk = page.locator(".tasktalk");
      await expect(talk.getByRole("textbox", { name: "Escribile a Vera" })).toBeVisible();
      await talk.getByRole("radio", { name: "Roby" }).click();
      const field = talk.getByRole("textbox", { name: /sobre esta tarea$/ });
      await expect(talk.getByRole("button", { name: "Enviar" })).toBeDisabled();
      // The same box as any chat: files, dictation and a model of its own.
      await expect(talk.getByRole("button", { name: "Modelo de este chat" })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`caja-${width}.png`) });
      await field.fill(SAID);
      await field.press("Enter");

      const passed = talk.locator(".passedwords");
      await expect(passed).toHaveCount(1);
      await expect(passed).toContainText("Le pasé esto, tal cual");
      await expect(passed.locator("blockquote")).toHaveText(`“${SAID}”`);
      await expect(talk.getByText("Listo, ya se lo pasé a la tarea y sigue sola.")).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`task=${task}`));
      expect(store.runs.list("home", 5)).toHaveLength(0);
      const [chat, ...more] = store.threads.list().filter((t) => t.about_task === task);
      expect(more).toHaveLength(0);
      expect(chat?.title).toBe("Renovar el catálogo de Acme");
      expect(store.inputs.get(input)?.answer).toBe(SAID);
      expect(store.tasks.get(task)?.awaits_owner).toBe(false);
      await page.screenshot({ path: info.outputPath(`tal-cual-${width}.png`) });

      // Folded, it says the last thing said; written in again, it goes on in the same chat. No chat list holds it.
      await talk.getByRole("button", { name: /^Con / }).click();
      await expect(passed).toHaveCount(0);
      await field.fill("Gracias");
      await field.press("Enter");
      await expect
        .poll(() => store.messages.list(chat?.id ?? "", 20).filter((m) => m.author.kind === "user").length)
        .toBe(2);
      expect(store.threads.list().filter((t) => t.about_task === task)).toHaveLength(1);
      if (width === 1280) {
        await page.goto(`${env.core.url}/?lang=es#thread=home`);
        await expect(page.locator(".inbox .threadrow").first()).toBeVisible();
        await expect(page.locator(".inbox").getByText("Renovar el catálogo de Acme")).toHaveCount(0);
      }
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}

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
    const field = notice.getByRole("textbox", { name: "Respondele a Vera" });
    await field.fill("¿Cómo te ayudo?");
    await field.press("Enter");
    await expect(notice).toHaveCount(0);
    await expect(page.getByText("Te espera", { exact: true })).toHaveCount(0);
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
      await expect(notice.getByRole("button", { name: /^Responderle a / })).toHaveCount(0);
      await expect(notice.getByRole("button", { name: "Abrir su chat" })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`te-espera-${width}.png`) });
      await notice.getByRole("textbox", { name: "Respondele a Vera" }).fill("Ya estoy");
      await notice.getByRole("button", { name: "Enviar" }).click();
      await expect(notice).toHaveCount(0);
      expect(store.tasks.get(id)?.awaits_owner).toBe(false);
      const said = store.messages.list(session, 20).filter((m) => m.author.kind === "user");
      expect(JSON.stringify(said.at(-1)?.parts)).toContain("Ya estoy");
      await page.screenshot({ path: info.outputPath(`contestada-${width}.png`) });
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
