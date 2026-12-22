import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SLIDES, seenBefore, slidesToShow, WELCOME_SLIDES } from "./welcomeFilm.ts";

const keys = (version: string, seen: readonly string[]) => slidesToShow(version, seen).map((s) => s.key);

test("the phone release shows calls, errands and wake clips in order to an updating device", () => {
  const previous = WELCOME_SLIDES.filter((s) => s.since !== "2.18.1").map((s) => s.key);
  assert.deepEqual(keys("2.18.1", previous), ["phone-calls", "errands-on-the-way", "wake-by-voice"]);
  assert.deepEqual(keys("2.18.1", ALL_SLIDES), []);
});

test("Astra leads an update from 2.19.1 and is not replayed after being seen", () => {
  const previous = ALL_SLIDES.filter((key) => key !== "gpt-6-3-astra");
  assert.deepEqual(keys("2.20.0", previous), ["gpt-6-3-astra"]);
  assert.equal(keys("2.20.0", [])[0], "gpt-6-3-astra");
  assert.deepEqual(keys("2.20.1", [...previous, "gpt-6-3-astra"]), []);
  assert.equal(WELCOME_SLIDES.find((slide) => slide.key === "gpt-6-3-astra")?.since, "2.20.0");
});

test("Helium leads the patch update and does not replay earlier slides or appear before it ships", () => {
  const previous = ALL_SLIDES.filter((key) => key !== "gemini-helium");
  assert.deepEqual(keys("2.20.3", previous), []);
  assert.deepEqual(keys("2.20.4", previous), ["gemini-helium"]);
  assert.equal(keys("2.20.4", [])[0], "gemini-helium");
  assert.deepEqual(keys("2.20.4", ALL_SLIDES), []);
  assert.deepEqual(keys("2.22.0", previous), []);
});

test("a slide stops showing two minor releases after the one it shipped in", () => {
  const lastTwo = WELCOME_SLIDES.filter((s) => /^2\.1[56]\./.test(s.since)).map((s) => s.key);
  assert.ok(keys("2.15.3", []).includes("sidebar"));
  assert.deepEqual(keys("2.16.0", []), lastTwo);
  assert.deepEqual(keys("3.0.0", []), []);
});

test("a build that is not a release shows every slide not seen", () => {
  assert.deepEqual(keys("0.0.0", []), [...ALL_SLIDES]);
  assert.deepEqual(keys("2.14.3-dev.4+abc1234", [WELCOME_SLIDES[0].key]), ALL_SLIDES.slice(1));
});

test("a device that closed the single-film welcome of 2.14.3 is shown only what came after it", () => {
  assert.deepEqual(keys("2.15.0", seenBefore("whats-new-2.14.3")), [
    "voice",
    "calls",
    "call-work",
    "call-chats",
    "groups",
    "group-answers",
    "group-card",
  ]);
  assert.deepEqual(seenBefore("whats-new-2.14"), []);
  assert.deepEqual(seenBefore(true), []);
});
