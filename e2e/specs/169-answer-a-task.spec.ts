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
      // One tab over the box says who it is for and the last thing said, their name once.
      const tab = await talk.locator(".tasktalk__tray").boundingBox();
      const field0 = await talk.locator(".composer--slim").boundingBox();
      expect(tab?.height).toBeLessThan(62);
      expect(tab?.width ?? 0).toBeLessThan(field0?.width ?? 0);
      await expect(talk.locator(".tasktalk__tray").getByText("Vera", { exact: true })).toHaveCount(1);
      await page.screenshot({ path: info.outputPath(`trabaja-${width}.png`) });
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
      await page.screenshot({ path: info.outputPath(`plegada-${width}.png`) });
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
      await notice.getByRole("button", { name: "Abrir el chat con Vera" }).click();
      await expect(page).toHaveURL(new RegExp(`thread=${work}`));

      // From the box too: the same chat, whole, to write in and with the task one press away.
      await page.goto(there);
      const open = page.locator(".tasktalk").getByRole("button", { name: "Abrir el chat con Vera" });
      await expect(open).toBeInViewport();
      await open.click();
      await expect(page).toHaveURL(new RegExp(`thread=${work}`));
      await expect(
        page.locator(".chat").getByText("Entrá con tu cuenta en mi navegador y avisame.").last(),
      ).toBeVisible();
      await expect(page.getByRole("textbox", { name: /^Escribile a Vera/ })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`chat-${width}.png`) });
      await page.locator(".chat__taskbtn").click();
      await expect(page.locator(".taskview")).toContainText("Leer las visitas de Acme");
      await page.screenshot({ path: info.outputPath(`chat-y-tarea-${width}.png`) });
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
