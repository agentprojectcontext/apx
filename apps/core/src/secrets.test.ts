import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createSecrets, keychainService, projectSecretName, splitSecretName } from "./secrets.ts";
import { type Run, systemBackend } from "./secrets-stores.ts";
import { tempDir } from "./testkit/platform.ts";

test("secrets resolve by reference, list names only, and live in a 0600 file with the file backend", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "apx-secrets-"));
  try {
    const s = createSecrets(home, "file", { MY_KEY: "from-env" });
    s.set("gemini", "k-123");
    assert.equal(s.resolve("secret://gemini"), "k-123");
    assert.equal(s.resolve("env:MY_KEY"), "from-env");
    assert.equal(s.resolve("k-123"), undefined, "a bare value is never a reference");
    assert.deepEqual(
      s.list().map((x) => x.name),
      ["gemini"],
    );
    // Windows reports writable mode bits, not POSIX owner/group permissions.
    assert.equal(
      fs.statSync(path.join(home, "secrets.json")).mode & 0o777,
      process.platform === "win32" ? 0o666 : 0o600,
    );
    s.set("gemini", null);
    assert.equal(s.resolve("secret://gemini"), undefined);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a project's own value wins over the global one there, and only there", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "apx-secrets-"));
  try {
    const s = createSecrets(home, "file", {});
    s.set("GH_TOKEN", "global-value");
    s.set(projectSecretName("p_acme", "GH_TOKEN"), "acme-value");
    assert.equal(s.resolveIn("secret://GH_TOKEN", "p_acme"), "acme-value");
    assert.equal(s.resolveIn("secret://GH_TOKEN", "p_northwind"), "global-value");
    assert.equal(s.resolveIn("secret://GH_TOKEN", undefined), "global-value");
    assert.equal(s.resolve("secret://GH_TOKEN"), "global-value", "a plain reference never sees a project's value");
    assert.deepEqual(splitSecretName(projectSecretName("p_acme", "GH_TOKEN")), {
      project_id: "p_acme",
      name: "GH_TOKEN",
    });
    assert.deepEqual(splitSecretName("GH_TOKEN"), { name: "GH_TOKEN" });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("revocation survives a failed Keychain deletion and reopening without reviving a cached legacy value", async () => {
  await using home = tempDir("apx-secret-revocation-");
  let stored = "synthetic legacy credential";
  const run: Run = (_cmd, args, opts = {}) => {
    if (args[0] === "find-generic-password") return stored;
    if (args[0] === "delete-generic-password") throw new Error("keychain locked");
    if (args[0] === "-i") {
      stored = "synthetic replacement credential";
      assert.ok(opts.input);
      return "";
    }
    throw new Error("unexpected keychain operation");
  };
  const secrets = createSecrets(home.path, "keychain", {}, run);
  assert.equal(secrets.resolve("secret://legacy"), "synthetic legacy credential");
  secrets.set("legacy", null);
  assert.equal(secrets.resolve("secret://legacy"), undefined);
  fs.writeFileSync(path.join(home.path, "secrets.json"), JSON.stringify({ legacy: { value: stored } }));
  const reopened = createSecrets(home.path, "keychain", {}, run);
  assert.equal(reopened.resolve("secret://legacy"), undefined);
  assert.equal(reopened.listed("legacy"), false);
  assert.deepEqual(reopened.list(), []);
  assert.equal(reopened.move("legacy", "other"), "missing");
  const index = path.join(home.path, "secrets.index.json");
  const kept = fs.readFileSync(index, "utf8");
  fs.writeFileSync(index, "{");
  assert.throws(() => reopened.resolve("secret://legacy"), SyntaxError);
  fs.writeFileSync(index, kept);
  reopened.set("legacy", "synthetic replacement credential");
  assert.equal(
    createSecrets(home.path, "keychain", {}, run).resolve("secret://legacy"),
    "synthetic replacement credential",
  );
});

test("each home has its own Keychain service; the default home keeps the plain one", () => {
  assert.equal(keychainService("/home/u/.apx/v2", "/home/u/.apx/v2"), "apx2");
  assert.equal(keychainService("/home/u/.apx/v2/", "/home/u/.apx/v2"), "apx2");
  assert.equal(keychainService("/tmp/test-home", "/home/u/.apx/v2"), `apx2:${path.resolve("/tmp/test-home")}`);
});

/** A system command stand-in: a Secret Service keyring in memory, or DPAPI as a reversible seal, as a Run. */
function fakeSystem(o: { keyring?: boolean; powershell?: boolean } = {}) {
  const keyring = new Map<string, string>();
  const calls: Array<{ cmd: string; args: string[]; input?: string | undefined }> = [];
  const run: Run = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, input: opts.input });
    if (cmd === "secret-tool") {
      if (!o.keyring) throw new Error("Cannot autolaunch D-Bus without X11 $DISPLAY");
      const key = `${args.at(-3)}/${args.at(-1)}`;
      if (args[0] === "store") keyring.set(key, opts.input ?? "");
      if (args[0] === "clear") keyring.delete(key);
      if (args[0] === "lookup") {
        const v = keyring.get(key);
        if (v === undefined) throw new Error("not found");
        return v;
      }
      return "";
    }
    if (cmd === "powershell.exe") {
      if (!o.powershell) throw new Error("not found");
      const text = Buffer.from(opts.input ?? "", "base64").toString("utf8");
      const sealed = opts.env?.APX_DPAPI_OP === "protect" ? `sealed:${text}` : text.replace(/^sealed:/, "");
      return Buffer.from(sealed, "utf8").toString("base64");
    }
    throw new Error(`unexpected ${cmd}`);
  };
  return { run, keyring, calls };
}

