import assert from "node:assert/strict";
import { test } from "node:test";
import {
  noticeConfig,
  noticeDraft,
  noticesChanged,
  noticeValid,
  secretWrites,
  settingChanges,
} from "./extensionDraft.ts";

const saved = {
  enabled: true,
  thread: "home",
  quiet_start: 0,
  quiet_end: 0,
  time_zone: "America/Argentina/Buenos_Aires",
};

test("saved notices round-trip unchanged, so opening the dialog never counts as a change", () => {
  const draft = noticeDraft(saved, "UTC");
  assert.deepEqual(noticeConfig(draft), saved);
  assert.equal(noticesChanged(draft, draft), false);
  const quiet = { ...saved, quiet_start: 1320, quiet_end: 480 };
  assert.deepEqual(noticeConfig(noticeDraft(quiet, "UTC")), quiet);
});

test("no saved notices start off, sent home, in the computer's zone", () => {
  assert.deepEqual(noticeConfig(noticeDraft(null, "Europe/Madrid")), {
    enabled: false,
    thread: "home",
    quiet_start: 0,
    quiet_end: 0,
    time_zone: "Europe/Madrid",
  });
});

test("a notice change is one the saved settings would differ by", () => {
  const before = noticeDraft(saved, "UTC");
  assert.equal(noticesChanged({ ...before, enabled: false }, before), true);
  assert.equal(noticesChanged({ ...before, quiet: true }, before), true);
  // Quiet hours typed while they are off are not sent, so they are no change.
  assert.equal(noticesChanged({ ...before, start: "23:00" }, before), false);
  assert.equal(noticesChanged(undefined, before), false);
});

test("quiet hours need both ends and a zone", () => {
  const d = { ...noticeDraft(saved, "UTC"), quiet: true };
  assert.equal(noticeValid(d), true);
  assert.equal(noticeValid({ ...d, end: "" }), false);
  assert.equal(noticeValid({ ...d, zone: " " }), false);
  assert.equal(noticeValid({ ...d, enabled: false, end: "" }), true);
});

test("keys: typed ones are written, cleared ones removed, empty fields left as they are", () => {
  assert.deepEqual(secretWrites({ email: "user@example.com", password: null, token: "" }), [
    ["email", "user@example.com"],
    ["password", null],
  ]);
});

test("options count as changed only when they differ from what is saved", () => {
  const settings = [
    { name: "controls", value: false },
    { name: "region", value: "eu" },
  ];
  assert.deepEqual([...settingChanges(settings, { controls: false, region: "us" })], ["region"]);
  assert.equal(settingChanges(settings, {}).size, 0);
});
