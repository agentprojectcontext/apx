# macOS app-shim prototype

This directory contains the isolated engineering prototype and the native fork used by the desktop's capability-gated “Add to Applications” path. It uses Chromium's **Remote Cocoa**: each small native application owns its `NSApplication`, menu and windows, while one modified Electron browser process owns the WebContents, GPU and renderer processes. It is not WKWebView, a separate Electron browser per artifact, a launcher that exits, or a bitmap-streaming approximation.

The Electron version is pinned to **44.5.1** (the desktop dependency on this branch). The fork additions are original code against public Electron/Chromium interfaces; no third-party application bundle is an implementation input.

## Layout

- `electron/app_shim.mojom`: the native-only bridge to a shim.
- `electron/app_shim_host.*`: one `ApplicationHost` per shim, hosting the existing Electron `WebContentsView` in a remote `views::Widget`. An installation-scoped native notification announces warm launches; it does not rely on LaunchServices forwarding new command-line arguments to an already-running host.
- `electron/app_shim_main.mm`: framework entry point, native event loop, menus, Remote Cocoa callbacks and cold-start handoff.
- `loader.m`: small executable in each installed `.app`; dynamically loads the single host framework.
- `prepare-fork.mjs`: version-checked changes to the fork build and main-process bindings. Refuses changed or ambiguous patch contexts.
- `host.cjs`: isolated test host; no panel window, existing sandboxed panel preload, exact known artifact IDs only.
- `core-runtime.cjs`: starts the isolated core when it is stopped, verifies its home identity before use, and cleans up a child whose startup fails. Never falls back to an installed core.
- `install.mjs`: keeps the separate host inside private scratch and creates two ad-hoc-signed app bundles in a **new** Applications destination; refuses a stock Electron and existing destinations. Only the two app identities appear in that folder.
- `fixtures/`: two APX Kit apps with independent persistent state, served by the isolated core.

## Desktop integration

The normal desktop host uses `src/main/app-shims.ts`, not `host.cjs`. On macOS, with Electron 44.5.1 and authenticated app-shim ABI 2, the existing panel action generates a native app in `~/Applications/APX Apps`. Its own icon, menu, Dock tile and app-switcher entry stay alive while its sandboxed artifact panel uses the same Electron browser process. Stock Electron and other platforms retain their existing launchers. Merely merging JavaScript does not add native bindings to a running or installed Electron.

For a local staging build, set `APX_ELECTRON_APP` to the absolute path of the freshly built `Electron.app` when running `pnpm app`. The development bundle is refreshed when the framework changes, even if the upstream version stays the same. The same variable selects the fork's parent directory for `pnpm package:mac`. An invalid explicit build source is an error, not a silent fallback. Do not overwrite the dependency's stock Electron or the running installation to test this. Release CI still needs a maintained, reproducible fork artifact; no public fork binary is published by this change.

Native code generates a separate 256-bit key per installation inside the private desktop profile (directory 0700, files 0600). JavaScript handles only its path, never its contents. A bounded, expiring HMAC binds the announcement to an installed app, native ABI and fresh endpoint. The public Mach rendezvous has a fixed-size native parser, not a Mojo decoder. Both sides authenticate with fresh nonces, distinct roles, endpoint binding and the kernel's audit PID matched to the HMAC transcript. Only then does the shim hand over a private Mach right; an authenticated acknowledgement precedes `IsolatedConnection::Connect`. Failed peers time out without occupying an application. Replays cannot transfer a channel to another process or create another view. The normal fork does not expose the unauthenticated `connectAppShim` binding.

Each installed executable also contains its own ad-hoc-signed configuration anchor. The loader ignores mutable plist host, entry, profile and identity values. It verifies the expected host executable and all four native framework binaries before loading anything, then loads the verified open file descriptors rather than reopening replaceable source paths. A different build requires adding the app again. This is a local private-file capability boundary, not Developer ID peer validation: code able to read the installation's private key or rewrite its trusted executable/installation is outside that guarantee.

The installed bundle retains the exact desktop profile. Local connection identity is pinned before installation so a cold launch does not select another core home. The regular connector starts or reaches that core; no prototype core launcher is imported. Remote connections use the saved desktop choice. The artifact panel shares the existing persistent panel partition. Only its exact main document can request local core credentials; replacement navigation, redirects and child frames cannot inherit them. Closing one shim leaves the host and other apps alive.

