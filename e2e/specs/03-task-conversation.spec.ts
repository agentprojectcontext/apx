import fs from "node:fs";
import path from "node:path";
import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { taskWords } from "../../apps/core/src/testkit/task-words.ts";
import { expect, openTaskList, test } from "./kit.ts";

const title = "Review Northwind onboarding";
const original = [
  "Create a task to review Northwind onboarding. Keep the invoice and signup checks separate.",
  ...Array.from({ length: 24 }, (_, i) => `Original requirement ${i + 1}: preserve each customer-facing step.`),
  "At the end, include the evidence for both checks.",
].join("\n");
const summary = "Keep the review focused on signup and invoice evidence.";
const revision = "Change of plan: check signup only. Leave the invoice for later and close with evidence.";
const delivery = "Verified signup on the sample account. The invoice was not checked, as requested.";

test("the original chat request survives a summary edit; one responsible session delivers the revised request", async ({
  page,
}, info) => {
  let taskId = "";
  const llm = scriptedLlm((req, { system, afterTool, said }) => {
    if (system.startsWith("You are Builder")) {
      if (!said.includes(revision)) return say("Ready in this session.");
      if (!afterTool)
        return callTool("close", "task_close", {
          task: taskId,
          state: "done",
          note: "Verified signup on the sample account.",
        });
      if (req.messages.some((m) => m.role === "tool" && String(m.content).includes("now done"))) return say(delivery);
      return say("The task did not close.");
    }
    if (!afterTool && said.includes(original))
      return callTool("create", "task_create", { title, description: "Review signup and invoices." });
    return say("Recorded the request.");
  });
  const env = await startCore({ port: 0, llm });
  try {
    await env.client.call("setup.finish", {});
    const builder = await env.client.call("agents.create", { slug: "builder", name: "Builder" });
    const source = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await page.goto(`${env.core.url}/#thread=${source.id}`);
    const box = page.getByRole("textbox", { name: /^Escribile a/ });
    await box.fill(original);
    await box.press("Enter");
    await expect(page.locator(".transcript")).toContainText("Recorded the request.");
    const sourceMessage = (await env.client.call("threads.get", { thread: source.id })).messages.find(
      (m) => m.author.kind === "user",
    );
    if (!sourceMessage) throw new Error("The owner message is missing from its source chat");
    const created = (await env.client.call("tasks.list", { state: "open" })).tasks.find((t) => t.title === title);
    if (!created) throw new Error("The agent did not create the task from the source message");
    taskId = created.id;
    const task = () => env.client.call("tasks.get", { task: taskId });

    await page.getByRole("button", { name: "Tareas", exact: true }).first().click();
    await openTaskList(page, "ideas");
    await page.getByText(title, { exact: true }).click();
    const drawer = page.getByRole("complementary", { name: title });
    const viewport = page.viewportSize();
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      const link = drawer.getByRole("button", { name: "Abrir mensaje original" });
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeInViewport();
      const button = await link.boundingBox();
      const quote = await drawer.locator(".taskdetail__said p").boundingBox();
      expect(button).not.toBeNull();
      expect(quote).not.toBeNull();
      if (!button || !quote) throw new Error("The original source and quote must both be laid out");
      expect(button.y + button.height).toBeLessThanOrEqual(quote.y);
      await page.screenshot({ path: info.outputPath(`original-source-${width}.png`) });
    }
    if (viewport) await page.setViewportSize(viewport);
    await env.client.call("tasks.update", { task: taskId, description: summary });
    await expect.poll(async () => (await task()).task.description).toBe(summary);
    expect((await task()).task.asked).toEqual([
      expect.objectContaining({ text: original, thread_id: source.id, message_id: sourceMessage.id }),
    ]);
    await expect(drawer.locator(".taskdetail__said")).toHaveCount(1);
    await expect(drawer.locator(".taskdetail__said p")).toHaveText(original);
    await drawer.getByRole("button", { name: "Abrir mensaje original" }).click();
    await expect(page).toHaveURL(new RegExp(`thread=${source.id}`));
    await expect(page.locator(`[data-msg="${sourceMessage.id}"]`)).toBeFocused();

    await page.getByRole("button", { name: "Tareas", exact: true }).first().click();
    if (!(await drawer.isVisible())) {
      await openTaskList(page, "ideas");
      await page.getByText(title, { exact: true }).click();
    }
    await env.client.call("tasks.update", { task: taskId, assignee: builder.id });
    await expect.poll(async () => (await task()).primary_session?.agent_ids).toEqual([builder.id]);
    const primary = (await task()).primary_session;
    if (!primary) throw new Error("The responsible session is missing");
    const seeWork = async () => {
      await drawer.getByRole("button", { name: "Más", exact: true }).click();
      await page.getByRole("menuitem", { name: "Ver el trabajo", exact: true }).click();
    };
    await seeWork();
    const log = page.getByRole("complementary", { name: "El trabajo", exact: true });
    await expect(log).toContainText("Ready in this session.");
    await expect(log.getByRole("textbox")).toHaveCount(0);
    await log.getByRole("button", { name: "Volver a la tarea", exact: true }).click();
    await expect(drawer).toBeVisible();
    await page.evaluate((id) => {
      location.hash = `thread=${id}`;
    }, primary.id);
    await expect(page.locator(".transcript")).toContainText("Ready in this session.");
    // The owner looks at the work and may take it to a chat; what they want of the task they ask for elsewhere.
    await expect(page.getByRole("textbox", { name: /^Escribile a Builder/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Seguir en Chats", exact: true })).toBeVisible();
    await taskWords(env, { thread: primary.id, text: revision });
    await expect(page.locator(".transcript")).toContainText(delivery);
    await expect.poll(async () => (await task()).result?.text).toBe(delivery);

    const done = await task();
    expect(done.task).toMatchObject({ state: "done", assignee: builder.id, description: summary });
    expect(done.sessions.map((s) => s.id)).toEqual([primary.id]);
    expect(done.consults).toEqual([]);
    expect(done.comments).toEqual([]);
    expect(done.result).toEqual({
      text: delivery,
      at: expect.any(String),
      evidence: [],
      thread_id: primary.id,
      message_id: expect.any(String),
    });
    expect(done.events).toContainEqual(expect.objectContaining({ op: "done", by: builder.id }));
    const resumed = llm.calls.find(
      (r) =>
        String(r.messages[0]?.content).startsWith("You are Builder") &&
        r.messages.some((m) => m.role === "user" && String(m.content).includes(revision)),
    );
    const received = resumed?.messages.map((m) => String(m.content)).join("\n") ?? "";
    // D-312: a turn reads a bounded excerpt that leads with the original request; the complete request is on the task.
    expect(received).toContain(original.slice(0, 600));
    expect(received).toContain("task_get request_page=0 reads the complete saved request");
    expect(received).toContain(summary);
    expect(received).toContain(revision);

    await page.locator(".chat__taskbtn").click();
    await expect(drawer.getByRole("heading", { name: "Resultado" })).toBeVisible();
    await expect(drawer.getByText(delivery, { exact: true })).toBeVisible();
    await expect(drawer.getByRole("tab", { name: "Comentarios anteriores" })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("task-session-result.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(drawer.getByText(delivery, { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath("task-session-result-phone.png") });
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});

test("task panel keeps project scope, editable summary, status and read-only legacy history", async ({ page }) => {
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("Ready.")) });
  try {
    await env.client.call("setup.finish", {});
    await env.client.call("agents.update", { agent: "superagent", name: "Roby" });
    await env.client.call("owner.set", { name: "Alex" });
    await env.client.call("agents.create", { slug: "andy", name: "Andy" });
    const register = async (name: string) => {
      const dir = path.join(env.home, name);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "AGENTS.md"), "# Project\n");
      return (await env.client.call("projects.register", { path: dir })).project;
    };
    const project = await register("northwind");
    const other = await register("globex");
    const builder = await env.client.call("agents.create", {
      project_id: project.id,
      slug: "builder",
      name: "Builder",
    });
    await env.client.call("agents.create", { project_id: other.id, slug: "other", name: "Other helper" });
    const created = await env.client.call("tasks.create", {
      title,
      description: Array.from({ length: 10 }, (_, i) => `Review step ${i + 1}`).join("\n"),
      project: project.id,
    });
    env.core.store.tasks.heard(created.id, [
      { text: "Earlier saved request without a source link.", at: created.activity_at, by: "superagent" },
    ]);
    const task = () => env.client.call("tasks.get", { task: created.id });
    const legacy = env.core.store.messages.add({
      thread_id: created.thread_id,
      author: { kind: "user" },
      parts: [{ type: "text", text: "Previous decision: keep the invoice checks separate." }],
    });
    await expect(env.client.call("tasks.comment", { task: created.id, text: "A new comment" })).rejects.toThrow(
      /read-only/,
    );
    await expect(env.client.call("tasks.tidy", { task: created.id, remove: [legacy.id] })).rejects.toThrow(/read-only/);
    await expect(env.client.call("threads.send", { thread: created.thread_id, text: "A new message" })).rejects.toThrow(
      /here to look at/,
    );
    expect((await task()).comments.map((m) => m.id)).toEqual([legacy.id]);
    const secondTitle = "Second Northwind task";
    await env.client.call("tasks.create", { title: secondTitle, description: "Second summary", project: project.id });

    await page.goto(env.core.url);
    await page.getByRole("button", { name: "Tareas", exact: true }).first().click();
    await openTaskList(page, "ideas");
    await page.getByText(title, { exact: true }).click();
    const drawer = page.getByRole("complementary", { name: title });
    await expect(drawer.getByText("Earlier saved request without a source link.", { exact: true })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Abrir mensaje original" })).toHaveCount(0);
    await expect(drawer.getByRole("alert")).toHaveCount(0);
    await drawer.getByText(/^Resumen de trabajo/).click();
    await drawer.getByRole("button", { name: "Editar la descripción" }).click();
    const description = drawer.getByRole("textbox", { name: "Resumen de trabajo" });
    expect((await description.boundingBox())?.height).toBeGreaterThanOrEqual(180);
    await expect
      .poll(async () => {
        const list = await page.locator(".tasks").boundingBox();
        const panel = await drawer.boundingBox();
        return list && panel ? list.x + list.width <= panel.x : false;
      })
      .toBe(true);
    const colorOf = (el: Element) => getComputedStyle(el).color;
    expect(await description.evaluate(colorOf)).toBe(await drawer.locator(".drawer__title").evaluate(colorOf));
    // Each column says what it means where it is picked.
    await drawer.getByRole("combobox", { name: "Columna", exact: true }).click();
    await expect(page.getByRole("option", { name: /^Para hacer/ })).toContainText("Decidida: es lo próximo a hacer.");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await drawer.getByText("Detalles", { exact: true }).click();
    await drawer.getByRole("combobox", { name: "Sombrero", exact: true }).click();
    await expect(page.getByRole("option")).toHaveText(["Nadie", /^Roby/, "Builder"]);
    await page.keyboard.press("Escape");
    // The history folds with its count; the old conversation, read-only, sits inside it.
    await drawer.getByText("Historial", { exact: true }).click();
    const oldChat = drawer.locator(".taskdetail__chat");
    await expect(oldChat).toContainText("Previous decision: keep the invoice checks separate.");
    await expect(oldChat.getByRole("textbox")).toHaveCount(0);
    await expect(oldChat.getByRole("button", { name: "Enviar", exact: true })).toHaveCount(0);
    await page.getByText(secondTitle, { exact: true }).click();
    const second = page.getByRole("complementary", { name: secondTitle });
    await second.getByText("Historial", { exact: true }).click();
    await expect(second.locator(".taskdetail__chat")).toHaveCount(0);
    await expect(second.locator(".taskhistory, .taskhistory__empty").first()).toBeVisible();
    await page.getByText(title, { exact: true }).click();
    await drawer.getByRole("button", { name: "Marcar como hecha", exact: true }).click();
    await expect.poll(async () => (await task()).task.state).toBe("done");
    await drawer.getByRole("button", { name: "Reabrir", exact: true }).click();
    await expect.poll(async () => (await task()).task.state).toBe("open");
    // Once an agent keeps it, it moves to the tasks and reads as its progress.
    await drawer.getByText("Detalles", { exact: true }).click();
    await drawer.getByRole("combobox", { name: "Sombrero", exact: true }).click();
    await page
      .getByRole("option")
      .filter({ hasText: /^Builder$/ })
      .click();
    await expect.poll(async () => (await task()).task.assignee).toBe(builder.id);
    await expect(drawer.getByRole("region", { name: "Progreso" })).toBeVisible();
    const work = (await task()).primary_session;
    if (!work) throw new Error("The assigned session is missing");
    // An assignment kickoff may automatically continue in the same session. Count the actual
    // owner-triggered starts, not the replies from their additional system turns.
    const kickoffs = async () => {
      const { runs, messages } = await env.client.call("threads.get", { thread: work.id });
      return messages.filter(
        (m) =>
          runs.some((run) => run.id === m.run_id && run.trigger === "user" && run.state === "completed") &&
          m.parts.some((p) => p.type === "text" && p.text === "Ready."),
      );
    };
    await env.settle(work.id);
    const beforeRelease = await kickoffs();
    expect(beforeRelease).toHaveLength(1);
    await env.client.call("tasks.update", { task: created.id, status: "todo", awaits_owner: true });
    await expect.poll(async () => (await task()).task.awaits_owner).toBe(true);
    await expect.poll(async () => (await task()).task.status).toBe("todo");
    await env.client.call("tasks.update", { task: created.id, status: "doing", awaits_owner: false });
    expect((await env.client.call("threads.get", { thread: created.thread_id })).runs).toHaveLength(0);
    await drawer.getByRole("button", { name: "Más", exact: true }).click();
    await page.getByRole("menuitem", { name: "Ver el trabajo", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "El trabajo", exact: true })).toContainText("Ready.");
    await page.evaluate((id) => {
      location.hash = `thread=${id}`;
    }, work.id);
    await expect(page.locator(".chat__header")).toContainText("Builder");
    await env.settle(work.id);
    const started = await kickoffs();
    expect(started).toHaveLength(2);
    expect(started[0]?.id).toBe(beforeRelease[0]?.id);
    await expect(page.locator(`[data-msg="${started[1]?.id}"]`)).toBeVisible();
    await page.locator(".chat__taskbtn").click();
    await expect(drawer).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
