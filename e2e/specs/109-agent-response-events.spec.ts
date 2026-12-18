import { callTool, say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { waitFor } from "../../apps/core/src/testkit/platform.ts";
import { expect, test } from "./kit.ts";

async function taskSession(env: Awaited<ReturnType<typeof startCore>>, task: string) {
  await waitFor(() => !!env.core.store.threads.byTask(task)[0], "the assigned session exists");
  const session = (await env.client.call("tasks.get", { task })).primary_session;
  if (!session) throw new Error("The assigned session is missing");
  await env.settle(session.id);
  return session;
}

test("a task consult shows as one closed row where it was asked, survives reload and does not turn the chat into a group", async ({
  page,
}) => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const env = await startCore({
    port: 0,
    llm: scriptedLlm(async (_req, { system, said, afterTool }) => {
      if (system.startsWith("You are Helper")) {
        await held;
        return say("Consult evidence: tests passed.");
      }
      if (!afterTool && said === "Ask Helper for a review")
        return callTool("consult", "delegate", { agent: "helper", task: "check the tests", wait_s: 45 });
      return say(afterTool ? "Holder consolidated the report." : "Ready to review.");
    }),
  });
  try {
    await env.client.call("setup.finish", {});
    await env.client.call("agents.update", { agent: "superagent", name: "Holder" });
    const helper = await env.client.call("agents.create", { slug: "helper", name: "Helper" });
    const created = await env.client.call("tasks.create", {
      title: "Check the launch",
      description: "Verify launch readiness.",
      assignee: "superagent",
    });
    const chat = await taskSession(env, created.id);
    await page.goto(`${env.core.url}/#thread=${chat.id}`);
    await env.client.call("threads.send", { thread: chat.id, text: "Ask Helper for a review" });
    // The question shows where it was asked, while the helper works on it.
    const event = page.locator(".transcript .apx-subthread");
    await expect(event).toHaveCount(1);
    await expect(event).toContainText("Holder → Helper");
    // The row already names who was asked, separately from the request.
    await expect(event).toContainText("check the tests");
    await expect(event).not.toContainText("@helper");
    await expect(page.locator(".transcript__agent-event")).toHaveCount(0);
    await expect(event).toContainText("Trabajando");
    release();
    await expect(page.locator(".transcript")).toContainText("Holder consolidated the report.");
    await expect(event).toHaveCount(1);
    await expect(event).toContainText("Listo");
    await expect(page.locator(".transcript .turn__agentbtn")).toHaveCount(0);
    // Its row stays closed, and the answer handed to the holder is no second box under it: the row unfolds it.
    await expect(page.getByText("Consult evidence: tests passed.", { exact: false })).toHaveCount(0);
    await expect(page.locator(".transcript__agent-event, .transcript__answered")).toHaveCount(0);
    await page.reload();
    await expect(event).toHaveCount(1);
    await expect(event).toContainText("Holder → Helper");
    await expect(event).toContainText("Listo");
    const loaded = await env.client.call("threads.get", { thread: chat.id });
    expect(loaded.thread.agent_ids).toEqual(["superagent"]);
    const response = loaded.messages.flatMap((m) => m.parts.filter((p) => p.type === "subthread"))[0];
    expect((await env.client.call("tasks.get", { task: created.id })).comments).toEqual([]);
    const row = event.getByRole("button", { name: /Holder → Helper/ });
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(event).toContainText("Consult evidence: tests passed.");
    await event.getByRole("button", { name: "Abrir el chat de Helper" }).click();
    await expect(page).toHaveURL(/panel=agents/);
    await expect(page.getByRole("complementary", { name: "Panel lateral" })).toContainText(
      "Consult evidence: tests passed.",
    );
    expect(response?.thread_id).toBe(env.core.store.threads.children(chat.id)[0]);

    // Legacy/proactive messages have no trustworthy response link; other agents stay distinct events.
    const other = await env.client.call("agents.create", { slug: "other", name: "Other helper" });
    for (const id of [helper.id, other.id])
      env.core.store.messages.add({
        thread_id: chat.id,
        author: { kind: "agent", id },
        parts: [{ type: "text", text: `Historical message ${id}` }],
      });
    await page.goto(`${env.core.url}/#thread=${chat.id}`);
    await expect(page.locator(".transcript__agent-event")).toHaveCount(2);
    await expect(page.locator(".transcript__agent-event > summary", { hasText: "Mensaje de Helper" })).toHaveCount(1);
    await expect(
      page.locator(".transcript__agent-event > summary", { hasText: "Mensaje de Other helper" }),
    ).toHaveCount(1);
    await expect(page.locator(".transcript .apx-subthread")).toHaveCount(1);

    for (const kind of ["group", "a2a", "task", "channel"] as const) {
      const group = env.core.store.threads.create({
        kind,
        title: `Team ${kind}`,
        agent_ids: ["superagent", helper.id],
        ...(kind === "a2a" ? { parent_id: chat.id } : {}),
      });
      for (const id of ["superagent", helper.id])
        env.core.store.messages.add({
          thread_id: group.id,
          author: { kind: "agent", id },
          parts: [{ type: "text", text: `Participant ${id}` }],
        });
      await page.goto(`${env.core.url}/#thread=${group.id}`);
      await expect(page.locator(".transcript__agent-event")).toHaveCount(0);
      await expect(page.locator(".transcript .turn__agentbtn")).toHaveCount(2);
    }
    await waitFor(() => env.core.store.runs.list(chat.id).every((r) => r.ended_at), "the holder finished");
  } finally {
    release();
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});

for (const outcome of ["empty", "failed", "step_limit"] as const) {
  test(`a ${outcome} consult keeps its outcome from the core through reload`, async ({ page }) => {
    const env = await startCore({
      port: 0,
      llm: scriptedLlm((req, { system, said, afterTool }) => {
        if (system.startsWith("You are Helper")) {
          if (outcome === "failed") throw new Error("Consult unavailable");
          if (outcome === "step_limit")
            return req.tools.length
              ? callTool(`search${req.messages.length}`, "memory_search", {
                  query: `Review change ${req.messages.length}`,
                })
              : say("Progress before the step limit.");
          return say("");
        }
        if (!afterTool && said === "Ask Helper to check the outcome")
          return callTool("consult", "delegate", { agent: "helper", task: "check the change", wait_s: 5 });
        return say("Holder received the outcome.");
      }),
    });
    try {
      await env.client.call("setup.finish", {});
      await env.client.call("agents.create", { slug: "helper", name: "Helper" });
      const created = await env.client.call("tasks.create", {
        title: "Check the outcome",
        description: "Record the review outcome.",
        assignee: "superagent",
      });
      const chat = await taskSession(env, created.id);
      await page.goto(`${env.core.url}/#thread=${chat.id}`);
      await env.client.call("threads.send", { thread: chat.id, text: "Ask Helper to check the outcome" });
      const event = page.locator(".transcript .apx-subthread");
      const status = outcome === "empty" ? "Terminó sin respuesta" : outcome === "failed" ? "Falló" : "Sin pasos";
      await expect(event).toContainText("Roby → Helper");
      await expect(event).toContainText(status);
      await expect(page.locator(".transcript__agent-event")).toHaveCount(0);
      await page.reload();
      await expect(event).toContainText(status);
      const loaded = await env.client.call("threads.get", { thread: chat.id });
      const response = loaded.messages.flatMap((m) => m.parts.filter((p) => p.type === "subthread"))[0];
      expect(response?.thread_id).toBe(env.core.store.threads.children(chat.id)[0]);
      if (outcome === "empty") expect(response?.issue).toBe("no_answer");
      else expect(response?.end_reason).toBe(outcome);
      await page.goto(`${env.core.url}/#thread=${chat.id}`);
      const card = page.locator(".transcript .apx-subthread");
      await expect(card).toContainText(status);
      await expect(card).toContainText("Roby → Helper");
      await env.settle(chat.id);
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}
