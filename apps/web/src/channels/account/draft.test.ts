import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelDraft } from "../../data/channels.ts";
import { drafted, keptAfter, withEdit } from "./draft.ts";

test("a save clears only what it sent: a name typed while it was on its way stays unsaved", () => {
  const sent = { label: "Personal", concurrency: "queue" as const };
  // The owner typed another name before the save came back; the other edit is the one that went out.
  const now = { ...sent, label: "WhatsApp" };
  assert.deepEqual(keptAfter(now, sent), { label: "WhatsApp" });
  assert.deepEqual(keptAfter(sent, sent), {});
});

const base = { contacts: { notes: true, requests: false } } as unknown as ChannelDraft;

test("a right taken away while the settings were open is not given back by saving another", () => {
  const edits = withEdit({}, { contacts: { notes: true, requests: true } }, base);
  assert.deepEqual(edits, { contacts: { requests: true } });
  const since = { contacts: { notes: false, requests: false } } as unknown as ChannelDraft;
  assert.deepEqual(drafted(since, edits).contacts, { notes: false, requests: true });
});

test("a right turned off and on again is no edit, and one left unsaid goes", () => {
  const off = withEdit({}, { contacts: { notes: false, requests: false } }, base);
  assert.deepEqual(off, { contacts: { notes: false } });
  assert.deepEqual(withEdit(off, { contacts: { notes: true, requests: false } }, base), {});
  const always = { contacts: { any_hour: true, notes: true } } as unknown as ChannelDraft;
  const unsaid = withEdit({ label: "Acme" }, { contacts: { notes: true } }, always);
  assert.deepEqual(drafted(always, unsaid).contacts, { notes: true });
  assert.equal(unsaid.label, "Acme");
});
