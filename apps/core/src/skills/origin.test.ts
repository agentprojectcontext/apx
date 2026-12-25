import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { type GitRunner, importSkills } from "./import.ts";
import { repoPage, skillOrigin } from "./origin.ts";
import type { Skill } from "./skills.ts";

const write = (dir: string, extra = "") => {
  fs.mkdirSync(dir, { recursive: true });
  const name = path.basename(dir);
  fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${name}.\n${extra}---\n\nHow.\n`);
  return dir;
};
const at = (dir: string, copies: Skill["copies"] = []): Skill => ({
  name: path.basename(dir),
  description: "",
  scope: "global",
  dir,
  source: "owner",
  own: true,
  copies,
});

test("a repository's page carries no user, token or query, and names the folder", () => {
  const page = "https://github.com/acme/skills";
  assert.equal(repoPage("https://github.com/acme/skills.git"), page);
  assert.equal(repoPage("https://someone:t0ken@github.com/acme/skills.git"), page);
  assert.equal(repoPage("git@github.com:acme/skills.git", undefined, "skills/pdf"), `${page}/tree/HEAD/skills/pdf`);
  assert.equal(repoPage("ssh://git@github.com/acme/skills", "dev", "."), `${page}/tree/dev`);
  assert.equal(
    repoPage("https://me:t0ken@git.example.com/acme/skills.git?key=1", undefined, "pdf"),
    "https://git.example.com/acme/skills",
  );
  for (const no of ["/srv/skills", "file:///srv/skills", "http://example.com/x", "git@example.com:acme/x"])
    assert.equal(repoPage(no), undefined);
});

test("an imported skill remembers its repository; imported again from a plain folder, it no longer claims it", async () => {
  const work = tempDir("apx-origin-").path;
  const remote = path.join(work, "remote");
  write(path.join(remote, "skills", "pdf"));
  const git: GitRunner = async (args) => {
    if (!args.includes("clone")) return { code: 1, out: "" };
    fs.cpSync(remote, args.at(-1) as string, { recursive: true });
    return { code: 0, out: "" };
  };
  const target = { dir: path.join(work, "home", "skills") };
  const pdf = at(path.join(target.dir, "pdf"));
  const url = "https://github.com/acme/skills/tree/main";
  await importSkills({ kind: "repo", url }, target, { pick: ["skills/pdf"], replace: false }, git);
  assert.deepEqual(skillOrigin(pdf, work), { url: `${url}/skills/pdf`, label: "acme/skills" });

  await importSkills(
    { kind: "folder", path: path.join(remote, "skills", "pdf") },
    target,
    { pick: ["."], replace: true },
    git,
  );
  assert.equal(skillOrigin(pdf, work), undefined);
});

test("a folder taken from a clone came from that repository; one only lying inside it did not", async () => {
  const work = tempDir("apx-origin-clone-").path;
  const clone = path.join(work, "clone");
  const kept = write(path.join(clone, "skills", "kept"));
  const git = (...args: string[]) => execFileSync("git", ["-C", clone, ...args], { stdio: "pipe" });
  git("init", "-q");
  git("remote", "add", "origin", "git@github.com:acme/skills.git");
  git("add", ".");
  const loose = write(path.join(clone, "skills", "loose"));
  const target = { dir: path.join(work, "home", "skills") };
  for (const dir of [kept, loose])
    await importSkills({ kind: "folder", path: dir }, target, { pick: ["."], replace: false });
  assert.equal(
    skillOrigin(at(path.join(target.dir, "kept")), work)?.url,
    "https://github.com/acme/skills/tree/HEAD/skills/kept",
  );
  assert.equal(skillOrigin(at(path.join(target.dir, "loose")), work), undefined);
});

test("the installer's list counts for its own folder and an identical copy, not for a namesake; then the skill's text", () => {
  const home = tempDir("apx-origin-lock-").path;
  const agents = write(path.join(home, ".agents", "skills", "deck"));
  const mine = write(path.join(home, "apx", "skills", "deck"));
  fs.writeFileSync(
    path.join(home, ".agents", ".skill-lock.json"),
    JSON.stringify({
      skills: { deck: { sourceUrl: "https://github.com/northwind/kit.git", skillPath: "skills/deck/SKILL.md" } },
    }),
  );
  const copy = { source: "agents" as const, scope: "global" as const, dir: agents };
  const url = "https://github.com/northwind/kit/tree/HEAD/skills/deck";
  assert.equal(skillOrigin(at(agents), home)?.url, url);
  assert.equal(skillOrigin(at(mine, [{ ...copy, same: true }]), home)?.url, url);
  assert.equal(skillOrigin(at(mine, [{ ...copy, same: false }]), home), undefined);

  const own = write(path.join(home, "apx", "skills", "memo"), "homepage: https://example.com/memo?ref=1\n");
  assert.deepEqual(skillOrigin(at(own), home), { url: "https://example.com/memo", label: "example.com/memo" });
  const bad = write(path.join(home, "apx", "skills", "bad"), "homepage: javascript:alert(1)\n");
  assert.equal(skillOrigin(at(bad), home), undefined);
});
