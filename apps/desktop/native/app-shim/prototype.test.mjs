import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { assertPath } from "../../../core/src/testkit/platform.ts";
import { bundleInfo } from "./install.mjs";
import { patchFiles, replaceOnce, versionForRevision } from "./prepare-fork.mjs";

const host = resolve("fixture-host.app");
const hostEntry = resolve("fixture-host.cjs");
const profile = resolve("fixture-profile");
const entry = { title: "Acme Notes", bundleId: "org.apx.shim.prototype.notes" };
const notification = "org.apx.shim.prototype.launch.fixture";

test("the shim is a regular app with its own identity and a shared host reference", () => {
  const info = bundleInfo(entry, host, hostEntry, profile, notification);
  assert.equal(info.CFBundleName, "Acme Notes");
  assert.equal(info.CFBundleIdentifier, "org.apx.shim.prototype.notes");
  assert.equal(info.CFBundlePackageType, "APPL");
  assert.equal(info.CFBundleExecutable, "Acme Notes");
  assertPath(info.APXHostBundle, host);
  assertPath(info.APXHostProfile, profile);
  assert.equal(info.LSUIElement, undefined);
  assert.equal(info.APXShimNotification, notification);
});

test("app names preserve Unicode and punctuation", () => {
  const info = bundleInfo({ ...entry, title: "Notas rápidas (Acme)" }, host, hostEntry, profile, notification);
  assert.equal(info.CFBundleDisplayName, "Notas rápidas (Acme)");
  assert.equal(info.CFBundleExecutable, "Notas rápidas (Acme)");
});

test("two apps have independent bundle identities but reuse the same host", () => {
  const notes = bundleInfo(entry, host, hostEntry, profile, notification);
  const board = bundleInfo(
    { title: "Acme Board", bundleId: "org.apx.shim.prototype.board" },
    host,
    hostEntry,
    profile,
    notification,
  );
  assert.notEqual(notes.CFBundleIdentifier, board.CFBundleIdentifier);
  assert.notEqual(notes.CFBundleName, board.CFBundleName);
  assertPath(notes.APXHostBundle, board.APXHostBundle);
  assertPath(notes.APXHostEntry, board.APXHostEntry);
});

test("installation rejects path traversal, foreign identities and relative host paths", () => {
  for (const title of ["../APX", "Acme/Notes", "", "Acme\u0000Notes", "APX Shim Host"]) {
    assert.throws(() => bundleInfo({ ...entry, title }, host, hostEntry, profile, notification));
  }
  assert.throws(() => bundleInfo({ ...entry, bundleId: "org.apx.desktop" }, host, hostEntry, profile, notification));
  assert.throws(() => bundleInfo(entry, "relative.app", hostEntry, profile, notification));
  assert.throws(() => bundleInfo(entry, host, hostEntry, profile, "foreign-notification"));
});

test("the fork requires the exact source commit rather than the development package version", () => {
  assert.equal(versionForRevision("19c601167d4ae75989938416c18ed81eb21c6020\n"), "44.5.1");
  assert.throws(() => versionForRevision("0000000000000000000000000000000000000000"), /pinned Electron commit/);
});

test("the fork routes remote-window shortcuts before the shared host menu", () => {
  const keyboard = "shell/browser/api/electron_api_web_contents_mac.mm";
  const original = {
    "filenames.gni": '    "shell/browser/native_window_mac.mm",',
    "BUILD.gn": '      "//components/remote_cocoa/browser",',
    "shell/common/BUILD.gn": "",
    "shell/browser/api/electron_api_app.cc":
      '#include "shell/browser/api/electron_api_app.h"\n      .SetMethod("isActive", base::BindRepeating(&Browser::IsActive, browser))',
    [keyboard]:
      '#include "ui/events/keycodes/keyboard_codes.h"\n  NSEvent* ns_event = event.os_event.Get();\n  if ([[NSApp mainMenu] performKeyEquivalent:ns_event])\n    return true;',
  };
  const patched = patchFiles(original, "44.5.1");
  assert.equal(
    patched[keyboard],
    `#include "ui/events/keycodes/keyboard_codes.h"
#include "shell/browser/ui/inspectable_web_contents.h"
#include "shell/browser/ui/inspectable_web_contents_view.h"
#include "ui/views/cocoa/native_widget_mac_ns_window_host.h"
#include "ui/views/widget/widget.h"
  NSEvent* ns_event = event.os_event.Get();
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
    return shim_window->RedispatchKeyEvent(ns_event);
  if ([[NSApp mainMenu] performKeyEquivalent:ns_event])
    return true;`,
  );
  assert.notEqual(patched[keyboard], original[keyboard]);
  const app = "shell/browser/api/electron_api_app.cc";
  assert.doesNotMatch(patched[app], /\.SetMethod\("connectAppShim"/);
  assert.match(patched[app], /getVerifiedAppShimABI.*return 2/);
  const prototype = patchFiles(original, "44.5.1", { prototype: true });
  assert.match(prototype[app], /\.SetMethod\("connectAppShim"/);
  assert.match(prototype[app], /getVerifiedAppShimABI.*return 0/);
});

test("fork replacements fail closed on missing or ambiguous upstream context", () => {
  assert.equal(replaceOnce("before target after", "target", "patch"), "before patch after");
  assert.throws(() => replaceOnce("before after", "target", "patch"));
  assert.throws(() => replaceOnce("target target", "target", "patch"));
  assert.throws(() => patchFiles({}, "44.5.0"), /Expected Electron 44\.5\.1/);
});