test("bound credential hints stay private across stores, reopen, moves and old keyring indexes", () => {
  const home = tempDir("apx-bound-hints-");
  try {
    const value = JSON.stringify({
      format: "apx-bound-secret@1",
      binding: { site: "https://example.com" },
      value: "synthetic-password-Z9",
    });
    const sys = fakeSystem({ keyring: true });
    const s = createSecrets(home.path, "secret-service", {}, sys.run);
    s.set("bound", value);
    const index = path.join(home.path, "secrets.index.json");
    assert.ok(!fs.readFileSync(index, "utf8").includes("synthetic-password"));
    assert.equal(s.list().find((e) => e.name === "bound")?.hint, undefined);
    assert.equal(s.move("bound", "moved"), "moved");
    assert.equal(s.resolve("secret://moved"), value);
    const entries = JSON.parse(fs.readFileSync(index, "utf8"));
    assert.equal(entries.moved.hint, undefined, "new writes never persist a hint");
    entries.moved.hint = value.slice(-4);
    fs.writeFileSync(index, JSON.stringify(entries));
    const locked = createSecrets(home.path, "secret-service", {}, fakeSystem().run);
    assert.equal(locked.list().find((e) => e.name === "moved")?.hint, undefined, "an unavailable keyring fails closed");
    assert.equal(
      JSON.parse(fs.readFileSync(index, "utf8")).moved.hint,
      value.slice(-4),
      "a locked value is not rewritten",
    );
    const reopened = createSecrets(home.path, "secret-service", {}, sys.run);
    assert.equal(reopened.list().find((e) => e.name === "moved")?.hint, undefined);
    assert.equal(
      JSON.parse(fs.readFileSync(index, "utf8")).moved.hint,
      undefined,
      "confirmed unsafe metadata is removed",
    );
    assert.equal(reopened.resolve("secret://moved"), value, "cleanup preserves the bound value");
    s.set("ordinary", "ordinary-token-abcd");
    const before = sys.calls.length;
    assert.equal(s.list().find((e) => e.name === "ordinary")?.hint, "abcd");
    assert.equal(sys.calls.length, before, "ordinary hints do not touch the keyring");
  } finally {
    home.remove();
  }
});

const tempHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "apx-secrets-"));

test("each system has its store: Keychain on macOS, DPAPI on Windows, the Secret Service on Linux", () => {
  assert.equal(systemBackend("darwin"), "keychain");
  assert.equal(systemBackend("win32"), "dpapi");
  assert.equal(systemBackend("linux"), "secret-service");
});

