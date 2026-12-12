import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { discordAnnouncement } from "./release-announcement-policy.ts";

test("only the opted-out exact tag suppresses Discord, including announcement-only retries", () => {
  assert.equal(discordAnnouncement("v2.20.0"), false);
  assert.equal(discordAnnouncement("v2.20.1"), true);
  assert.equal(discordAnnouncement("v2.21.0"), true);
  assert.equal(discordAnnouncement("v2.19.1"), true);
  assert.equal(discordAnnouncement("v2.20.0", []), true);
});

test("invalid target tags and wildcard exclusions fail closed", () => {
  assert.throws(() => discordAnnouncement(""), /exact v2 release tag/);
  assert.throws(() => discordAnnouncement("v2.20.0-extra"), /exact v2 release tag/);
  assert.throws(() => discordAnnouncement("v2.20.0", ["v2.*"]), /exact v2 release tags/);
});

test("the actual sender exits before reading a release or contacting a webhook for the excluded tag", () => {
  const result = spawnSync(process.execPath, [new URL("./discord-release.ts", import.meta.url).pathname], {
    env: { ...process.env, TAG: "v2.20.0", WEBHOOK: "https://discord.com/api/webhooks/test" },
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /v2\.20\.0: skipped by exact-tag policy/);
  assert.equal(result.stdout.includes("announced"), false);
});
