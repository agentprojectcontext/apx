import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "../../core/src/testkit/platform.ts";
import { apxCmd, installerNsh, USER_PATH_PS1, WINDOWS_BIN, writeWindowsCommand } from "./windows-command.ts";

const config = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../electron-builder.json"), "utf8")) as {
  productName: string;
  nsis: { include?: string };
};
const exe = `${config.productName}.exe`;

/** A Windows path from the shim or the installer, made local: %~dp0 / $INSTDIR replaced and separators swapped. */
const local = (winPath: string, vars: Record<string, string>) => {
  let p = winPath;
  for (const [name, value] of Object.entries(vars)) p = p.split(name).join(value);
  return path.normalize(p.split("\\").join(path.sep));
};

/** An installed app as electron-builder lays it out: the executable at the root, the core in resources\apx. */
function installed(root: string) {
  const core = path.join(root, "resources", "apx");
  fs.mkdirSync(path.join(core, "apps", "terminal", "src"), { recursive: true });
  fs.writeFileSync(path.join(core, "apps", "terminal", "src", "main.ts"), "");
  fs.writeFileSync(path.join(root, exe), "");
  writeWindowsCommand(core, exe);
  return core;
}

test("the desktop app's apx.cmd runs the bundled CLI with the app's own executable as Node", (t) => {
  const temporary = tempDir("desktop-win-command-");
  t.after(() => temporary.remove());
  const core = installed(temporary.path);
  const bin = path.join(core, WINDOWS_BIN);
  for (const name of ["apx.cmd", "apx2.cmd"]) {
    const shim = fs.readFileSync(path.join(bin, name), "utf8");
    assert.equal(shim, apxCmd(exe));
    assert.match(shim, /^set ELECTRON_RUN_AS_NODE=1\r$/m);
    const quoted = [...shim.matchAll(/"(%~dp0[^"]+)"/g)].map((m) => local(m[1] as string, { "%~dp0": `${bin}\\` }));
    assert.deepEqual(quoted, [path.join(temporary.path, exe), path.join(core, "apps", "terminal", "src", "main.ts")]);
    for (const file of quoted) assert.ok(fs.existsSync(file), file);
    // Arguments pass through and the CLI's exit code comes back to PowerShell.
    assert.match(shim, /main\.ts" %\*\r\n/);
    assert.match(shim, /exit \/b %ERRORLEVEL%/);
  }
});

test("the installer puts the shim's folder on the user's PATH and takes it off on uninstall, not on update", (t) => {
  const temporary = tempDir("desktop-win-installer-");
  t.after(() => temporary.remove());
  const core = installed(temporary.path);
  const nsh = installerNsh();
  const install = /!macro customInstall\r\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? "";
  const uninstall = /!macro customUnInstall\r\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? "";
  for (const [body, remove] of [
    [install, false],
    [uninstall, true],
  ] as const) {
    const [, script, dir, flag] = /-File "([^"]+)" -Dir "([^"]+)"( -Remove)?'/.exec(body) ?? [];
    assert.ok(script && dir, body);
    assert.equal(local(script, { $INSTDIR: temporary.path }), path.join(core, WINDOWS_BIN, "user-path.ps1"));
    assert.ok(fs.existsSync(local(script, { $INSTDIR: temporary.path })));
    assert.equal(local(dir, { $INSTDIR: temporary.path }), path.join(core, WINDOWS_BIN));
    assert.equal(Boolean(flag), remove);
  }
  assert.match(uninstall, /\$\{ifNot\} \$\{isUpdated\}/);
  assert.equal(fs.readFileSync(path.join(core, WINDOWS_BIN, "user-path.ps1"), "utf8"), USER_PATH_PS1);
  // Other PATH entries keep their %VARS%: read unexpanded, written back as an expandable string.
  assert.match(USER_PATH_PS1, /DoNotExpandEnvironmentNames/);
  assert.match(USER_PATH_PS1, /RegistryValueKind\]::ExpandString/);
  assert.equal(config.nsis.include, ".stage/installer.nsh");
});
