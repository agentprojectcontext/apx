// The `apx` command of the Windows desktop app: a shim beside the bundled core (resources\apx\bin\apx.cmd) that runs
// the CLI with the app's own executable as Node, and the installer lines that put that folder on the user's PATH.
// Electron's NSIS installer has no `apx` of its own, and install.ps1's apx.cmd exists only for script installs.
import fs from "node:fs";
import path from "node:path";

/** Where the shim lives, relative to the bundled core (resources\apx). */
export const WINDOWS_BIN = "bin";

/**
 * The shim. electron-builder installs `<productName>.exe` at the install root, with the core in resources\apx:
 * from resources\apx\bin that is three folders up. ELECTRON_RUN_AS_NODE makes the app's executable plain Node.
 */
export function apxCmd(exe: string): string {
  return [
    "@echo off",
    "rem The APX command of the desktop app, written by its installer.",
    "setlocal",
    "set ELECTRON_RUN_AS_NODE=1",
    `"%~dp0..\\..\\..\\${exe}" --disable-warning=ExperimentalWarning "%~dp0..\\apps\\terminal\\src\\main.ts" %*`,
    "exit /b %ERRORLEVEL%",
    "",
  ].join("\r\n");
}

/**
 * Adds or removes one folder in the user's PATH, keeping the other entries as written (%VARS% unexpanded), then tells
 * open programs the environment changed so a new terminal sees it.
 */
export const USER_PATH_PS1 = [
  "param([Parameter(Mandatory = $true)][string]$Dir, [switch]$Remove)",
  '$ErrorActionPreference = "Stop"',
  '$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Environment")',
  'try { $current = [string]$key.GetValue("Path", "", "DoNotExpandEnvironmentNames") } catch { $current = "" }',
  '$want = $Dir.TrimEnd("\\")',
  '$parts = @($current -split ";" | Where-Object { $_ -and $_.TrimEnd("\\") -ne $want })',
  "if (-not $Remove) { $parts += $want }",
  '$key.SetValue("Path", ($parts -join ";"), [Microsoft.Win32.RegistryValueKind]::ExpandString)',
  "$key.Close()",
  "# Setting any user variable broadcasts WM_SETTINGCHANGE; this one is removed again at once.",
  '[Environment]::SetEnvironmentVariable("APX_PATH_CHANGED", $null, "User")',
  "",
].join("\r\n");

/**
 * The NSIS include (electron-builder `nsis.include`): after install, the shim's folder goes on the user's PATH; on
 * uninstall it leaves, except when an update runs the old uninstaller (the new install adds the same folder back).
 */
export function installerNsh(): string {
  const bin = `$INSTDIR\\resources\\apx\\${WINDOWS_BIN}`;
  const run = (flag: string) =>
    `  nsExec::Exec '"$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${bin}\\user-path.ps1" -Dir "${bin}"${flag}'`;
  return [
    "!macro customInstall",
    run(""),
    "  Pop $0",
    "!macroend",
    "",
    "!macro customUnInstall",
    `  \${ifNot} \${isUpdated}`,
    `  ${run(" -Remove")}`,
    "    Pop $0",
    `  \${endIf}`,
    "!macroend",
    "",
  ].join("\r\n");
}

/** Writes the shim (and `apx2`, which reaches this APX where v1's `apx` comes first) and the PATH script. */
export function writeWindowsCommand(stagedCore: string, exe: string): void {
  const bin = path.join(stagedCore, WINDOWS_BIN);
  fs.mkdirSync(bin, { recursive: true });
  for (const name of ["apx.cmd", "apx2.cmd"]) fs.writeFileSync(path.join(bin, name), apxCmd(exe));
  fs.writeFileSync(path.join(bin, "user-path.ps1"), USER_PATH_PS1);
}
