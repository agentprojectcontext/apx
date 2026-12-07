import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, Part } from "@apx/protocol";
import { mailDisplayPage, mailMessagePage } from "./mail-display.ts";

const skills: Part = { type: "skills", engine: "", loaded: ["brief"], strong: [], hinted: [], scored: [] };
const message = (id: string, parts: Part[]): Message => ({
  id,
  thread_id: "home",
  seq: 1,
  author: { kind: "agent", id: "superagent" },
  run_id: id,
  parts,
  created_at: "2026-01-01T00:00:00Z",
});

test("only mail-origin quiet turns disappear, including stored skill suggestions and empty records", () => {
  const messages = [
    message("mail", [skills, { type: "text", text: "**SKIP**" }]),
    message("empty", []),
    message("routine", [{ type: "text", text: "SKIP" }]),
    message("user", [skills, { type: "text", text: "SKIP" }]),
    message("unknown", [{ type: "text", text: "SKIP" }]),
  ];
  const before = JSON.stringify(messages);
  const shown = mailDisplayPage(messages, (id) =>
    id === "mail" || id === "empty"
      ? { kind: "mail", count: 1 }
      : id === "routine"
        ? { kind: "routine", id: "routine", name: "Daily check" }
        : id === "user"
          ? { kind: "user" }
          : undefined,
  );
  assert.deepEqual(
    shown.map((m) => m.id),
    ["routine", "user", "unknown"],
  );
  assert.equal(JSON.stringify(messages), before, "projection never mutates the retained history");
});

test("important mail and actionable cards stay visible, without automatic skill suggestions", () => {
  const tool: Part = { type: "tool", call_id: "read", tool: "file_read", title: "Read a file", status: "ok" };
  const notice: Part = { type: "notice", level: "error", code: "run.failed", text: "The check failed." };
  const text: Part = { type: "text", text: "Acme is waiting for your signature today." };
  const messages = [
    message("alert", [skills, text]),
    message("action", [skills, tool, { type: "text", text: "SKIP" }]),
    message("error", [notice]),
  ];
  const shown = mailDisplayPage(messages, () => ({ kind: "mail", count: 1 }));
  assert.deepEqual(
    shown.map((m) => m.parts),
    [[text], [tool], [notice]],
  );
});

test("pages full of quiet mail cannot hide older answers or break the next-page cursor", () => {
  const raw = [
    message("first", [{ type: "text", text: "First answer" }]),
    message("second", [{ type: "text", text: "Second answer" }]),
    ...Array.from({ length: 8 }, (_, i) => message(`quiet-${i}`, [{ type: "text", text: "SKIP" }])),
    message("third", [{ type: "text", text: "Third answer" }]),
  ].map((m, i) => ({ ...m, seq: i + 1 }));
  const list = (limit: number, before = Number.POSITIVE_INFINITY) => raw.filter((m) => m.seq < before).slice(-limit);
  const origin = (id: string) =>
    id.startsWith("quiet-") ? { kind: "mail" as const, count: 1 } : { kind: "user" as const };
  const page = mailMessagePage(list, origin, 2);
  assert.deepEqual(
    page.messages.map((m) => m.id),
    ["second", "third"],
  );
  assert.equal(page.more, true);
  const older = mailMessagePage(list, origin, 2, page.messages[0]?.seq);
  assert.deepEqual(
    older.messages.map((m) => m.id),
    ["first"],
  );
  assert.equal(older.more, false);
  const quiet = raw.filter((m) => m.id.startsWith("quiet-"));
  let reads = 0;
  const quietOnly = mailMessagePage(
    (limit, before = Number.POSITIVE_INFINITY) => {
      reads++;
      return quiet.filter((m) => m.seq < before).slice(-limit);
    },
    origin,
    2,
  );
  assert.deepEqual(quietOnly, { messages: [], more: false });
  assert.ok(reads > 1, "an entirely quiet history is exhausted rather than leaving a dead-end cursor");
});

test("owner messages are never hidden and ordinary text does not need provenance reads", () => {
  const ordinary = message("answer", [{ type: "text", text: "The report is ready." }]);
  const owner = { ...message("owner", [{ type: "text", text: "SKIP" }]), author: { kind: "user" as const } };
  assert.deepEqual(
    mailDisplayPage([ordinary, owner], () => {
      throw new Error("unneeded read");
    }),
    [ordinary, owner],
  );
});
