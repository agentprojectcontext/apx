import assert from "node:assert/strict";
import { test } from "node:test";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { offersIn } from "../domain/work-offers.ts";
import { hatsProject } from "./hats.test-support.ts";

// Read the card the agent actually left rather than constructing an answer from its request.
test("an offered session wears its own hat on the first turn, or the owner's replacement", async () => {
  const h = await hatsProject();
  try {
    await h.apply();
    for (const [i, hat] of [undefined, h.reviewer, null].entries()) {
      const title = `Proofread section ${i}`;
      h.llm.next = {
        name: "start_session",
        args: { owner: true, project: h.project, agent: "writer", task: "Check the spelling.", title },
      };
      await h.send(HOME_THREAD_ID, `Review section ${i}`);
      const offer = offersIn(h.store, HOME_THREAD_ID).find((o) => o.part.title === title);
      assert.ok(offer);
      assert.equal(offer.part.hat, h.writer);
      assert.equal(offer.part.brief, "Check the spelling.");
      const start = {
        thread: HOME_THREAD_ID,
        message: offer.message.id,
        offer: offer.part.offer_id,
        choice: "start" as const,
      };
      await assert.rejects(h.call("offers.answer", { ...start, hat: h.lead }), /choose a hat/);
      assert.equal(h.store.threads.list({}).filter((t) => t.title === title).length, 0);
      const { thread } = await h.call("offers.answer", { ...start, hat });
      assert.ok(thread);
      await h.env.settle(thread);
      assert.equal(h.store.threads.context(thread).hat, hat === undefined ? h.writer : (hat ?? undefined));
      assert.equal((await h.call("offers.answer", start)).thread, thread);
      assert.equal(h.store.threads.context(HOME_THREAD_ID).hat, undefined);
    }
  } finally {
    await h.close();
  }
});

test("a task card keeps, changes or removes the hat when it starts", async () => {
  const h = await hatsProject();
  try {
    await h.apply();
    const thread = await h.chat();
    for (const [i, hat] of [undefined, h.reviewer, null].entries()) {
      const title = `Check paragraph ${i}`;
      h.llm.next = {
        name: "task_create",
        args: {
          title,
          project: h.project,
          assignee: "writer",
          description: "Review this paragraph.",
          propose: true,
          proposal_intent: "work",
        },
      };
      await h.send(thread, `Review paragraph ${i}`);
      const task = h.store.tasks.list({ limit: 100 }).find((t) => t.title === title);
      assert.ok(task?.proposed);
      assert.equal(task.hat, h.writer);
      const message = h.store.messages
        .withPart(thread, "task")
        .find((m) => m.parts.some((p) => p.type === "task" && p.task_id === task.id));
      assert.ok(message);
      const start = {
        thread,
        message: message.id,
        offer: task.id,
        proposal_updated_at: task.updated_at,
        assignee: h.lead,
        choice: "start" as const,
      };
      await assert.rejects(h.call("offers.answer", { ...start, hat: h.lead }), /choose a hat/);
      await h.call("offers.answer", { ...start, hat });
      const session = h.store.threads.byTask(task.id).at(-1);
      assert.ok(session);
      await h.env.settle(session.id);
      const expected = hat === undefined ? h.writer : (hat ?? undefined);
      assert.equal(h.store.tasks.get(task.id)?.hat, expected);
      assert.equal(h.store.threads.context(session.id).hat, expected);
      assert.equal(h.store.threads.context(thread).hat, undefined);
    }
  } finally {
    await h.close();
  }
});
