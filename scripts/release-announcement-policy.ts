import { appendFileSync } from "node:fs";
import policy from "./release-announcements.json" with { type: "json" };

export function discordAnnouncement(tag: string, skipTags: string[] = policy.skipDiscordTags): boolean {
  if (!/^v2\.\d+\.\d+$/.test(tag)) throw new Error("An exact v2 release tag is required");
  if (skipTags.some((value) => !/^v2\.\d+\.\d+$/.test(value)))
    throw new Error("Discord exclusions must be exact v2 release tags");
  return !skipTags.includes(tag);
}

if (import.meta.main) {
  const tag = process.env.TAG ?? "";
  const send = discordAnnouncement(tag);
  const message = `Discord announcement for ${tag}: ${send ? "enabled" : "skipped by exact-tag policy"}`;
  console.log(message);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `send=${send}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
}
