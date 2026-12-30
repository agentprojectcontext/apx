import { inputPartOf } from "../../apps/core/src/engine/inputs.ts";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

test("chat timeline, offscreen choices and a quick answer in another thread", async ({ page }, info) => {
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Gracias.")) });
  try {
    await env.client.call("setup.finish", {});
    const { store } = env.core;
    const agent = "superagent";
    const chat = store.threads.create({ kind: "loose", agent_ids: [agent], title: "Encuentro de diseño" });
    const thread_id = chat.id;
    const ask = (prompt: string) => {
      const run = store.runs.create({
        thread_id,
        agent_id: agent,
        trigger: "user",
        input: { origin: { kind: "user" }, text: "Agenda" },
        deadline_at: new Date(Date.now() + 600000).toISOString(),
      });
      const msg = store.messages.add({ thread_id, author: { kind: "agent", id: agent }, run_id: run.id, parts: [] });
      const q = store.inputs.create({
        thread_id,
        agent_id: agent,
        run_id: run.id,
        call_id: "date",
        message_id: msg.id,
        prompt,
        kind: "question",
        options: ["Martes", "Jueves"],
        waitMs: 600000,
        nonblocking: true,
      });
      store.messages.update({ ...msg, parts: [inputPartOf(q)] });
      store.runs.setState(run, "completed");
      return q;
    };
    // A separate session is a decision on the timeline, not an unanswered question in the inbox.
    const offer = "Preparar otra sesión";
    store.messages.add({
      thread_id: "home",
      author: { kind: "agent", id: agent },
      parts: [{ type: "work_offer", offer_id: "off_separate", kind: "session", title: offer, state: "offered" }],
    });
    const first = ask("¿Qué día hacemos la revisión?");
    const second = ask("¿Cuándo presentamos el diseño?");
    for (let i = 1; i <= 55; i++)
      store.messages.add({
        thread_id,
        author: i % 2 ? { kind: "user" } : { kind: "agent", id: agent },
        parts: [
          {
            type: "text",
            text: `Propuesta ${i} · ${i % 2 ? "¿Cómo quedó el diseño?" : "Revisamos la navegación en pantalla chica y dejamos el menú siempre a mano."}`,
          },
        ],
        quiet: true,
      });
    await page.setViewportSize({ width: 1380, height: 860 });
    await page.goto(`${env.core.url}/#thread=${thread_id}`);
    const notices = page.locator(".question-notice");
    await expect(notices).toHaveCount(2);
    const scroll = page.locator(".chat__scroll").first();
    const marks = page.locator(".msgmap .timeline__mark");
    await expect(marks.first()).toBeVisible();
    const spacing = () =>
      marks.evaluateAll(([first, second]) =>
        first && second ? second.getBoundingClientRect().top - first.getBoundingClientRect().top : 0,
      );
    await expect.poll(spacing).toBe(8);
    const top = () => scroll.evaluate((el) => el.scrollTop);
    const start = await top();

    const widths = () =>
      marks.evaluateAll((all) => all.map((el) => Number.parseFloat(getComputedStyle(el, "::before").width)));
    const rest = await widths();
    expect(Math.max(...rest)).toBeLessThanOrEqual(8);
    await page.screenshot({ path: info.outputPath("rest.png") });
    await marks.nth(12).hover();
    await expect
      .poll(async () => {
        const w = await widths();
        return [9, 10, 11].every((i) => (w[i] ?? 0) < (w[i + 1] ?? 0)) && (w[12] ?? 0) > (w[13] ?? 0);
      })
      .toBe(true);
    await expect(page.locator(".apx-tooltip")).toContainText("Propuesta");
    expect(await top()).toBe(start);
    await page.screenshot({ path: info.outputPath("timeline.png") });
    await page.mouse.move(1, 1);
    await expect.poll(widths).toEqual(rest);
    await marks.nth(12).click();
    await expect.poll(top).toBeLessThan(start);
    await expect(page.locator(".msgmap").getByRole("button", { name: "Volver", exact: true })).toHaveCount(0);
    await expect(page.locator("[data-msg]:focus")).toBeInViewport();
    await page.mouse.move(1, 1);
    await page.screenshot({ path: info.outputPath("jump.png") });
    await notices.first().getByRole("button", { name: "Borrar este aviso" }).click();
    expect(store.inputs.get(first.id)?.state).toBe("pending");
    expect(store.inputs.get(second.id)?.state).toBe("pending");
    await page.reload();
    await expect(notices).toHaveCount(1);
    await expect(notices).toContainText(second.prompt);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".msgmap .timeline")).toBeHidden();
    await expect(scroll).toBeVisible();
    await page.screenshot({ path: info.outputPath("phone.png") });
    await notices.getByRole("button", { name: /Ir a la pregunta/ }).click();
    const card = page.locator(`[data-question="${second.id}"]`);
    await expect(card).toBeInViewport();
    await expect(card).toContainText(second.prompt);
    await expect(card.locator(".inputcard__head").getByRole("button", { name: "Omitir" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Ir a la pregunta" })).toHaveCount(0);
    await expect(card.locator(".inputcard__options + div .inputcard__input")).toBeVisible();
    await expect(notices).toHaveCount(0);
    await expect(page.locator(`[data-question="${first.id}"]`)).toContainText(first.prompt);
    await page.screenshot({ path: info.outputPath("phone-card.png") });
    await page.setViewportSize({ width: 1380, height: 860 });
    await expect(marks.first()).toBeVisible();
    await expect.poll(spacing).toBe(8);
    await expect(page.locator(".msgmap .is-waiting").first()).toBeVisible();
    await page.screenshot({ path: info.outputPath("pending.png") });
    await page.goto(`${env.core.url}/#thread=home`);
    const draft = page.getByRole("textbox", { name: /Escribile/ }).first();
    await draft.fill("Borrador de prueba");
    await expect(page.getByText(offer, { exact: true }).first()).toBeVisible();
    await expect(page.locator(".question-notice")).toHaveCount(0);
    const dots = page.locator(".question-dot:visible");
    await expect(dots.first()).toBeVisible();
    await expect(dots.first()).toHaveAccessibleName(/Encuentro de diseño/);
    await expect(page.locator('.question-dot[aria-label$="Home"]')).toHaveCount(0);
    const dot = dots.first();
    await dot.hover();
    const pop = page.locator(".question-pop");
    await expect(pop).toContainText(first.prompt);
    const section = (prompt: string) => pop.locator("section").filter({ hasText: prompt });
    const links = (prompt: string) => section(prompt).locator(".question-pop__links").getByRole("button");
    await expect(links(first.prompt)).toHaveText(["Ir a la pregunta"]);
    await expect(links(second.prompt)).toHaveText(["Borrar este aviso", "Ir a la pregunta"]);
    const choice = section(first.prompt).getByRole("button", { name: "Martes" });
    await choice.hover();
    await pop.screenshot({ path: info.outputPath("globo.png") });
    await page.screenshot({ path: info.outputPath("quick.png") });
    await choice.click();
    await expect.poll(() => store.inputs.get(first.id)?.answer).toBe("Martes");
    await expect(draft).toHaveValue("Borrador de prueba");
    // A new turn retires earlier cards from this same agent (D-282), without answering them.
    await expect.poll(() => store.inputs.get(second.id)?.state).toBe("withdrawn");
    expect(store.inputs.get(second.id)?.answer).toBeUndefined();
    await expect(dot).toHaveCount(0);
    await expect(pop).toHaveCount(0);
    const later = ask("¿Qué falta revisar?");
    await expect(dot).toBeVisible();
    await dot.focus();
    await expect(pop).toContainText(later.prompt);
    await pop.locator(".inputcard__head").getByRole("button", { name: "Omitir" }).click();
    await expect.poll(() => store.inputs.get(later.id)?.answer).toBe("(omitida)");
    await expect(dot).toHaveCount(0);
    await expect(draft).toHaveValue("Borrador de prueba");
    const target = ask("¿A qué hora nos encontramos para revisar las propuestas del equipo?");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: "Volver a los chats" }).click();
    await expect(dot).toHaveAccessibleName(/Encuentro de diseño/);
    await dot.click();
    await expect(pop).toContainText(target.prompt);
    await expect(links(target.prompt)).toHaveText(["Borrar este aviso", "Ir a la pregunta"]);
    await expect(links(target.prompt).last()).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("phone-quick.png") });
    await expect(pop.getByRole("button", { name: "Ir a la pregunta" })).toHaveCount(1);
    await expect(pop.locator(".inputcard__head").getByRole("button", { name: "Ir a la pregunta" })).toHaveCount(0);
    await section(target.prompt).getByRole("button", { name: "Borrar este aviso" }).click();
    await expect(links(target.prompt)).toHaveText(["Ir a la pregunta"]);
    expect(store.inputs.get(target.id)?.state).toBe("pending");
    await links(target.prompt).click();
    const opened = page.locator(`[data-question="${target.id}"]`);
    await expect(opened).toBeInViewport();
    await expect(opened).toContainText(target.prompt);
    await opened.getByRole("button", { name: "Omitir" }).click();
    await expect.poll(() => store.inputs.get(target.id)?.answer).toBe("(omitida)");
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
