import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SLIDES, slidesToShow, WELCOME_SLIDES } from "./welcomeFilm.ts";

const keys = (version: string, seen: readonly string[]) => slidesToShow(version, seen).map((s) => s.key);
const shippedIn = (release: string) => WELCOME_SLIDES.filter((s) => s.since === release).map((s) => s.key);

test("an update to 2.21.0 opens with the hats and shows what it brought, once", () => {
  assert.equal(keys("2.21.0", [])[0], "hats");
  assert.deepEqual(keys("2.21.0", []), shippedIn("2.21.0"));
  assert.deepEqual(keys("2.21.0", ALL_SLIDES), []);
  assert.deepEqual(keys("2.21.1", ["hats"]), shippedIn("2.21.0").slice(1));
});

test("what a device saw in earlier releases hides nothing new", () => {
  assert.deepEqual(keys("2.21.0", ["gemini-helium", "channels", "phone-calls"]), shippedIn("2.21.0"));
});

test("a slide does not show before its release and stops two minor releases after it", () => {
  const first = new Set(shippedIn("2.21.0"));
  assert.deepEqual(keys("2.20.4", []), []);
  assert.ok(keys("2.22.3", []).some((k) => first.has(k as never)));
  assert.ok(!keys("2.23.0", []).some((k) => first.has(k as never)));
  assert.deepEqual(keys("3.0.0", []), []);
});

test("a build that is not a release shows every slide not seen", () => {
  assert.deepEqual(keys("0.0.0", []), [...ALL_SLIDES]);
  assert.deepEqual(keys("2.20.4-dev.4+abc1234", [WELCOME_SLIDES[0].key]), ALL_SLIDES.slice(1));
});
