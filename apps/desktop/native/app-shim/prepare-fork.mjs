import { execFile as execFileCallback } from "node:child_process";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);
const electronRevision = "19c601167d4ae75989938416c18ed81eb21c6020";
export const electronVersion = "44.5.1";
const here = dirname(fileURLToPath(import.meta.url));

export function versionForRevision(revision) {
  if (revision.trim() !== electronRevision) throw new Error("The checkout is not the pinned Electron commit");
  return electronVersion;
}

export function replaceOnce(source, expected, replacement) {
  const index = source.indexOf(expected);
  if (index < 0 || source.indexOf(expected, index + expected.length) >= 0) {
    throw new Error("The pinned Electron source has changed; refusing a partial patch");
  }
  return source.slice(0, index) + replacement + source.slice(index + expected.length);
}

export function patchFiles(files, version, { prototype = false } = {}) {
  if (version !== electronVersion) throw new Error(`Expected Electron ${electronVersion}, got ${version}`);
  const patched = { ...files };
  patched["filenames.gni"] = replaceOnce(
    files["filenames.gni"],
    '    "shell/browser/native_window_mac.mm",',
    '    "shell/browser/native_window_mac.mm",\n    "shell/browser/mac/app_shim_host.h",\n    "shell/browser/mac/app_shim_host.mm",\n    "shell/browser/mac/app_shim_main.mm",',
  );
  patched["BUILD.gn"] = replaceOnce(
    files["BUILD.gn"],
    '      "//components/remote_cocoa/browser",',
    '      "//components/remote_cocoa/browser",\n      "//mojo/public/cpp/platform",\n      "shell/common:app_shim",',
  );
  patched["shell/common/BUILD.gn"] += `
if (is_mac) {
  mojom("app_shim") {
    sources = [ "app_shim.mojom" ]
    public_deps = [ "//components/remote_cocoa/common:mojo" ]
  }
}
`;
  const app = "shell/browser/api/electron_api_app.cc";
  patched[app] = replaceOnce(
    files[app],
    '#include "shell/browser/api/electron_api_app.h"',
    '#include "shell/browser/api/electron_api_app.h"\n#if BUILDFLAG(IS_MAC)\n#include "shell/browser/mac/app_shim_host.h"\n#include "shell/browser/api/electron_api_view.h"\n#endif',
  );
  patched[app] = replaceOnce(
    patched[app],
    '      .SetMethod("isActive", base::BindRepeating(&Browser::IsActive, browser))',
    '      .SetMethod("getVerifiedAppShimABI", base::BindRepeating([] { return 2; }))\n      .SetMethod("createAppShimKey", &electron::CreateAppShimKey)\n      .SetMethod("prepareVerifiedAppShim", &electron::PrepareVerifiedAppShim)\n      .SetMethod("revokeAppShimKey", &electron::RevokeAppShimKey)\n      .SetMethod("validateAppShimLaunch", &electron::ValidateAppShimLaunch)\n      .SetMethod("connectVerifiedAppShim", &electron::ConnectVerifiedAppShim)\n      .SetMethod("listenAppShimLaunches", &electron::ListenAppShimLaunches)\n      .SetMethod("attachAppShimView", &electron::AttachAppShimView)\n      .SetMethod("focusAppShim", &electron::FocusAppShim)\n      .SetMethod("closeAppShim", &electron::CloseAppShim)\n      .SetMethod("isActive", base::BindRepeating(&Browser::IsActive, browser))',
  );
  if (prototype)
    patched[app] = replaceOnce(
      patched[app],
      '.SetMethod("getVerifiedAppShimABI", base::BindRepeating([] { return 2; }))',
      '.SetMethod("connectAppShim", &electron::ConnectAppShim)\n      .SetMethod("getVerifiedAppShimABI", base::BindRepeating([] { return 0; }))',
    );
  const keyboard = "shell/browser/api/electron_api_web_contents_mac.mm";
  patched[keyboard] = replaceOnce(
    files[keyboard],
    '#include "ui/events/keycodes/keyboard_codes.h"',
    '#include "ui/events/keycodes/keyboard_codes.h"\n#include "shell/browser/ui/inspectable_web_contents.h"\n#include "shell/browser/ui/inspectable_web_contents_view.h"\n#include "ui/views/cocoa/native_widget_mac_ns_window_host.h"\n#include "ui/views/widget/widget.h"',
  );
  patched[keyboard] = replaceOnce(
    patched[keyboard],
    "  NSEvent* ns_event = event.os_event.Get();",
    `  NSEvent* ns_event = event.os_event.Get();
  // Remote app shortcuts belong to the shim's menu, not the host's.
  auto* shim_view = inspectable_web_contents_
                        ? inspectable_web_contents_->GetView()
                        : nullptr;
  auto* shim_widget = shim_view ? shim_view->GetWidget() : nullptr;
  auto* shim_window = shim_widget
                          ? views::NativeWidgetMacNSWindowHost::GetFromNativeWindow(
                                shim_widget->GetNativeWindow())
                          : nullptr;
  if (shim_window && shim_window->application_host())
    return shim_window->RedispatchKeyEvent(ns_event);`,
  );
  return patched;
}

export async function prepareFork(root, { checkOnly = false, prototype = false } = {}) {
  const source = join(root, "src/electron");
  const { stdout: revision } = await execFile("git", ["rev-parse", "HEAD"], { cwd: source });
  const version = versionForRevision(revision);
  const paths = [
    "BUILD.gn",
    "filenames.gni",
    "shell/common/BUILD.gn",
    "shell/browser/api/electron_api_app.cc",
    "shell/browser/api/electron_api_web_contents_mac.mm",
  ];
  const original = Object.fromEntries(
    await Promise.all(paths.map(async (path) => [path, await readFile(join(source, path), "utf8")])),
  );
  const patched = patchFiles(original, version, { prototype });
  if (checkOnly) return;
  // Validate every replacement before touching any checkout file.
  for (const path of paths) await writeFile(join(source, path), patched[path]);
  for (const file of [
    "app_shim_host.h",
    "app_shim_host.mm",
    "app_shim_main.mm",
    "app_shim_auth.h",
    "app_shim_receive.h",
  ]) {
    await copyFile(join(here, "electron", file), join(source, "shell/browser/mac", file));
  }
  await copyFile(join(here, "electron/app_shim.mojom"), join(source, "shell/common/app_shim.mojom"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error("Usage: node prepare-fork.mjs <gclient-root>");
  await prepareFork(process.argv[2], {
    checkOnly: process.argv.includes("--check"),
    prototype: process.argv.includes("--prototype"),
  });
}
