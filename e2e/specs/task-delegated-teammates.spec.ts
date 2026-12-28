// A task's agent often works it in another chat of the task than its home: the teammates it asks from there are the
// task's, never rows of the Inbox, and a limit notice says they keep going in the same conversation.

import { soFar } from "../../apps/core/src/engine/so-far.ts";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

test("teammates asked from a task's working chat are the task's, and their limit notice stays in place", async ({
  page,
}) => {
  const env = await startCore({
    llm: scriptedLlm(async () => say("Done.")),
  });
  try {
    await env.client.call("setup.finish", {});
    const { store } = env.core;
    const agent = async (slug: string, name: string) =>
      (await env.client.call("agents.create", { slug, name })) as { id: string };
    const pia = await agent("pia", "Pia");
    const lorena = await agent("lorena", "Lorena");
    const fausto = await agent("fausto", "Fausto");
    const home = store.threads.create({ kind: "task", title: "Chat continuations", agent_ids: [pia.id] });
    const task = store.tasks.create({
      title: "Chat continuations",
      status: "doing",
      assignee: pia.id,
      thread_id: home.id,
      by: "owner",
    });
    const work = store.threads.create({
      kind: "loose",
      title: "Chat continuations",
      agent_ids: [pia.id],
      task_id: task.id,
    });
    store.messages.add({ thread_id: work.id, author: { kind: "user" }, parts: [{ type: "text", text: "Go on" }] });
    const ask = (who: { id: string }, title: string, session: string) =>
      store.threads.create({ kind: "a2a", title, agent_ids: [who.id], parent_id: work.id, session });
    ask(lorena, "Pia → Lorena: Design the chat continuations", "chat-continuations-design");
    const build = ask(fausto, "Pia → Fausto: Build the chat continuations", "chat-continuations-build");
    store.messages.add({
      thread_id: work.id,
      author: { kind: "system" },
      parts: [
        {
          type: "notice",
          level: "info",
          code: "delegation.limit",
          text: "Fausto hit the step limit.",
          vars: {
            variant: "continuedSteps",
            who: "Fausto",
            task: "Build the chat continuations",
            caller: "Pia",
            sofar: soFar(
              "**Avance**\n- Armé la lista de continuaciones y el botón para seguir.\n- Falta conectar el envío con el núcleo y probarlo en el teléfono, que lleva un rato más de trabajo.",
            ),
            subthread: build.id,
          },
        },
      ],
    });

    const detail = await env.client.call("tasks.get", { task: task.id });
    expect(detail.primary_session?.id).toBe(work.id);
    expect(detail.sessions.map((session) => session.id)).toEqual([work.id]);
    expect(detail.consults.map((consult) => consult.agent_ids[0]).sort()).toEqual([fausto.id, lorena.id].sort());
    expect(detail.comments).toEqual([]);

    store.threads.create({ kind: "loose", title: "Planning", agent_ids: ["superagent"] });
    await page.goto(`${env.core.url}/#thread=${work.id}`);
    const notice = page.locator(".noticeline").filter({ hasText: "Fausto" });
    await expect(notice).toContainText("sigue en la misma conversación");
    await expect(notice).not.toContainText("chat-continuations-build");
    await expect(notice).not.toContainText("**");

    // Neither the working chat nor what it asked is a row of the Inbox, even with one of them open.
    // The working chat is the task's, which the Inbox has in Tasks.
    const list = page.locator(".inbox__list");
    await page
      .getByRole("region", { name: "Inbox" })
      .getByRole("radio", { name: /^Chats/ })
      .click();
    await expect(list).toContainText("Planning");
    await expect(list).not.toContainText("hat continuations");
    await page.evaluate((id) => {
      location.hash = `thread=${id}`;
    }, build.id);
    await expect(page.locator(".chat__header")).toContainText("Fausto");
    // It turns to Tasks, where the task is one row and that chat none.
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list).toContainText("Chat continuations");
    await expect(list).not.toContainText("Fausto");
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
