import assert from "node:assert/strict";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { createStore } from "../domain/store.ts";
import { tempDir } from "../testkit/platform.ts";
import { createNoticePush } from "./notice-push.ts";
import { noticeTaskFailure } from "./task-failure.ts";

for (const language of ["en", "es"] as const)
  test(`a task's ${language} push contains no raw error or notice fallback`, async () => {
    await using home = tempDir("apx-failure-privacy-");
    const bus = createBus();
    const db = openDb(home.path);
    const store = createStore(db, bus);
    const sent: string[] = [];
    const pusher = createNoticePush({
      store,
      bus,
      now: () => new Date(2026, 9, 27, 15, 0),
      push: async (_target, message) => {
        sent.push(JSON.stringify(message));
        return true;
      },
    });
    try {
      store.settings.set("owner_language", language);
      const { device } = store.devices.create("Phone", "android");
      store.devices.setPush(device.id, { kind: "expo", token: "ExponentPushToken[fixture]" });
      const taskThread = store.threads.create({ kind: "task", title: "Validate", agent_ids: [] });
      const task = store.tasks.create({
        title: "Validate",
        thread_id: taskThread.id,
        assignee: "worker",
        by: "owner",
        status: "doing",
      });
      const thread = store.threads.create({
        kind: "loose",
        title: "Validate",
        task_id: task.id,
        agent_ids: ["worker"],
      });
      for (const withNotice of [false, true]) {
        const diagnostic = "private-diagnostic: token=fixture-private-value";
        let run = store.runs.create({
          thread_id: thread.id,
          agent_id: "worker",
          trigger: "user",
          input: { origin: { kind: "user" }, text: "Validate" },
          deadline_at: "2099-01-01T00:00:00Z",
        });
        if (withNotice) {
          const message = store.messages.add({
            thread_id: thread.id,
            author: { kind: "agent", id: "worker" },
            parts: [{ type: "notice", code: "engine.failure", level: "error", text: diagnostic }],
          });
          run = store.runs.patch(run, { message_id: message.id });
        }
        run = store.runs.setState(run, "failed", diagnostic);
        assert.equal(noticeTaskFailure(store, run), true);
        assert.equal(store.runs.get(run.id)?.error, diagnostic, "the diagnostic remains inspectable inside APX");
        const notification = store.notifications
          .list({ unreadOnly: true, limit: 10 })
          .find((n) => n.ref === `work:${task.id}`);
        assert.ok(notification?.body);
        assert.ok(
          !notification.body.includes("private-diagnostic") && !notification.body.includes("fixture-private-value"),
        );
      }
      assert.ok(sent.length > 0);
      assert.ok(
        sent.every((body) => !body.includes("private-diagnostic") && !body.includes("fixture-private-value")),
        "neither error fallback nor untranslated notice text reaches the push transport",
      );
    } finally {
      pusher.stop();
      db.close();
    }
  });
