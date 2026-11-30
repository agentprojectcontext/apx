import assert from "node:assert/strict";
import { test } from "node:test";
import type { Admit } from "../engine/engine.ts";
import { mailCheck } from "../engine/mail-check.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { gmailApi } from "./gmail.ts";
import { setup } from "./google-testkit.ts";

async function arrivalsFixture() {
  const env = setup();
  await env.g.finish("good-code", env.start("gmail").searchParams.get("state") ?? "");
  let failure = 404;
  let historyFailure = 0;
  let validMissing = false;
  env.fake.respond((url) => {
    if (url.pathname.endsWith("/history")) {
      if (historyFailure) return errorResponse(historyFailure);
      if (url.searchParams.get("startHistoryId") === "12") return { historyId: "12" };
      return {
        historyId: "12",
        history: [
          { messagesAdded: [{ message: { id: "gone" } }, { message: { id: "valid" } }, { message: { id: "valid" } }] },
        ],
      };
    }
    if (url.pathname.endsWith("/messages/gone") && failure) return errorResponse(failure);
    if (url.pathname.endsWith("/messages/valid") && validMissing) return errorResponse(404);
    return {
      id: url.pathname.split("/").at(-1),
      labelIds: ["INBOX"],
      payload: { headers: [{ name: "Subject", value: "Acme update" }] },
    };
  });
  return {
    api: gmailApi(env.g),
    fake: env.fake,
    removeValid: () => {
      validMissing = true;
    },
    failMessage: (status: number) => {
      failure = status;
    },
    failHistory: (status: number) => {
      historyFailure = status;
    },
  };
}

function errorResponse(status: number) {
  return new Response(JSON.stringify({ error: { message: "Requested entity was not found." } }), { status });
}

test("a vanished message does not discard valid arrivals or stall the history cursor", async () => {
  const { api, fake } = await arrivalsFixture();
  const got = await api.arrived("10");
  assert.equal(got?.next, "12");
  assert.deepEqual(
    got?.mail.map((m) => m.id),
    ["valid"],
  );
  assert.equal(fake.seen.filter((s) => new URL(s.url).pathname.endsWith("/messages/valid")).length, 1);
});

test("an entirely deleted batch still advances with no mail to announce", async () => {
  const fixture = await arrivalsFixture();
  fixture.removeValid();
  assert.deepEqual(await fixture.api.arrived("10"), { next: "12", mail: [] });
});

for (const status of [403, 429, 500]) {
  test(`message HTTP ${status} is retried, even when its text says not found`, async () => {
    const fixture = await arrivalsFixture();
    fixture.failMessage(status);
    await assert.rejects(fixture.api.arrived("10"));
    fixture.failMessage(0);
    assert.deepEqual(
      (await fixture.api.arrived("10"))?.mail.map((m) => m.id),
      ["gone", "valid"],
    );
  });
}

test("mail-check keeps its cursor on transient failure, then delivers valid mail once beside a missing message", async () => {
  const llm = scriptedLlm(() => say("Acme update received."));
  const env = await startCore({ llm });
  try {
    const fixture = await arrivalsFixture();
    const store = env.core.store;
    store.settings.write("mail_check", { enabled: true, every_min: 5, important_only: false });
    store.settings.set("mail_seen", "10");
    const admitted: Admit[] = [];
    const check = mailCheck({
      store,
      source: { ...fixture.api, readable: () => true },
      admit: (a) => {
        admitted.push(a);
        return env.core.engine.admit(a);
      },
    });
    fixture.failMessage(500);
    await assert.rejects(async () => check.run(new Date("2026-05-04T12:00:00Z")));
    assert.equal(store.settings.get("mail_seen"), "10");
    assert.equal(admitted.length, 0);
    fixture.failMessage(404);
    await check.run(new Date("2026-05-04T12:05:00Z"));
    assert.equal(store.settings.get("mail_seen"), "12");
    assert.equal(admitted.length, 1);
    assert.deepEqual(admitted[0]?.origin, { kind: "mail", count: 1 });
    assert.match(admitted[0]?.text ?? "", /"id":"valid"/);
    assert.doesNotMatch(admitted[0]?.text ?? "", /"id":"gone"/);
    await check.run(new Date("2026-05-04T12:10:00Z"));
    assert.equal(admitted.length, 1);
    await env.settle("home");
    assert.equal(llm.calls.length, 1);
    const messages = store.messages.list("home");
    assert.ok(
      messages.some(
        (m) =>
          m.author.kind === "agent" && m.parts.some((p) => p.type === "text" && p.text === "Acme update received."),
      ),
    );
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("only a history HTTP 404 expires the cursor, not remote error text", async () => {
  const fixture = await arrivalsFixture();
  fixture.failHistory(404);
  assert.equal(await fixture.api.arrived("10"), undefined);
  fixture.failHistory(500);
  await assert.rejects(fixture.api.arrived("10"));
});