test("on Linux values go to the keyring by stdin, the file keeps only names, and old file values move once", () => {
  const home = tempHome();
  try {
    fs.writeFileSync(path.join(home, "secrets.json"), JSON.stringify({ old: { value: "from-file", updated_at: "x" } }));
    const sys = fakeSystem({ keyring: true });
    const s = createSecrets(home, "secret-service", {}, sys.run);
    assert.equal(s.backend, "secret-service");
    assert.equal(fs.existsSync(path.join(home, "secrets.json")), false, "the old values file is gone");
    assert.equal(s.resolve("secret://old"), "from-file");
    s.set("google-calendar-refresh_token", "1//refresh-value-long");
    assert.equal(s.resolve("secret://google-calendar-refresh_token"), "1//refresh-value-long");
    const index = fs.readFileSync(path.join(home, "secrets.index.json"), "utf8");
    assert.doesNotMatch(index, /refresh-value|from-file/, "the index has names, never values");
    assert.ok(
      sys.calls.every((c) => !c.args.some((a) => a.includes("refresh-value"))),
      "a value never goes on argv",
    );
    assert.equal(s.resolve("secret://never-set"), undefined);
    assert.ok(!sys.calls.some((c) => c.args.includes("never-set")), "a name the index does not list is not looked up");
    s.set("old", null);
    assert.equal(s.resolve("secret://old"), undefined);
    assert.equal(sys.keyring.has(`${keychainService(home)}/old`), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("without a keyring a Linux server keeps the 0600 file; once values went to the keyring it stays chosen", () => {
  const server = tempHome();
  const desktop = tempHome();
  try {
    const s = createSecrets(server, "secret-service", {}, fakeSystem().run);
    assert.equal(s.backend, "file");
    s.set("token", "v");
    assert.equal(s.resolve("secret://token"), "v");

    const up = fakeSystem({ keyring: true });
    createSecrets(desktop, "secret-service", {}, up.run).set("token", "in-keyring");
    // A start before the keyring answers (a service at boot) must not fall back to an empty file.
    const locked = createSecrets(desktop, "secret-service", {}, fakeSystem().run);
    assert.equal(locked.backend, "secret-service");
    assert.equal(locked.resolve("secret://token"), undefined);
    assert.deepEqual(
      locked.list().map((x) => x.name),
      ["token"],
      "the owner still sees the name",
    );
    assert.equal(fs.existsSync(path.join(desktop, "secrets.json")), false);
  } finally {
    fs.rmSync(server, { recursive: true, force: true });
    fs.rmSync(desktop, { recursive: true, force: true });
  }
});

test("on Windows values are sealed with DPAPI in one file, apart from the index", () => {
  const home = tempHome();
  try {
    const sys = fakeSystem({ powershell: true });
    const s = createSecrets(home, "dpapi", {}, sys.run);
    assert.equal(s.backend, "dpapi");
    s.set("gemini", "k-123");
    s.set("slack", "xoxb-1");
    const sealed = fs.readFileSync(path.join(home, "secrets.dpapi"), "utf8");
    assert.doesNotMatch(sealed, /k-123/);
    assert.match(Buffer.from(sealed, "base64").toString("utf8"), /^sealed:/, "what is on disk went through Protect");
    assert.ok(sys.calls.every((c) => !c.args.some((a) => a.includes("k-123"))));
    assert.equal(sys.calls.at(-1)?.args.includes("-EncodedCommand"), true);
    // A fresh start reads the file back through Unprotect.
    const again = createSecrets(home, "dpapi", {}, sys.run);
    assert.equal(again.resolve("secret://gemini"), "k-123");
    assert.equal(again.resolve("secret://slack"), "xoxb-1");
    const bare = tempHome();
    assert.equal(createSecrets(bare, "dpapi", {}, fakeSystem().run).backend, "file", "no PowerShell: the file");
    fs.rmSync(bare, { recursive: true, force: true });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("moving a value to another project keeps it, its sign-in sites and last use, and never overwrites one there", async () => {
  await using home = tempDir("apx-secrets-");
  const s = createSecrets(home.path, "file", {});
  const acme = projectSecretName("p_acme", "GH_TOKEN");
  const northwind = projectSecretName("p_northwind", "GH_TOKEN");
  s.set(acme, "acme-value-0123456789");
  s.setSites(acme, [{ origin: "https://git.example.com", kind: "password" }]);
  s.markUsed(acme, { origin: "https://git.example.com", at: "2026-01-01T00:00:00.000Z" });
  assert.equal(s.move(acme, northwind), "moved");
  assert.equal(s.resolve(`secret://${acme}`), undefined, "gone from where it was");
  assert.equal(s.resolveIn("secret://GH_TOKEN", "p_northwind"), "acme-value-0123456789");
  assert.deepEqual(s.sites(northwind), [{ origin: "https://git.example.com", kind: "password" }]);
  assert.equal(s.list().find((x) => x.name === northwind)?.last_used?.origin, "https://git.example.com");
  assert.equal(s.list().find((x) => x.name === northwind)?.hint, "6789");
  // To the global ones, then refused where a value of that name already lives.
  assert.equal(s.move(northwind, "GH_TOKEN"), "moved");
  assert.equal(s.resolve("secret://GH_TOKEN"), "acme-value-0123456789");
  s.set(acme, "acme-again");
  assert.equal(s.move(acme, "GH_TOKEN"), "taken");
  assert.equal(s.resolve("secret://GH_TOKEN"), "acme-value-0123456789", "the value there is untouched");
  assert.equal(s.resolve(`secret://${acme}`), "acme-again", "and the one asked to move stays");
  assert.equal(s.move("NOT_THERE", "ELSEWHERE"), "missing");
});

/** `/usr/bin/security` in memory, cutting each `-i` line at 4 KB and printing values as the real one does. */
function fakeKeychain() {
  const items = new Map<string, string>();
  const unquote = (s: string) => s.replace(/\\(.)/g, "$1");
  const run: Run = (cmd, args, opts = {}) => {
    assert.equal(cmd, "/usr/bin/security");
    const account = args[args.indexOf("-a") + 1] ?? "";
    if (args[0] === "-i") {
      assert.ok(!/[\r\n]/.test((opts.input ?? "").replace(/\n$/, "")), "one command per write");
      const line = Buffer.from(opts.input ?? "", "utf8")
        .subarray(0, 4096)
        .toString("utf8");
      const m = /-a "((?:[^"\\]|\\.)*)" -w "((?:[^"\\]|\\.)*)"?/.exec(line);
      if (m?.[1] !== undefined) items.set(unquote(m[1]), unquote(m[2] ?? ""));
      return "";
    }
    if (args[0] === "delete-generic-password") {
      if (!items.delete(account)) throw new Error("not found");
      return "";
    }
    const v = items.get(account);
    if (v === undefined) throw new Error("not found");
    // As the real one: `-w` shows a value with anything but printable ASCII as bare hex; `-g` (on stderr) marks it 0x.
    const printable = /^[\x20-\x7e]*$/.test(v);
    const hex = Buffer.from(v, "utf8").toString("hex");
    if (args.includes("-g")) {
      assert.equal(opts.stderr, true, "`-g` answers on stderr");
      return printable ? `password: "${v}"\n` : `password: 0x${hex.toUpperCase()}  "…"\n`;
    }
    return `${printable ? v : hex}\n`;
  };
  return { run, items };
}

test("a multi-line channel sign-in survives a fresh Keychain reader without sending extra command lines", async () => {
  const dir = tempDir("apx-secrets-");
  try {
    const sys = fakeKeychain();
    const open = () => createSecrets(dir.path, "keychain", {}, sys.run);
    for (const value of [
      "17855555555555555\nexample-app\nexample-verify",
      "one\r\ntwo",
      "one\rtwo",
      "apx-parts:v1:2",
    ]) {
      open().set("channel-instagram", value);
      assert.equal(open().resolve("secret://channel-instagram"), value);
    }
    open().set("channel-instagram", null);
    assert.equal(sys.items.size, 0);
  } finally {
    await dir.remove();
  }
});

test("a Keychain value longer than one `security` line comes back whole, and leaves no parts once removed", async () => {
  const dir = tempDir("apx-secrets-");
  const home = dir.path;
  try {
    const sys = fakeKeychain();
    const s = createSecrets(home, "keychain", {}, sys.run);
    const session = JSON.stringify({
      idToken: "a".repeat(5000),
      refresh: 'with "quotes" and \\ ñ',
      more: "b".repeat(4000),
    });
    s.set("apx-account-session", session);
    assert.equal(createSecrets(home, "keychain", {}, sys.run).resolve("secret://apx-account-session"), session);
    assert.ok(sys.items.size > 2, "it is kept in parts");
    s.set("apx-account-session", "short");
    assert.equal(createSecrets(home, "keychain", {}, sys.run).resolve("secret://apx-account-session"), "short");
    assert.deepEqual([...sys.items.keys()], ["apx-account-session"], "the old parts are gone");
    s.set("apx-account-session", session);
    s.set("apx-account-session", null);
    assert.equal(sys.items.size, 0);
  } finally {
    await dir.remove();
  }
});

test("a Keychain value with an accent or a tab comes back as written, and a value that only looks like hex stays", async () => {
  const dir = tempDir("apx-secrets-");
  const home = dir.path;
  try {
    const sys = fakeKeychain();
    const s = createSecrets(home, "keychain", {}, sys.run);
    const session = JSON.stringify({ uid: "u1", profile: { name: "Zoë Müller" }, idToken: "t".repeat(1500) });
    for (const value of [session, "tab\there", "c3a9", "deadbeef", 'with "quotes" and \\']) {
      s.set("apx-account-session", value);
      assert.equal(createSecrets(home, "keychain", {}, sys.run).resolve("secret://apx-account-session"), value);
    }
  } finally {
    await dir.remove();
  }
});