Startup flags alone cannot change the desktop profile or hide its panel. Before either effect, the host completes the native handshake and retains only the resulting private endpoint for initialization after readiness. A signed discovery announcement alone also cannot focus an existing app: warm refocusing requires a completed peer handshake. Authentication failure leaves the existing app untouched.

Key revocation synchronously cancels that installation's pending native generation and prepared endpoints before deleting its key. The native completion also rereads the private key before initializing Mojo; the desktop checks the current registry key before attaching the view. A shim whose host never creates its Remote Cocoa application exits after the 45-second startup deadline, even when the raw handshake already completed. Partial Mach body-receive errors release the rights and out-of-line memory that were actually transferred. `receive.test.mjs` exercises this cleanup with real kernel allocations; the startup and installation tests cover profile gating and revocation ordering.

Existing launcher bundles keep working through `apx://app/<id>`. Remove and add an existing icon again from the panel to upgrade it explicitly. A failed native preparation or signature verification restores the prior bundle, key and registry entry. A successful reinstall rotates and revokes its previous key; removal revokes the current key and registration. No automatic bulk migration is performed.

## Build the fork

Follow the [upstream macOS build prerequisites](https://www.electronjs.org/docs/latest/development/build-instructions-macos). A full Xcode installation is required. Use a separate build volume with substantial free space; sources, dependencies and objects do not belong in this repository. Do not point the build at an installed APX bundle.

```bash
# In a new external scratch directory, with depot_tools on PATH:
gclient config --name src/electron --unmanaged https://github.com/electron/electron
gclient sync --revision src/electron@v44.5.1 --revision src@2c592105bbcd9490a9894df48d0fe59b2c512651 --no-history --shallow --jobs 4

# Run from this task's worktree, after sync has completed:
node apps/desktop/native/app-shim/prepare-fork.mjs "$BUILD_ROOT"

cd "$BUILD_ROOT/src"
gn gen out/AppShim --args='import("//electron/build/args/release.gn") is_official_build=false is_debug=false is_component_build=false symbol_level=0 blink_symbol_level=0 v8_symbol_level=0 use_remoteexec=false use_thin_lto=false use_lld=false chrome_pgo_phase=0 v8_builtins_profiling_log_file=""'
# Optional early native compile check (still builds required upstream dependencies):
autoninja -C out/AppShim obj/electron/electron_lib/app_shim_host.o obj/electron/electron_lib/app_shim_main.o obj/electron/electron_lib/electron_api_app.o -j 4
autoninja -C out/AppShim electron -j 4
```

The native compile check uses the pinned Chromium compiler and warning gates. It checks the shim entry point, host bridge and Electron API bindings, but does not link an application or prove runtime behavior. JavaScript tests do not replace this check.

Xcode installations that omit the Metal compiler need its official optional component before building ANGLE:

```bash
xcodebuild -downloadComponent MetalToolchain
xcrun --find metal
```

Keep ANGLE's Metal backend enabled; this prototype uses the normal graphics stack.

This uses the Apple linker because the pinned LLVM linker cannot read the Xcode 27 SDK's `arm64e.x1` TAPI targets. No SDK files are edited. It is an optimized development build without PGO/LTO, not a release performance baseline.

Do not re-run `gclient sync` over patched sources without accounting for its upstream patch hooks. Use a fresh synchronized checkout for a reproducibility check.

## Isolated verification

The legacy `host.cjs` demonstration below needs a separate clean fork prepared with `--prototype`. That explicit build exposes the legacy binding and reports authenticated ABI 0, so the normal desktop cannot adopt it. Do not use that variant as `APX_ELECTRON_APP` for the normal panel integration. The default fork above exposes only the authenticated desktop path.

For the normal panel path, use the default fork, a private `APX_HOME`, `APX_DESKTOP_DATA` and test `HOME`, and an unused loopback port. Disable runtime skill discovery and use private homes for other tools as in the desktop e2e fixture. Push the fixture apps only to that core, install each using its real panel menu, and launch its generated `.app`. Verify the two artifact panels, native identities, close/reopen behavior, cold profile selection and authentication rejection before calling the integrated path verified. Do not stop or repoint the active desktop or core.

Start an independent core with its own `APX_HOME`, token and unused loopback port. Verify its `code_sha` using the CLI against that port. Build this worktree's panel and sandboxed preload. Push the fixture HTML through `apx artifacts push ... --app` against **that core only**, then obtain their IDs through `artifacts list --json`. Stop that test core cleanly before copying its home as the installation seed. Do not copy a running SQLite home.

Create a private JSON configuration outside version control containing:

- `electron`: absolute path to the newly built `Electron.app`.
- `destination`: a new folder under the user's Applications folder, dedicated to the prototype.
- `scratch`: a new private absolute working directory for the host entry and configuration (its parent must exist).
- `profile`: a new direct child of `scratch` for the Electron profile, never an existing desktop profile.
- `log`: a private absolute JSONL log path inside `scratch`.
- `origin`: the isolated core's `http://127.0.0.1:PORT` origin.
- `token`: a private token for the isolated core, not an active installation's token. The cold-start child receives it through its environment.
- `coreBundle`: the absolute path to the staged daemon bundle, created with `node apps/desktop/scripts/stage.ts` after building the panel. The installer copies this complete bundle into its private scratch directory, along with the preload, so installed apps do not load source files or workspace dependency links.
- `seedCoreHome`: the stopped isolated fixture core's home, copied into the new installation.
- `coreHome`: a new child path inside `scratch`, used only by the prototype's core.
- `seedCoreHomeId`: the identity from the stopped seed's `home-id` file, checked before copying. The installer assigns a fresh identity to the copied home and stores it as `coreHomeId` in the private runtime configuration; a running core with any other identity is refused.
- `coreLog`: a private log path inside `scratch`.
- `preload`: absolute path to this branch's built `panel-preload.cjs`.
- `apps`: two entries with `title`, `artifact`, `icon` (`notes` or `board`) and a unique `bundleId` in `org.apx.shim.prototype.*`.

```bash
node apps/desktop/native/app-shim/install.mjs "$PRIVATE_CONFIG"
node --test apps/desktop/native/app-shim/prototype.test.mjs
```

Open the installed app bundles from Applications, not the host. Begin with **both the isolated test host and its core stopped**. The shim starts the host, and the host starts that exact core home when needed. Do not terminate or restart the owner's running APX. Verify Finder, Dock, app switcher and menu identity; both apps alive at once; text input, clicks, resizing, focus and reopening; quitting one without quitting the other; persistent state after reopening; a single browser/GPU host; and failure when the host/framework is missing. Record process IDs and memory measurements rather than estimating RAM from the architecture.

## Security and distribution boundaries

Unhandled keyboard shortcuts from a Remote Cocoa window are redispatched to that window's shim before Electron considers the shared host menu. This keeps Quit, Hide and editing commands scoped to the focused app. The host closes its native widgets before Chromium shutdown; the fixture apps remain independent when one closes.

The private daemon also uses private runtime/skill homes and a file-backed test secret store; it does not scan the owner's other apps or use their credentials. Accessibility is enabled for the prototype host so assistive apps can reach controls through the remote native window.

The renderer retains `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, the production preload and token delivery restricted to the known view's main frame at its exact panel document URL. Same-origin replacement documents cannot obtain the token; main-frame navigation and redirects cannot replace the panel. Same-document fragments remain allowed. Native transport handles are never exposed through the preload. The native APIs exist only in the pinned fork; the normal host requires its authenticated ABI. The shim uses Electron's feature initialization and rejects a host whose effective feature overrides differ; custom feature/field-trial switching is not supported. No extra core protocol or HTTP route is introduced.

The bootstrap announcement is local to macOS and carries only a known app identity and a bounded native channel name. The host validates those values before connecting and queues duplicate launches by identity while its core starts. It does not register another URL scheme, public endpoint or renderer capability. This announcement and the local Mach transport are **not a distribution-ready shim authentication/update mechanism**. Production needs authenticated peer/version validation, safe bundle migration/removal, matching Chromium feature state, supported menu/dialog/accessibility behavior, and coverage across Electron updates. The normal desktop never uses that unauthenticated bootstrap: its separate authenticated path is described above. Distribution-grade peer identity, signed updates and cross-version migration remain outside the local staging integration.

Ad-hoc signing proves local execution only. It is not Developer ID, a hardened-runtime distribution entitlement design, notarization, or a Gatekeeper test for a downloaded app on another Mac. The host's signature is not inherited by the shim. No signing certificate, commercial distribution or publishing is performed. Existing app-icon migration is explicit, by adding the app again on a capable staging host.

## Evidence

Native runtime behavior, RAM and the two-app acceptance journey remain **UNVERIFIED until the fork has compiled and the actual installed bundles have been exercised**. A passing loader compilation or JavaScript test does not establish these outcomes.

Docs impact: updated — this document explains the isolated build, verification and signing/security boundaries. The desktop path is capability-gated; stock Electron keeps the existing behavior. Public release instructions are not changed to imply that the fork is already distributed.
