# History

The long *why* behind rules the code enforces: quirks, fixes and workarounds that someone could undo by
"simplifying". Not a changelog. Each entry: **Rule**, **Why**, **Where**; code points here with
`See HISTORY.md#<anchor>`. The last section keeps, as decided, the text of decisions later merged into another one.

## Runtime

### Attachment-note provenance

**Rule:** channel ingestion records the exact suffixes it appended in the optional text Part field
`attachment_notes`. Only the panel removes those suffixes, and only while an attachment is displayed. The raw
`text`, stored previews and model transcript remain unchanged. The internal channel context carries the notes;
no request parameter can assert that provenance.

**Why:** an unnamed sticker appends `[sticker]` without a model trust envelope. A person may also write exactly
`[sticker]` alongside an ordinary picture, or write that caption on a sticker (ingestion then appends a second
identical line). The existing image MIME, filename and text cannot distinguish these cases. An optional Part
field is necessary rather than a text heuristic: remove only the recorded suffix, never all matching lines.
Historical bare notes without provenance remain visible because hiding them would also erase human captions;
no migration guesses at their authorship. Missing attachments retain the text fallback. This provenance is not
an adult-content filter: adult approval remains in the sticker catalog, not the chat renderer.

**Where:** `channels/inbound-files.ts`, `channels/quiet-message.ts`, `rpc/threads.ts`, `engine/owner-relay.ts`,
`packages/protocol/src/domain-parts.ts` and the panel's `chat/parts/mediaGroups.ts`. Existing clients may ignore
the optional field; no new RPC method, request parameter or database schema is needed.

<a id="migration-lineage"></a>
### A migration number does not prove an additive schema exists
**Rule:** the canonical migration array remains append-only. A recognized discrepancy in the 101–108
suffix is reconciled by object presence and compatible definitions, never by ignoring a duplicate-object error or
blindly advancing the counter. The stable migration-100 schema must be present and compatible, including complete table
constraints and the declarations of any existing suffix columns. `foreign_key_check` cannot detect a missing
foreign key, so validation compares the canonical declarations while allowing only the recognized columns to differ.
Unrecognized triggers are refused before backup or writes: initializing a column must not activate hidden data
transformations. Rollback tests deny the final counter write with SQLite's authorizer rather than adding triggers.
Missing columns and indexes,
queue initialization only for a newly added column, and the final counter commit together after a consistent,
private database backup. Existing values are not backfilled again. Unsupported definitions fail closed; failed opens
close their SQLite connection. Newer-than-supported or malformed counters are refused rather than silently opened.
**Why:** a synthetic database marked 105 with the run-log index already present reproduces
`index model_log_run_seq already exists` at startup; it can also lack task and queue columns that the counter skips.
A duplicate-index guard alone hides those missing columns. This reproduces a reported v2.13.1 failure mechanism,
not the provenance of a particular installation: the affected database and its prior build were not inspected.
The stable v2.12.5 prefix ends at migration 100; the v2.13.1 tag and the integration branch have the same 108-entry
migration array. Recovery is deliberately limited to the suffix after 100 so it cannot replay earlier
transformations of messages or Flow history. The Apps-listing conversion (102) runs only when its column is newly
created; existing Apps choices remain untouched. This covers synthetic fixtures of the reported missing page,
Apps-listing and model-provenance columns as well as queue columns, without assuming the report establishes their
actual provenance. A concurrent writer detected across backup and write-lock
acquisition aborts the repair. A backup or transaction failure leaves the original schema counter and data intact.
**Where:** `apps/core/src/db/{db,migration-lineage}.ts`; migration-lineage regression tests; EN/ES installation guides.

<a id="hotfix-migration-lineage"></a>
### A released hotfix may have a different migration suffix
**Rule:** the v2.13.4 hotfix's migration 109 adds `jobs.start_error`; staging keeps its original migrations
109–114 and adds that column at 115. Only the exact hotfix-109 schema is reconciled: compare every schema object
with the canonical 108-entry prefix plus the hotfix column, save a private consistent backup, revalidate under
`BEGIN IMMEDIATE`, apply canonical 109–114 and mark 115 in the same transaction. A concurrent writer or any failure
aborts the whole reconciliation. Existing staging databases follow their normal suffix; reopening never repeats
channel or permission conversions. Unknown mixed schemas fail closed, except plain indexes added by hand to APX's
tables: they are dropped inside the transaction after the backup (which keeps them). Unique indexes, names any
migration uses, and extra tables, views or triggers are still refused. The observed `flow_schedules` variant with
one final nullable `activated_at TEXT` column is also accepted only when its remaining declaration matches exactly,
including the foreign key. Its values are preserved without being interpreted or copied to `since`; different types,
defaults, constraints or other added columns are refused. The checked v2.14.1 macOS ARM64 core archive and its tagged
migration source contain no such column, so this exception records an observed schema, not a claimed official lineage.
**Why:** inserting the hotfix migration into staging would renumber migrations already applied. v2.14.0 refused
to start for an owner whose agent had added two read-speed indexes; an index holds no data, so refusing it only
stranded the install. Merely appending
the column would instead skip staging109 for hotfix databases and later fail on the duplicate column. The older
101–108 reconciler only repairs additive changes and cannot safely absorb this transforming suffix.
**Where:** `apps/core/src/db/{db,migration-hotfix}.ts`; migration-hotfix regression tests; EN/ES installation guides.

<a id="task-execution-handoff"></a>
### A self-task transfers execution, not just a board entry
**Rule:** an immediate self-assignment transfers execution to the task session. The source run stops using tools;
its final response only acknowledges the transfer. A turn with delegated work, or a chat with active helpers,
jobs or queued turns, keeps working there instead of creating another executor. Active APX calls must finish first.
Native tools already authorized by an external harness cannot reliably be drained, so that turn (including its
recovery) keeps execution in the source. Codex has no per-native-call permission intercept, so its immediate
self-assignments also stay there. Fresh owner turns do not inherit another turn's grant guard. Drafts, proposals,
future starts, held starts and other-agent assignments retain their independent behavior; clock-driven starts never
transfer a still-active creator.
**Why:** starting a new task session while the original chat kept working duplicated both research and writers.
A prompt-only instruction cannot stop later calls in the same batch or an external harness's own tools. The
run-scoped gate applies before execution and approval, including recovery of that run, without serializing all
of an agent's chats. Task changes, admission and markers commit atomically. Each transfer gets a fresh session
with the source workspace restriction, never an older session's wider permissions. Findings are bounded untrusted
data, checked for binary content and common pasted credentials before serialization. Closure reports to the current
transfer's source, independently of the creation event, and still notifies a different historical creator.
**Where:** `engine/task-handoff.ts`, `engine/task-work.ts`, `engine/executor.ts`, `harness/native.ts`,
`rpc/tasks.ts` and `engine/task-report.ts` under `apps/core/src/`.

<a id="project-read-prompt"></a>
### Project folders are read after the core listens, in worker threads
**Rule:** the core never reads a registered project's folder before it listens, and at start reads each one in a
worker thread (`createProjectReader`) with a deadline (`PROJECT_READ_MS`). A folder that does not answer in time is
marked not present with `unreadable: "waiting"` (in memory only; the next start reads it again); its late answer
still lands and the project comes back. A folder the system refuses reads as `unreadable: "denied"`.
**Why:** on macOS, a read of ~/Documents, ~/Desktop, Downloads, iCloud Drive or a removable drive by the launchd
core's `node` blocks inside the system call until someone answers the privacy prompt. The core read every project
synchronously before `listen`, so one unanswered prompt left the desktop app on "Connecting to APX". Moving the
read after `listen` alone does not help: a blocked synchronous read stops the whole event loop, and `fs.promises`
would park one of libuv's four pool threads per held folder (DNS and other async work share them). Code that reads
project files later skips projects that are not present.
**Where:** `apps/core/src/apc/project-reader.ts`, `apc/sync.ts` (`load`), `server.ts`.

<a id="connection-attempt-timeout"></a>
### Give dual-stack connections enough time
**Rule:** the core entry point gives each address attempt at least two seconds, preserving longer configured values.
**Why:** a short default address-attempt window can exhaust reachable Telegram addresses before a connection
finishes on a slow network. Read-only attachment fetches also retry transient failures; outgoing sends retain
their uncertainty policy and are never retried blindly.
**Where:** `apps/core/src/main.ts`, `apps/core/src/channels/telegram.ts`.

<a id="loopback-keep-alive"></a>
### Idle HTTP connections outlive a client's reuse window
**Rule:** the core keeps an idle HTTP connection open for 65 s (`KEEP_ALIVE_MS`), far longer than fetch reuses one
(about 4 s), and the client sends a read again once when the connection resets before any answer.
**Why:** with Node's 5 s default, a client that stalled for a few seconds (a loaded Windows runner, a laptop waking)
reused a connection the core had just closed and got `ECONNRESET`. Only reads named `.get`, `.list`, `.pending`,
`.status` or `.search` are repeated; a test checks that no method with an effect has such a name. Effects and
one-time results are never replayed.
**Where:** `apps/core/src/server-wiring.ts`, `packages/protocol/src/client.ts`.

<a id="portable-tests"></a>
### Tests that hold on every system
**Rule:** AGENTS.md rule 26. Idle, cap, deadline and burst behaviour runs on injected timers; waits have a
wall-clock budget; temp folders are removed after the processes using them exited; paths compare with
`isInside`/`samePath`; product code ends through `exitWhenClosed`.
**Why:** most failed verification runs one week failed only on Windows runners, each from one of a few classes: a
real-time window a slow runner overran, a wait counted in tries, a folder removed while a child still held it
(`EPERM`, which `rmSync`'s retries did not cover), a process probe that timed out read as "not running", paths
compared as case-sensitive strings (`RUNNER~1` vs `runneradmin`), `process.exit` with a handle still closing (a
libuv assertion) and a reused keep-alive connection. Each instance had been fixed alone and the class came back
elsewhere; `scripts/test-portability.ts` now finds the classes, with today's remaining hits allowlisted.
**Where:** `apps/core/src/testkit/platform.ts`, `apps/core/src/processes.ts`, `apps/core/src/paths.ts`,
`packages/protocol/src/exit.ts`, `scripts/test-portability.ts`.

<a id="workspace-ts-stripping"></a>
### Workspace packages ship `.ts` and resolve through symlinks
**Rule:** internal packages export `./src/*.ts` directly; keep them as pnpm workspace links.
**Why:** Node refuses to strip types for files under `node_modules`. pnpm links resolve to the real path under
`packages/`, so stripping works. Publishing or copying a package into `node_modules` would break it — add a build
first.
**Where:** `packages/protocol/package.json` (`exports`), `apps/*/package.json` (`workspace:*`).

<a id="unused-channel-transports"></a>
### Unconfigured channels do not load their transports
**Rule:** built-in channel factories load their implementation on first use, not when the core starts. Keep
synchronous factory signatures: the manager still constructs a real adapter, including its optional capabilities,
before it starts or forgets an account. Number validation loads its numbering plans only for a supplied number.
**Why:** loading every unused transport retained code and module state even after the startup memory trim. The
idle RSS budget failed on an empty home as well as on the model-catalog branch; deferring those modules removes
the unused work rather than increasing the budget or changing the benchmark. Node's synchronous ESM loading
preserves the existing factory contract; each call still creates a separate adapter for its account. Shared address
normalization lives separately so channel settings do not pull in the WhatsApp transport.
The browser follows the same boundary: URL checks stay in the lightweight protocol `browser-urls` subpath;
headless tabs and widget edit pages import the CDP implementation only when they create a page. Navigation and
local-page rules are unchanged and remain shared with desktop consumers through the existing CDP exports.
**Where:** `apps/core/src/channels/builtin.ts`, `builtin-factories.ts`, `phone.ts`, `whatsapp-address.ts`,
`apps/core/src/nodes/headless-browser.ts`, `widget-pages.ts`, `packages/protocol/src/browser-urls.ts`.

<a id="idle-memory"></a>
### An idle core gives its young generation back
**Rule:** keep `createIdleTrim` running in the core; do not drop it for "V8 manages memory on its own".
**Why:** V8 grows the young generation to its maximum (32 MB) while the core loads, and shrinks it only inside a GC
that sees a low allocation rate. An idle core allocates too little to trigger any GC, and V8's memory reducer keeps
reading the startup burst as "high allocation", so the 32 MB stayed resident for good: about 30 MB of the idle RSS
`pnpm perf` measures. A second after the core is up, and later whenever the young generation is grown and barely
moved for one 5 s look, the core runs one memory-reducing GC (`gc` with `flavor: "last-resort"`, reached through a
fresh `vm` context, as V8 offers it to no other caller; `gc` stays hidden from later contexts). It costs ~50 ms of
CPU, and V8 follows any full GC with two cleanup GCs ~8 s later (~30 ms each). The first trim runs at startup rather
than after a quiet look so those cleanups end before the core is idle: started at 5 s they landed in the window
where `pnpm perf` measures idle CPU (1.4% instead of 0). A minor GC does not shrink the young generation.
**Where:** `apps/core/src/idle-memory.ts`, started in `apps/core/src/server.ts`.

<a id="stripped-source"></a>
### The core loads its TypeScript already stripped, from its own copies
**Rule:** keep `keepStrippedSource()` before the import of `server.ts` in `main.ts`, and that import dynamic: a static
one would load the whole core before the hook is in place.
**Why:** with `NODE_COMPILE_CACHE`, Node keeps two things per file, the bytecode and the stripped TypeScript, and holds
both in memory until the process ends. The stripped copy is never read again after loading: about 7 MB on an idle core
for good. The hook keeps that copy in `<compile cache>/stripped` and gives Node plain JavaScript, so Node caches only
the bytecode. On Linux the process's own heap goes from 27.4 to 18.1 MB, the same in every
sample; the whole number moves more from one start to the next ([memory pools](#linux-memory-pools)). A
copy is used only while its source's size and dates (`ctime` too, which no copy can keep) and the Node version match,
so an edit or an update strips again; hashing the source instead read all of it at every start. Positions
stay, as Node's own stripping keeps them. Without a compile cache nothing changes,
and the core holds Node's TypeScript compiler too: on macOS 137 MB against 98 with it. Whoever starts the core sets the
cache (`serviceCache` for `apx service install`, the Dockerfile); set from `main.ts` it comes too late and saves nothing.
**Where:** `apps/core/src/stripped-source.ts`, `apps/core/src/main.ts`.

<a id="linux-memory-pools"></a>
### On Linux the core starts with two memory pools
**Rule:** whatever starts the core sets `CORE_MEMORY_ENV` (the app, `pnpm app`, the systemd unit, the Dockerfile, and
`pnpm perf`, which starts it as they do), and `main.ts` drops it from its environment first thing. **Why:** glibc gives
each thread a pool of its own that keeps the size the start left it: 3.5 to 11 MB, different at every start, that no
collection returns. With two pools and freed memory given back, six idle cores went from 140–147 MB to 138–144 and
kept about 15 MB less after 60 turns, with the same turn times. glibc reads the variables only as a process begins, so
dropping them then keeps them from the programs agents run. The owner's own values are left alone.
**Where:** `packages/protocol/src/core-memory.ts`.

<a id="importers-load-late"></a>
### What brings things from other apps loads when it is used
**Rule:** the core takes the importers (Claude Code and Codex sessions, Hermes, APX v1) through `import/late.ts`, never
from their own modules; types are fine. **Why:** they are about 165 KB of code nearly every start keeps in memory
unused. The mark on v1's notes runs at start only where APX v1's folder exists and it was not done yet.
**Where:** `apps/core/src/import/late.ts`, `apps/core/src/defer.ts` (also the channels' transports).

<a id="esm-node-http"></a>
### The core takes `node:http` with `process.getBuiltinModule`
**Rule:** core code that runs at startup does not `import` from `"node:http"` (a type-only import is fine).
**Why:** an ES `import` of a builtin reads every export to build its namespace, and `node:http` exports the
`WebSocket`, `CloseEvent` and `MessageEvent` getters that load Node's fetch client (undici). That cost an idle core
about 4 MB it never used. `process.getBuiltinModule("node:http")` returns the same module without reading them.
One forgotten import anywhere in the startup graph brings it back, as five later modules did, and so does one `fetch`
in a background check: looking for model apps on this computer is a plain `node:http` GET for that reason. A test
loads the core, and makes that check, and looks for it.
**Where:** `apps/core/src/server-wiring.ts`, `flow-http.ts`, `transport/hooks.ts`, `environments/egress-http.ts`,
`environments/egress-proxy.ts`, `tools/web-egress.ts`, `providers/local-models.ts`;
`apps/core/src/startup-modules.test.ts`.

## Repo hygiene

<a id="cli-without-core"></a>
### `apx doctor` and `apx update` work with the core down
**Rule:** the terminal diagnoses a core that does not answer (`apx doctor`) and updates a bundle install without it
(`apx update`), reading this machine directly instead of the protocol: the one exception to rule 3, since there is
no core to ask. The bundle install itself is the core's own code, shared from `packages/install/src/release.ts`.
**Why:** the 2.12.0 and 2.12.1 bundles could not start their core; `apx update` then only said "Core not running"
and pointed at `apx service install`, which started the same broken version again.
**Where:** `apps/terminal/src/commands/doctor.ts`, `packages/install/src/release.ts`.

<a id="private-terms"></a>
### `check:private` scans untracked files too
**Rule:** the gate scans tracked **and** untracked-not-ignored files.
**Why:** leaks must be caught before the first `git add`; in v1 real names reached the public history through
fixtures and previews. On its first run in v2 it caught a real name in a design-system preview.
**Where:** `scripts/check-private-terms.ts`.

<a id="e2e-desktop-handoff"></a>
### The e2e core opens only the sandbox's own desktop app
**Rule:** the e2e core (`e2e/start-core.ts`) gets `desktopApp: fakeDesktopApp(...)`: the APX app it finds, the data
folder it saves the connection in and the launch itself all stay in the sandbox, and `e2e/env.ts` also sets
`APX_DESKTOP_DATA` there. Spec 81 clicks "Open desktop" for real and checks both.
**Why:** the e2e core runs with the real `HOME`, so `desktop.install` found the APX app installed on the machine
(`~/Applications/APX.app`), wrote `connection.json` pointing at the sandbox's temp home and port into the real app's
data folder, and opened it with `--apx-adopt-local`. The owner's app then stayed on "Connecting to 127.0.0.1:7460".
Every spec shows "Open desktop" (the kit answers the install status as installed), so one stray click was enough.
**Where:** `e2e/fake-desktop-app.ts`, `e2e/start-core.ts`, `e2e/env.ts`, `createCore`'s `desktopApp` option,
`e2e/specs/81-desktop-install.spec.ts`.

<a id="e2e-foreign-core"></a>
### An e2e run talks only to the sandbox it started
**Rule:** `playwright.config.ts` picks free ports and a run id for every run (`e2e/sandbox.ts`); `e2e/env.ts` refuses
a port already in use and waits for a core whose `home_id` is its own home's; the specs' kit checks the control API's
run id and the core's `home_id` before the first call; the desktop specs launch the app only through
`launchSandboxApp`, which refuses an `APX_DESKTOP_DATA` outside the temp folder or on the APX app's own folder.
**Why:** a desktop e2e run found a scratch core of another checkout already listening on the default port 7460, talked
to it, and the real desktop data folder ended up with that core saved as the owner's local APX. Once its scratch home was removed the owner's app refused to open: "The saved local APX belongs
to another installation".
**Where:** `e2e/sandbox.ts`, `e2e/env.ts`, `e2e/specs/kit.ts`, `e2e/desktop/app-shell.test-support.ts`,
`scripts/e2e-sandbox.test.ts`.

<a id="protocol-subpaths"></a>
### The core imports the protocol only through `@apx/protocol` subpaths
**Rule:** `apps/core` and `apps/terminal` never import `packages/protocol/src/…` by path; a module they need becomes a
subpath in the protocol's `exports`.
**Why:** the installed core carries the protocol compiled into `node_modules/@apx/protocol` (one entry per export), not
its source folder. Flow modules imported by path worked in a checkout but made the 2.12.0 and 2.12.1 bundles exit at
start with `ERR_MODULE_NOT_FOUND`, in the desktop app and the service alike.
**Where:** `packages/protocol/package.json` exports, `apps/desktop/scripts/stage-protocol.ts`, lint in `biome.json`.

## Embedded browser

<a id="cdp-attach-after-load"></a>
### CDP attaches after the first load, and every capture is bounded
**Rule:** `cdp.attach()` runs after the tab's first `loadURL`; screenshots time out without native capture fallback
(see [Desktop native capture](#desktop-native-capture)); navigation resolves at `dom-ready`.
**Why:** enabling CDP domains on a tab without a renderer never answers; `Page.captureScreenshot` never answers
while the window is not painting; waiting for full `load` timed out on ad-heavy sites. Each hung a tool call.
**Where:** `apps/desktop/src/main/browser/host.ts` (`open`, `#load`), `apps/desktop/src/main/browser/cdp.ts` (`screenshot`).

<a id="desktop-native-capture"></a>
### Desktop captures avoid Electron's native CapturePage path

**Rule:** tab previews use the shared CDP still with no clip, preserving the visible layout and secret masking.
Agent screenshots keep the bounded, scaled CDP capture but never fall back to `webContents.capturePage`.
A tab admits only one outstanding Chromium capture, even after the caller's four-second deadline; further calls
fail recoverably until that command settles. A hung command can require closing and reopening the tab.
Preview results are discarded after tab replacement, closure or document invalidation. Diagnostic SIGUSR2 captures
also use CDP and contain their errors. A completed diagnostic snapshot retires an earlier tab image when no
current tab was captured, and records `tabCaptured` in its manifest.

**Why:** macOS native crash reports locate a SIGSEGV in Electron's `WebContents::CapturePage`, before surface copy.
JavaScript exception handling cannot contain that fault. The precise triggering lifecycle transition is unproven;
removing every desktop caller avoids this native entry point without disabling normal CDP captures.

**Where:** `apps/desktop/src/main/browser/cdp.ts`, `browser/host.ts`, `browser/frame.ts`, `main.ts`.

<a id="tab-user-agent"></a>
### A scaled screenshot clip squashes the owner's real Chrome tab

**Rule:** the chat's picture of a tab of the owner's Chrome comes from `Page.startScreencast` frames (acknowledged,
stopped when nobody asks), plus at most a plain `Page.captureScreenshot` with no `clip` for a page that sends no
frame. Never a `clip` with `scale` below 1 for that picture; only `browser.screenshot` uses one, after bringing the
tab to the front.

**Why:** Chrome implements a scaled clip by emulating a smaller viewport on the real tab and restores it when the
capture completes. A tab behind others does not paint, so the capture never completed and the page stayed laid out
squashed in a corner; on a visible tab, capturing every 400 ms made the page flicker. A 16×16 screencast kept to
make background tabs paint was a workaround for the same clip and is gone: the real screencast keeps them painting.

**Where:** `apps/terminal/src/chrome-host/tabs.ts`, `apps/chrome-extension/worker.js`, D-198.

### Tabs send Electron's own user agent
**Rule:** the desktop's tab sessions keep Electron's default user agent (with its `Electron/x` token); nothing
overrides it.
**Why:** tabs used to strip the token and present themselves as Chrome. On Cloudflare-protected sites (Product Hunt,
SaaSHub) the owner's own click passed the check and Cloudflare set `cf_clearance`, but every reload came back 403
with the check again, forever. With the default user agent the same pages passed by themselves within seconds,
with the debugger attached and permissions as they are. Detaching the debugger, notification permission checks,
popups and the profile partition made no difference. Google sign-in still accepts the tab (it moves on to the
account's passkey or password).
**Where:** `apps/desktop/src/main/browser/host.ts` (`#configure`).

<a id="tab-under-floats"></a>
### The live tab steps behind every float over it, backdrops and notices included
**Rule:** the panel sends the tab behind (a still holds its place) whenever a popup, a hint, a dialog, a modal's backdrop or
a notice overlaps the page area. Whatever floats goes in the provider's portal: anything anchored there (`data-side`)
counts by itself; another kind joins `PORTAL_FLOATS` or `SHELL_FLOATS`.
**Why:** the native page paints above every HTML layer. Only menus, dialogs and listboxes were checked, so a dialog
centred elsewhere left the page bright and clickable over its backdrop, and a notice at the foot of the window was
hidden under the page. Tooltips came later to the same fault: they were not in the list, and the ones that stand in for
a `title` were drawn outside the portal. A report of a gray band over the page while scrolling did not reproduce on a 1x display with
synthetic or real trackpad scrolling, agent screenshots, resizes or tab switches; the bounds and viewport stayed in
step throughout.
**Where:** `apps/web/src/panel/BrowserViewport.tsx` (`usePopupOver`), `e2e/desktop/app.spec.ts`.

## Memory

<a id="forgotten-notes-cost"></a>
### A long history is checked against the forgotten notes in one pass
**Rule:** code that checks many texts against what the owner asked to forget takes one `memories.excluder(view)` and
reuses it; `excluded` is for a single text. **Why:** each of a chat's 2,000 entries read every forgotten note again and
cleaned both texts for each pair. With some 60 forgotten notes a turn held the event loop for seconds: chats opened
empty, lists and messages waited, and the panel's calls timed out. **Where:** `apps/core/src/domain/memories.ts`,
`apps/core/src/engine/memory-projection.ts`; the test counts how many texts are cleaned.

<a id="memory-capture-cleanup"></a>
### A one-time startup cleanup retires v2.7.0's noisy captured notes
**Rule:** on its first start, a core retires each captured note (agent scope, evidence, not a procedure, still at
revision 1) whose evidence fails today's `durableMemory` or `factSupported`, records that it ran
(`setting:memory_capture_cleanup`) and never runs again. **Why:** v2.7.0 captured without the durability filter and
saved temporary owner requests verbatim; the filter stops new ones but cannot clean saved ones. Retiring is
`forgotten_at` plus a history entry, no exclusion: Bring back restores a note, and the owner can teach it again.
**Where:** `apps/core/src/domain/memory-capture-cleanup.ts`, called from `server.ts`. Delete it (keep the setting
key) once no install older than 2.7.1 needs upgrading.

<a id="v1-imported-notes"></a>
### A one-time startup pass marks the notes the v1 import saved as the owner's
**Rule:** on its first start, a core reads APX v1's note files and marks each owner note with exactly that text and no
chat, run or author as `imported`, records that it ran (`setting:memory_v1_marked`) and never runs again. **Why:** the
v1 import saved every v1 note, mostly old agents' session notes, as written by the owner: the panel said "written by
you", agents could not correct them, AutoDream skipped them and the global ones stood in every chat. Imported notes
are reached by search, read as "from APX v1, may be outdated", and become the owner's once they edit or confirm one.
**Where:** `apps/core/src/import/v1-memory-mark.ts`, called from `server.ts`; the import itself now saves `imported`.
Delete the pass (keep the setting key) once no install imported before 2.13 needs upgrading.

## Agent engine

<a id="system-notes-as-user"></a>
### Mid-turn notes go to the model as tagged user items
Notes from APX to the model during a turn (answer cut off, stuck, out of steps, interrupted) are sent as
`<system_note>` user items, after all the results of a tool step. Some providers fold every `system` item into the
system prompt, which reorders the conversation and breaks the cached prefix; and a note between a tool call and
its results breaks the pairing every provider requires. Where: `apps/core/src/harness/native.ts`.

<a id="live-display"></a>
### Updates to an answer still being written go through its display
A delegation's card lives in the caller's answer while the caller's turn may still be writing that message. Writing
the card straight to the store was overwritten by the next display update (the card stayed "working"). The engine
keeps the live `Display` of a run that delegated and updates the card through it. Where: `engine/engine.ts`.

<a id="isolated-world-result"></a>
### `executeJavaScriptInIsolatedWorld` resolves to the value, not to an array
`browser.text` destructured the result as `[full]`, so it returned the first character of the page ("T"). Electron
resolves to the script's value. Where: `apps/desktop/src/main/browser/host.ts`.

<a id="gemini-quota-per-model"></a>
### Gemini's 429 "quota" is per model
Google answers 429 "You exceeded your current quota" when one model's limit is hit; the next model of the same
key still works. The gateway skips only that model on `quota` (auth and bad requests skip the provider).
Where: `apps/core/src/providers/llm.ts`.

<a id="claude-tool-schema"></a>
### Claude Code gets the tools' real schema, not a hand-made copy
The Claude harness rebuilt each tool's zod shape from JSON Schema by hand and turned every array into a string. The
Agent SDK then made Claude send `options: "red, blue"`, our own check refused it twice, and the agent gave up on the
option buttons. The shape now comes from `z.fromJSONSchema` of the same schema the tool defines.
Where: `apps/core/src/harness/claude.ts`.

<a id="claude-did-not-start"></a>
### "Claude Code native binary … failed to launch" was a removed folder
On 2026-11-25 seven Claude Code turns of one session failed with the Agent SDK's "native binary … exists but failed to
launch … does not match this system's libc". The binary was fine: the session's folder was a git worktree removed
after its branch merged, and spawning a process in a missing folder fails with ENOENT, which the SDK reports as a bad
binary whenever the file exists. The harness has checked the folder before each turn since then; `startFailure` now
turns any such SDK message into what the owner can do: the folder one when the folder is gone (it can vanish during the
turn), else run `claude` in a terminal (an update, a sign-in, or a script whose interpreter is not on the core's PATH).
Where: `apps/core/src/harness/claude.ts`.

<a id="codex-linked-worktree"></a>
### Codex gets a linked worktree's git metadata, not the shared `.git` root
Codex's `workspace-write` sandbox keeps `.git` read-only, and a linked worktree keeps its index, HEAD and FETCH_HEAD
in `<common>/worktrees/<name>`, outside the folder: fetch, add and commit failed with "Operation not permitted". When
Codex writes and the folder is a linked worktree, it now also gets that worktree's git dir and the common dir's
`objects`, `refs` and `logs` (`additionalDirectories`, which the SDK passes as `--add-dir` on resumed turns too).
Granting the whole common dir would open `config` and `hooks`, where one written line runs code outside the
sandbox the next time anyone uses git there, plus every other worktree's metadata. What stays failing, by choice:
anything that locks a file in the common dir's root, `config.lock` (setting an upstream) and `packed-refs.lock`
(deleting a branch; auto-maintenance prints it too, with exit 0). `refs` is one directory, so the agent can also move
other branches, `main` included: accepted. The git call drops inherited `GIT_*` variables, so a `GIT_DIR` cannot
point it at another repo. Where: `apps/core/src/harness/worktree.ts`, `codex.ts`.

<a id="shell-classifier"></a>
### A "reading" shell command is judged only when it is a simple one
The first classifier split commands on `&& || ; |` and trusted a list of programs: a newline, a single `&`,
`find -execdir`, `sort -o`, `git branch -D` or a path like `~/.ssh` slipped through as read-only. Now only simple
commands of reading programs with plain, project-local arguments run without asking; any other shell syntax,
quoting, variable assignment or outside path asks; destructive checks also run on a quote- and escape-free copy.
Commands get an environment without credential-looking variables, cannot name APX's home, and any command that
reaches APX's own API always asks. Where: `apps/core/src/tools/shell.ts`, `harness/env.ts`.

<a id="policy-follows-thread"></a>
### Inherited permissions follow the thread, not the run
Permissions inherited by a delegated agent were read from the run's `parent_run_id`. Turns that start later in the
same sub-thread (a finished background job, an answer after a restart, a delegation result) have no parent run, so
they ran with the agent's own, looser policy and a reset depth. Callers and depth now come from the thread's
ancestors. Where: `apps/core/src/engine/ancestry.ts`.

<a id="acp-ask-mode"></a>
### An ACP agent must be started in "ask" mode, or it acts without our policy
OpenCode's default configuration lets it edit files without a permission request, so the first real test wrote a
file the owner never approved. Each known ACP agent now says what puts it in ask mode (`OPENCODE_PERMISSION`,
`qwen --approval-mode default`); its requests then go through the same `decide()` rule as APX's tools, commands
classified like the `shell` tool's. Where: `apps/core/src/harness/acp/agents.ts`, `engine/executor.ts`.

<a id="acp-garbage"></a>
### What an agent process prints must never reach the core's own exceptions
A `null` line on an ACP agent's stdout made the reader throw inside the stream listener, which ended the whole
core; a closed stdin did the same through EPIPE. The reader now drops anything that is not a message object, guards
notification handlers and stdin, and caps line length. Where: `apps/core/src/harness/acp/rpc.ts`.

<a id="code-thread-paths"></a>
### In a code thread, where a tool points matters as much as what it does
Reads were allowed anywhere (Claude's Read/Glob/Grep, ACP "read" kinds) and could be fetched out without asking;
"auto" edits compared path strings, so a symlink or an edit to `.git/config` (`core.fsmonitor` runs at the next
`git status`) or to the agent's own `.apc` file escaped the policy. Paths are now resolved through links, reading
outside the folder asks, fetching asks in code threads, auto never edits `.git/`, `.apc/` or `AGENTS.md`, and APX
runs git with fsmonitor, hooks and external diff off. Where: `apps/core/src/engine/paths.ts`, `executor.ts`,
`changes.ts`, `harness/claude.ts`.

<a id="context-merge"></a>
### Thread context is merged, never rewritten from a copy
A turn read the thread's bookkeeping at its start and wrote it back whole at the end; a summary or a title written
in between by the background upkeep would have been lost. Writers now change only their keys over what is stored
(`threads.mergeContext`), and compaction runs once per thread at a time (two requests at once had summarized twice).
Where: `apps/core/src/domain/threads.ts`, `engine/upkeep.ts`.

<a id="system-notices"></a>
### A system message with only a notice rendered as an empty line
The chat drew system messages from their text parts only, so notices APX posts on its own ("paused", "summarized")
never showed. System messages now render their notice parts. Where: `apps/web/src/chat/Transcript.tsx`.

<a id="tainted-notes"></a>
### A note saved from outside content stays outside content
With total autonomy, `remember` ran without asking while a web page was in the turn; the note then reached later
turns as plain text, so those turns counted as clean and high-impact tools stopped asking. Notes now carry `tainted`
(set from the turn's live state; the owner's edit clears it) and tainted notes are shown inside an untrusted
envelope wherever they appear (turn preamble, `recall`). Likewise a paused delegation's result is logged wrapped, so
a summary of it stays untrusted. Where: `apps/core/src/tools/memory.ts`, `rpc/memory.ts`, `engine/engine.ts`.

<a id="aux-model-scope"></a>
### An auxiliary call only goes where the thread's turns may already go
Titles and summaries took the first API model of the router for every thread, so a thread kept on a local model
could have its transcript sent to a cloud API. The auxiliary model is now `model_aux`, else the API models that
thread's agent may use (its own, then the router's), and threads run only by Claude Code or Codex are not
summarized (their engine keeps its own transcript). Where: `apps/core/src/engine/upkeep.ts`.

<a id="stable-selectors"></a>
### A store selector must not build a new array
`useChannels((s) => s.persons.filter(…))` returned a new array on every read, which the store took as a change:
React re-rendered until it gave up (error #185) and the panel went black. Select the stored value and derive in the
component. Where: `apps/web/src/config/TelegramSection.tsx`.

<a id="pairing-owner-by-code"></a>
### Linking the owner's own address takes the code their phone received
"It's me" was a button on every pending request, which showed only the name the sender chose: a stranger who copied
the owner's name could be approved as the owner by mistake and then approve confirmations. The owner now types the
code the bot sent to their own Telegram; requests show the @username. Where: `apps/web/src/config/TelegramSection.tsx`.

<a id="channel-send-certainty"></a>
### Only a send that surely did not leave is retried
"fetch failed" also covers a connection reset after the request went out, so retrying it duplicated messages. Only
refused or unresolved connections are retried; everything else is "uncertain". A long reply rate-limited halfway
continues from the part that failed (`Presentation.skip`) instead of being dropped. Where:
`apps/core/src/channels/telegram.ts`, `delivery.ts`.

<a id="whatsapp-country-code"></a>
### A WhatsApp number gets its country code, and is checked before a send
WhatsApp accepts a message for any number and drops it when nobody has that number, so an agent sending reminders to
contacts saved the local way (`976 666 004`, no `51`) was told "sent" while only the numbers written with their
country code got anything. Numbers are now completed with the contact's or the owner's country when saved
(`contacts.address`) and with the line's own country before each send; Argentine mobiles get WhatsApp's `54 9`. The
adapter asks `onWhatsApp` before the first send to a number on a connection: a number without WhatsApp, or one that
cannot be made valid, fails the send ("not sent", with why) instead of being counted as sent. When WhatsApp's address
differs from the stored one, the contact's address and their chat move to it, so their answer lands in the same
thread. Where: `apps/core/src/channels/phone.ts`, `whatsapp.ts`, `delivery.ts`, `rpc/channels.ts`.

<a id="shell-symlink-cwd"></a>
### The shell's folder check resolves links
`shell` compared its working folder with the project's as written, so `cwd: "escape"` where `escape` is a symlink to
another folder passed the check and ran the command outside the project. Folder checks now go through one module:
`isInside` for paths already resolved, `insideReal` (links resolved) wherever a path comes from an agent. Where:
`apps/core/src/paths.ts`, `tools/shell.ts`.

<a id="cron-clock-change"></a>
### The next cron time is found on real time, never by setting local fields
Setting hours and minutes on a time inside the hour repeated when clocks go back picks the earlier instant, so the
"next" run came out before the current one and a routine ran back to back for an hour. `nextCron` now steps forward on
epoch minutes and only reads local fields; `nextTime` refuses anything not after `from`. Where:
`apps/core/src/domain/schedule.ts`, `engine/routines.ts`.

<a id="task-notice-transition"></a>
### A task notice is raised when the task starts waiting, not on every update
Every comment and turn re-sent `task.updated`; once the owner had read the notice, the next one created a fresh unread
notice and the Dock badge came back. The notice is now added only on the false → true change of `awaits_owner`
(`rpc/tasks.ts`); the bus listener only clears it. Where: `apps/core/src/engine/attention.ts`, `rpc/tasks.ts`.

<a id="date-field-commit"></a>
### Date fields commit on blur
A `date` input fires on each typed digit of the year (`0002-…`, `0202-…`); saving each one moved the task to 1902
and could send a real "Due" reminder. The field keeps a draft and commits on blur or Enter; the core also refuses
years before 2000 and anything but `YYYY-MM-DD` or an ISO date-time. Where: `apps/web/src/tasks/Commitments.tsx`,
`apps/core/src/rpc/tasks.ts`.

<a id="apx-cli-from-shell"></a>
### An agent's shell command that runs APX's CLI is always asked
Owner-only methods trust the client's `x-apx-actor`; `apx2 …` from the shell tool reaches the API without naming the
port, so the port check missed it. Running the CLI is now always the owner's call. Where:
`apps/core/src/tools/shell.ts`.

<a id="plugin-sandbox-escapes"></a>
### Plugins get an allow-list of modules and a fetch that checks the connected address
The first runner denied a list of network modules, but Node exposes others (`_http_client`, `_http_agent`,
`_tls_wrap`) and the global `fetch` could be fooled (a URL object that changes on its second read, a `Request`
subclass, `::ffff:7f00:1`), so a plugin without network reached APX's loopback API as the owner. The runner now allows
a short list of built-ins and replaces `fetch` with one built on `http.request` whose lookup checks the address it
actually connects to. Where: `apps/core/src/extensions/plugin-runner.mjs`.

<a id="plugin-host-limits"></a>
### A plugin cannot stall turns, crash APX or outlive its approval
A non-text context answer threw before the turn's `try` and left runs `working`; a flood without newlines grew a
buffer until APX crashed; a crash-looping context plugin let a second one be enabled and APX then failed to boot; a
reinstall while on kept the old process and its restart ran the new, unapproved files. Turn setup now fails the run,
lines are capped (the plugin is stopped), plugin start never throws, the one-context rule is checked against every
enabled extension, and every restart re-checks approval and fingerprint. Where: `apps/core/src/extensions/plugins.ts`,
`extensions.ts`, `engine/turn.ts`.

<a id="idempotency-per-caller"></a>
### A replayed key belongs to its caller, and shown-once results are never cached
The idempotency cache stored `clients.create`'s token in plain text and replayed a key to any caller. Keys are now
scoped to the caller (client, run or actor) and methods marked `replay: false` are not cached. Where:
`apps/core/src/rpc/router.ts`, `packages/protocol/src/methods.ts`.

<a id="optional-tools-and-channel-continuations"></a>
### Optional tool arguments and channel destinations remain explicit
Responses may normalize an omitted `strict` into a schema with all properties required. An optional worker then
became a mandatory placeholder alongside the named agent. The transport now sends `strict: false`; the executor
still validates arguments and rejects conflicting delegation targets before showing a successful action.
See [OpenAI's function calling guide](https://developers.openai.com/api/docs/guides/function-calling).

Total autonomy now applies to `ask` tools even when outside data is in context, matching the owner's explicit
selection; `always` still requires approval. Each run stores its reply destination, including room message references,
so queued inputs cannot redirect an earlier answer. Resumed approvals and asynchronous results inherit that destination.

Telegram connection timeouts, including aggregate IPv4/IPv6 connect failures, are retried because nothing was sent.
Timeouts after connecting remain uncertain and are never resent blindly. Where: `apps/core/src/providers/chatgpt-responses.ts`,
`tools/agents.ts`, `tools/policy.ts`, `engine/engine.ts`, `channels/manager.ts`, `channels/net.ts`.

<a id="owner-questions"></a>
### Questions to the owner must be answerable, and an agent can take one back
In v1 agents sent the owner's phone questions like "placeholder", "x", "?" or "DISREGARD: no decision requested", and
with no way to withdraw one they sent more to correct it. `ask_owner` and an agent's task comment that @mentions the
owner are now checked before anything is written or sent (too short, a stand-in, a note about another message), and
the refusal tells the model what to do instead; an agent's final answer in a task with such a text posts but does not
raise the owner's attention. `ask_owner withdraw=<id>` ends the agent's own open question as `withdrawn` without
telling the owner anything new; its card and tray entry close. Where: `apps/core/src/domain/owner-question.ts`,
`tools/owner.ts`, `engine/inputs.ts`, `engine/office.ts`, `rpc/tasks.ts`.

<a id="widget-module-check"></a>
### A widget's module scripts are checked by a child process, not in-process
`show_widget` and `edit_widget` refuse inline scripts that do not parse. Classic scripts compile with `vm.Script` and are
never run. Module scripts go to `node --check --input-type=module` on stdin: `vm.SourceTextModule` needs a Node flag,
and stripping `import`/`export` to fit `vm.Script` would be unsound. The child is the core's own binary, so under the
desktop app it is Electron with `ELECTRON_RUN_AS_NODE=1` inherited (checked with Electron 42: exit 1 and a
`SyntaxError:` line for a broken module, exit 0 for a good one). It runs off the event loop, all module scripts at once,
for at most 3 seconds, and any failure to run it passes the script. Where: `apps/core/src/tools/widget-syntax.ts`.

<a id="widget-first-paint"></a>
### A widget's page is read over the live socket
A widget opened in a chat right after the panel loaded stayed an empty box for seconds. Its frame paints within tens of
milliseconds once it has the page; the wait was the page itself. The panel sends some thirty calls over HTTP when it
starts, and a browser opens only six HTTP/1.1 connections to one host (the core is plain HTTP/1.1), so `surfaces.get`
queued behind the slow ones (update checks, usage, storage). Held three seconds by a proxy, a handful of those kept a
chat's widget blank for 2.7 s; read over the panel's socket it painted within 0.1 s of its card. `loadSurfaceDoc` now
reads over the socket while it is open, and over HTTP when it is not or closed meanwhile. Where:
`apps/web/src/data/socketCall.ts`, `data/live.ts`, `data/actions.ts`; test in `data/actions.test.ts`.

<a id="read-only-continuation"></a>
### apps-listing
Being an app and being listed in Apps were one flag (`surfaces.app`), so the owner's "Pin to Apps" turned a widget into
an app: green in lists and laid out fullscreen. `in_apps` now says where it is listed; `app` stays what it is, set when
it is made (`show_widget app: true`, the page's `apx-surface` app meta) or by its agent. The migration kept everything
in Apps there and left an app only what its page declares or its agent last made one: on the owner's data the page meta
alone would have turned an app made with `app: true` into a widget. Web pages were unpinned from boards in the same
migration: a page is a document, reached from its chat, its project's list and its own screen, not a board tile.
Where: `apps/core/src/db/migrations.ts`, `domain/surfaces.ts` (`placed`), test in `domain/surfaces.test.ts`.

### A consult opened read-only no longer keeps the work it leads to read-only
The super-agent asked a developer agent to look at a task read-only, then told the same session to go on and finish it
without naming a write policy. The session kept `read-only`, so the developer could neither run tests nor fix code, and
the task sat "in progress" overnight. A delegation that continues a free session and says nothing about folder or
writes now lifts a read-only session back to what caller, callee and project allow, in the same folder; one that asks
for read-only again keeps it. Where: `apps/core/src/engine/delegation.ts`, test in `engine/workers.test.ts`.

<a id="browser-dialogs"></a>
### A page's JavaScript dialog froze the agent's tab
An agent testing a delete button in its own app hit the page's `confirm()`: `browser_snapshot` and `browser_click` then
timed out on the desktop node and the owner had to accept it by hand. While a dialog is open the renderer runs nothing,
so every CDP command that reaches the page (the click's `mouseReleased` itself, the accessibility tree, `Runtime.evaluate`)
waits until someone answers. `CdpPage` now learns the dialog from `Page.javascriptDialogOpening`/`Closed`, returns
from an input command as soon as it opens one, shows it in the snapshot with `dialog-ok`/`dialog-cancel`/`dialog-text`
refs and answers with `Page.handleJavaScriptDialog`; anything else that runs in the page is refused with `conflict`
meanwhile. Electron (checked with 44.5) keeps its own message box for the dialog on screen after CDP answered it, so the
desktop node emits Electron's internal `-cancel-dialogs` on the tab's `webContents`, which aborts that box; if a later
Electron drops the event, the box stays (stale, harmless) and the page still gets the agent's answer. The headless
browser's click raced its 10-second load wait against 1.5 s and left the wait running, which could start Chrome again
after the tab closed; the wait itself is bounded now. Where: `packages/protocol/src/cdp-dialog.ts`,
`apps/desktop/src/main/browser/cdp.ts`, `apps/core/src/nodes/headless-browser.ts`; tests in `cdp-dialog.test.ts`,
`host.test.ts`, `headless-browser.test.ts` (real Chromium).

<a id="welcome-slides-seen"></a>
### The welcome remembers each slide, not one film

Up to 2.14.3 the welcome kept one id per device (`apx.corner.welcome`, last `whats-new-2.14.3`): a new id showed every
slide again, the ones already seen too. Each slide now carries the release it shipped in (`since`), the device keeps the
keys it has seen (`welcomeSeen`), and a slide stops showing two minor releases after its own (`slidesToShow`). The mapping
from that old id left with its slides. Where: `apps/web/src/shell/welcomeFilm.ts`, `WelcomeV2.tsx`, `data/cornerCards.ts`.

<a id="keychain-hex"></a>
### Signing in to the APX account said done, and APX stayed signed out

The browser said "signed in", but the panel showed no account. The session had been kept whole in the macOS Keychain;
the owner's name has an accented letter, and `security find-generic-password -w` prints any value holding something other
than printable ASCII (an accent, a tab) as bare hex. The session read back as 3,804 hex characters, `JSON.parse` failed and
the account read as signed out, without saying why. A value that only looks like hex (`deadbeef`) prints the same way, so
the store now asks `-g` once in that case: its `password: 0x…` marks the encoded form, and a quoted value is literal.
Signing in now reads the session back before it reports done (`session_not_saved` otherwise), and a session that is kept but
cannot be read shows as `unreadable`, so the panel offers to sign in again. Where: `apps/core/src/secrets-stores.ts`,
`account/session.ts`; tests in `secrets.test.ts` (a fake `security` that prints the way the real one does) and
`account/session.test.ts`.

<a id="held-task-answer"></a>
### An answered card stayed waiting for hours behind its task's own wait

The owner approved an agent's card in a task chat and the turn never went on: no step, no deadline, and every later
message in that chat queued behind it until the turn was cancelled by hand. The agent had marked its own task
`awaits_owner` earlier (a separate manual wait). An answer bound to a task is only delivered once all of that task's
waits are cleared, so it was kept; but delivery had also stopped the turn's own wait timer, and the run's deadline is
held while a card waits. The only ones who could clear the wait were the owner, who did not know about it, and the
agent, whose turns were queued behind the held one.

**Rule:** a turn never waits on an answer that another of its task's waits holds. When the owner answers and the task
still waits on something else, the listening turn ends at once (to it the card reads as unanswered, with a text saying
why and that it may clear a wait it set itself); the answer stays recorded with the task and wakes the agent in exactly
one new turn when the task stops waiting, as after a restart. Nothing the answer approved runs through the hold.

**Where:** `engine/input-delivery.ts` (`deliver`), `engine/inputs.ts` (`ask`), `domain/inputs.ts` (`Asked`,
`HELD_ANSWER`); tests in `engine/task-owner-input.test.ts`.

<a id="voice-module-sources"></a>
### The phone's release shipped without the voice it advertised

2.18.0 announced waking the super-agent by voice on the phone, and its APK had none of it: no listening service, no
call screen. The module's Kotlin sources lived under `apps/mobile/modules/apx-voice/android/`, which the phone app's
`.gitignore` hid at the time (its `android/` rule caught every folder of that name, not only the generated project).
Local builds used the files on disk and worked; the commit, and so CI's release build, never had them. Removing the
worktree then deleted the only copy, and the files were rebuilt from the session that wrote them.

**Rule:** every file of a local native module is in git. `pnpm check:native` (in preflight) fails when a module's
source under `android/` is untracked or ignored, or when a module `expo-module.config.json` declares has no tracked
source.

**Where:** `scripts/check-native-modules.ts`; tests in `scripts/check-native-modules.test.ts`.

<a id="store-page-cache"></a>
### The store read nearly every page from the disk

The core opened the store with SQLite's default page cache, 2 MiB, over a file of more than 2 GB. Each read the
panel, the phone, a turn or a chat search made fetched almost all of its pages again from the operating system, and
on a machine short of memory that meant the disk: a 30-second sample of a busy core spent 8.8 s in `pread`. An hour of
reads recorded on a copy of that store (30 turns, 45 chat searches, 120 chat-list reloads from the phone, 60
process-panel opens; 1,110 statements) missed the page cache 438,000 times at 2 MiB, 168,000 at 8 MiB, 35,000 at
32 MiB, 25,000 at 64 MiB and 17,600 at 128 MiB or more, which is every page that hour touches once. The process
footprint was 13 MiB at 2 MiB and about 105 MiB at both 32 and 64 MiB.

**Rule:** the store keeps 64 MiB of pages in memory (`PRAGMA cache_size = -65536` in `openDb`), about one hour's
working set. A bigger cache barely reads less; a smaller store never fills it. The cache only fills with pages that
were read, so a new install's memory does not change. Memory-mapped reads (`mmap_size`) were not measured: the
platform `sqlite3` used for the replay ignored the setting.

**Where:** `db/db.ts` (`openDb`, `STORE_CACHE_KIB`); test in `db/db.test.ts`.

<a id="retention-beat-freeze"></a>
### The core froze for minutes in store retention's beat

The owner's core stopped answering twice in a day: no `/health`, nothing in the log for minutes, the process in
uninterruptible I/O until it was restarted. A sample showed the main thread under a timer in one `StatementSync.all`,
reading B-tree pages one `pread` at a time while it walked an index and looked each row up in its table. The store was
2 GB (`model_log` 1 GB, `steps` 570 MB) on a disk 97% full, so almost nothing stayed in the page cache. The WhatsApp
reconnects just before each freeze were a coincidence: the freezes came about 20 minutes after a restart.

The beat of `store-retention` counted as work only the runs it compacted and the chat views it measured. Every other
run past the 14 days was looked at on every beat: 6,091 runs that could go no further yet, each one's model log rows
found through `model_log_run_seq` and read from the table for their chat (about 100,000 random row reads a beat), and
after a restart each chat's view was measured again with up to 2,000 rows each. On a copy of the store a beat ran
10,000 to 24,000 statements and read 10,000 to 45,000 rows, growing beat after beat; warm on a fast disk it took
0.6–2.5 s, cold on the full disk it took minutes. Picking the due runs also read every finished run's row, because
the planner preferred `runs_memory_completed` to `runs_trimmed`.

**Rule:** a background beat bounds what it reads, not only what it changes. Retention counts each run it looks at and
each chat view by the log rows it read, and keeps where it stopped for the next beat. On the same copy the initial
bounded beat ran about 600 statements and returned 2,000–5,000 rows; that did not measure SQLite's internal work.
The first covering index still sorted all eligible candidates before applying `LIMIT`.

Candidate selection now uses two ordered covering partial indexes: `runs_retention_due` orders finished runs by
trim level and end time; `runs_retention_compactable` contains only finished runs below the final trim level and
orders by end time and id. The reads explicitly select these indexes, so planner estimates cannot substitute a
whole-range sort. The next page seeks the composite `(ended_at, id)` key, including when many runs share an end
time. Each selection visits at most its page limit plus a boundary entry after the B-tree seek, without table
lookups. This bounds candidate selection, not wall-clock latency: cold disk reads still take time, constructing
the indexes at migration walks the store, and reading a selected run's logs or one chat view can exceed a beat's
remaining row budget before the engine can check it again. An explicit unbounded retention pass still walks all
pages.

**Where:** `engine/store-retention.ts` (`compactRuns`, `viewOf`), `domain/retention.ts` (`due`, `compactable`),
`db/migrations.ts` (`runs_retention_due`, `runs_retention_compactable`); tests in `engine/store-retention.test.ts`,
`domain/retention.test.ts` and `db/hot-query-plans.test.ts` (ordered covering plans and two-column cursor seeks).


<a id="search-chats-freeze"></a>
### Every chat search froze the core for seconds

After the retention fix the core still stalled every few minutes: the panel showed an empty chat until a reload,
WhatsApp dropped its connection for missed keep-alives, and embeddings timed out all at the same millisecond. A CPU
profile put most of the busy time in one statement: `search_chats` looking for tool calls. It matched each word with
`LIKE '%word%'` over `steps.tool || steps.args` in every chat the agent could read, which since D-271 is every chat
of the owner. On a store with 195,000 steps (590 MB, most of it kept outputs stored in the same rows) each search
read every step of those chats: 0.2–1.8 s on a warm copy, 8–22 s on the owner's machine under memory pressure, about
45 times an hour while agents worked. The tool's 5 s deadline could not stop it: the statement is synchronous. The
hot-plan test did not see it, because the plan reached steps through the per-run index rather than a `SCAN`.

**Rule:** a search over a growing table goes through an index of its words and reads the table only for a bounded
set of candidates. Tool calls have a word index (`steps_fts`, contentless, like `messages_fts`) over the tool name
and the decoded keys and values of its arguments (first 4,000 characters), so a command's escaped line break does
not glue words together. `steps_n` numbers each call and keeps its run and chat, so the chat filter happens inside
the index; triggers keep it on insert, on a call written again with the same `call_id`, on delete and when a turn
moves to another chat (joined chats). The search takes the 200 newest matching calls in the reader's chats from the
index, then checks each word against the stored text as before, so a hit is always an exact match; a word found
only in the middle of another (`deploy` in `redeploy`), or past the indexed part of a long argument, is no longer
found. On a copy of that store the search over all its chats takes 2–12 ms; building the index at migration takes
about 13 s once.

**Where:** `domain/runs.ts` (`searchSteps`), `db/migrations.ts` (`steps_n`, `steps_fts` and their triggers); tests
in `domain/step-search.test.ts` (results, index upkeep, a plan driven from the index that reads steps only by id),
`db/migrations.test.ts` and `db/hot-query-plans.test.ts`.

<a id="message-recall-reads"></a>
### Each owner turn read thousands of messages to recall a few

An audit of every read the core makes, run on a copy of a store of 2.3 GB, ranked the per-turn chat recall first.
Before an owner turn, `recallChats` asks the message word index for the owner's earlier words in the agent's chats.
The query matches any of up to 12 words, so a five-word message matched 3,224 messages. Each match read its whole
message row to check the chat and the author, and then the query kept 47. That was 4,097 pages (16 MB) per turn and
212 ms with the file already in memory. With the core's 2 MB page cache and the machine short of memory it went to
disk, beside the other reads of the same turn. `search_chats`' message search had the same shape with fewer matches.

**Rule:** the word index's numbering table (`messages_n`) keeps each message's chat, run and whether the owner wrote
it. Recall and search filter and rank inside the index, take the best `limit`, and read only those messages. A trigger
keeps the chat and the owner flag when joined chats move a message or a hand-over rewrites its author. Within one
score, the index breaks ties by insertion order and the result by time, so the same messages come back. The same
recall now reads 47 messages (867 pages), about 34 ms cold. Filling the columns at migration took 2.2 s on that copy.

**Where:** `domain/messages.ts` (`ranked`, `search`, `recall`), `db/migrations.ts` (`messages_n` columns,
`messages_fts_ai`, `messages_n_moved`); tests in `domain/message-search.test.ts` (results, upkeep on join and delete,
a plan that reads messages only after the limit) and `db/migrations.test.ts`.

<a id="store-read-audit"></a>
### Reads that walked a whole table for a few rows

The same audit drove every store method with real ids on a copy of a 2.3 GB store (8,300 chats, 52,000 messages,
57,000 commands, 390,000 model-log rows). It also drove the office beat, the panel's and phone's list calls and a turn's
context, with the sqlite3 CLI's per-loop row counts and page-cache misses for each statement. These reads went through
the whole table, or through an index that still visited every row, to return a handful:

- A chat's commands for its processes view (`jobs.ofThread`, on every command update while the view is open) had no
  index on the chat: 57,474 rows and 8,802 pages for 50, 532 ms cold. `jobs_thread (thread_id, started_at)` makes it
  a search of 70 rows, about 1 ms; deleting a chat finds its commands the same way.
- A chat's delegated chats (`threads.descendants`, eight times when the panel opens a chat with sub-chats) were found,
  then joined back to `threads` ordered by time, and SQLite chose to walk `threads_updated`, every chat, to meet
  them: 8,300 rows and 1,674 pages for 13. The descendants now drive the join (`CROSS JOIN`): 11 lookups, 50 pages.
  The hot-plan test missed it because it counted only `SCAN t`, not a walk of a whole index (`SCAN t USING INDEX
  i`). It now counts both, except a paged read's ordered walk, which stops at its limit, and a partial index.
- Each channel delivery asks which send is a message's last (`outbox.latestFor`). With no index on the message it
  walked every send by time: 3,845 rows and 555 pages for one. `outbox_message (message_id, created_at, id)`, partial
  on sends that have a message, makes it one lookup, 20 pages.
- A task's chats (`threads.byTask`: the stall check for each working task every 10 minutes, opening a task, the task
  evidence tool) started from `coalesce(t.task_id, task.id) = ?`, which no index can answer: every chat, 2,014 pages, for
  one. The start is now two halves, the chats that name the task and the task's own chat, each read through its index.
  The same 632 tasks of that store give the same chats.
- Before each owner turn the chat recall listed every top-level chat (2,329) and checked each one in code, three
  context reads apiece (5,400 statements), to keep the 633 the agent may recall from. `threads.recallable` reads in SQL
  only the chats of the turn's place that the agent is in, with no engine, no parent and the owner or no contact
  speaking, which are conditions the check requires anyway. The check still runs on what is left. The same chats for
  73 agent/chat pairs of that store; with the message fix above, recall went from 372 ms cold to 65 ms.

**Rule:** a read that runs on a beat, a panel refresh or a turn reaches a growing table through an index that
matches its filter and order. The hot-plan test lists those reads and fails on a scan of a growing table.

**Where:** `db/migrations.ts`; `db/hot-query-plans.test.ts`.

<a id="followup-fingerprint"></a>
### Follow-ups blocked by an edit to the agent

Until D-301 a saved follow-up's fingerprint hashed the whole agent and project rows. In the owner's store 3 of 19
follow-ups ended blocked this way after edits to the agent's model or instructions, among them a reminder to check the
fridge; the only sign was the receipt far up the chat changing to "Couldn't continue". The fingerprint now covers only
what the agent may do. `legacyContinuationAuthority` keeps the old hash so follow-ups saved before the change are stamped
anew instead of blocked; follow-ups wait at most 7 days, so it can go once 2.20 ships.

<a id="merged-decisions"></a>
## Panel

<a id="blank-chat-window"></a>
### A chat window with nothing in it but its bar

Three times a chat was in the page with no size: its header, words and composer were there and nothing was drawn. In a
room when its card changed (fixed with a flex box around the chat), in a window when its side panel opened (fixed with
`contain: size layout`) and, on 2026-12-27, in one of two windows after going away and coming back, until something new
arrived in that chat.

The first two fixes moved the symptom. The cause was `container: chat / inline-size` on `.chat`, added for one rule that
hid a word in a narrow header: Chromium leaves a query container's contents for when it measures the container, and can
skip that when only what is around it changed. With both earlier fixes taken out, the room test failed every time with
the container and passed every time without it. The third case was seen in the desktop app and never reproduced in a
test, so its cause is inferred from the other two.

The chat is not a query container any more; what depends on its width uses the window or the split. A routine's chat
had the same defect waiting: only its rail of runs is measured now, in a layer apart from the messages.
`e2e/specs/split-return.spec.ts` keeps it so.

## Decisions merged into a later one

The text of each, as decided. The rule in force is the entry it was merged into, in
[DECISIONS.md](DECISIONS.md); nothing here is current.

<a id="merged-d-237"></a>
### D-237 — 2026-11-16 — The super-agent does the work; helpers bring results back to it

*Merged into [D-322](DECISIONS.md#d-322) on 2026-12-18.*

Tasks already have one agent that owns the work, with workers of its own and teammates who only review (D-131). The
super-agent's chat did not: its line said "do it yourself or delegate it to the right agent", and each hand-off lost
something on the way. A teammate cannot see the super-agent's own memory, its access to the owner's browser or the
conversation: the owner wrote "insta scrap", the super-agent read the scraper, handed it to a teammate, and the note
that already had a tested way to do it stayed in its own memory; another teammate got blocked on a login the
super-agent then did itself.

- **Small and medium work it does itself** (`systemPrompt`, the secretary's line in `engine/context.ts`): with its
  own tools, memory and browser. It hands on only long work that belongs to one project, to that project's own agent,
  with its notes, links and the owner's words, and finishes the request with what comes back. Several requests with no
  way given still get its pick in a line (a task each, a plan, or itself).
- **A result is the caller's to finish**: a `delegation_result(s)` turn says to finish the owner's request with it,
  what is left being the caller's, before telling the owner what matters.
- **WhatsApp's hand-off goes to a worker of its own**: the owner's WhatsApp turn keeps only note and message tools
  (`turn-tools.ts`), so tool work is handed on; it now goes to a worker (the caller itself under a brief, with its
  memory and browser) instead of a teammate.
- **Unchanged**: reviews by teammates, task assignment, `delegate` as the one way agents talk (AGENTS.md rule 2), and
  the shared rule every agent reads (now "long" instead of "substantial" independent work).
- **The secretary profile** says the same ("do the work yourself; hand only long project work to that project's
  agent").

The realistic owner's prompt budget goes from 8,150 to 8,250 chars (8,222 now); the default turn's system prompt is
6,047 (`rules/PROMPT_SIZE.md`).

Rejected: copying the super-agent's notes into every delegated brief by code (it chooses which notes matter; a blanket
copy costs tokens on every hand-off); taking `delegate` away from the
super-agent (long project work and a worker on WhatsApp still need it).

<a id="merged-d-238"></a>
### D-238 — 2026-11-17 — What fits this turn is done in it; a task is for work that outlives it

*Merged into [D-322](DECISIONS.md#d-322) on 2026-12-18.*

The owner wrote in Home "open my Chrome, go to Instagram, TikTok and LinkedIn and check if I have notifications". The
super-agent ran `task_list` and `task_create` (self-assigned) instead of acting: the task's run took about 70 s, the
answer came back to Home afterwards, and the hand-off added about 20 s and a second run to a one-minute check. Other
times it acted directly on the same kind of request, so the owner could not predict which. Two causes:

- **Home's computer line read as "no screen in Home".** The line an allowed agent reads in Home said "Computer: not
  used from Home… create a task". It means the shared Linux computer (D-154), but the owner's own Mac (`screen_` tools,
  their browser) is called "computer" too, and the task's brief said so: "use screen_* in a task session, not Home".
  The line only shows when the agent is allowed the Linux computer, which is why the behaviour changed between owners
  and days. It now names the shared Linux one and ends "Their own screen and browser are not it: use them here."
- **The rule was a slogan, not a test.** "An action request gets action… Track and start long work" left "long" to the
  model. The rule is now one line every agent reads, and the first clause of `task_create`:

**Do now what fits this turn, not as a task.** A task is for long work, another agent's work, a later start, a
promise to track, or when the owner asks for one. `task_create` opens with "Not for what the owner waits for here and
fits this turn: do it now." (before its `task_list` check, so a quick request no longer reads the board first).

Unchanged: self-assignment still moves the current work into the task's chat (2.11.1), long project work still goes to
its agent (D-237), WhatsApp's narrow turn still hands tool work to a worker, and a task's own agent still carries it to
delivery (D-208).

The realistic owner's system prompt is 8,249 chars (budget 8,250, not raised: the line was shortened to fit); the
default turn's is 6,074 and its tools 16,332 (`rules/PROMPT_SIZE.md`).

Rejected: blocking a self-assigned `task_create` in Home by code (a long check, or one the owner asked to track, is a
fair task); a time estimate in the rule (the model cannot measure it before acting, and "fits this turn" is what the
owner sees).

<a id="merged-d-309"></a>
### D-309 — 2026-12-13 — Agents do the work; handing it on is found when the owner asks

*Merged into [D-322](DECISIONS.md#d-322) on 2026-12-18.*

*Revisits [D-233](DECISIONS.md#d-233)'s "delegation stays direct" and builds on [D-237](DECISIONS.md#d-237) and [D-238](DECISIONS.md#d-238).*

*Amended by [D-320](DECISIONS.md#d-320) (2026-12-16): the super-agent offers work apart the owner did not ask for (a card), and the
core holds it to that.*

D-237 and D-238 asked the model, in the prompt, to do small and medium work itself and to open a task only for work
that outlives the turn. A month of one owner's office after them (2026-11-13 to 12-13, about 7,900 turns) showed the
lines did not hold: only 1,859 turns were the owner's; 2,449 were agents asked by other agents and 1,292 more woke a
caller with their result. A delegated turn read about 1.6M input tokens and made 32 tool calls on average, twice an
owner's turn. 80 of the 114 open tasks had been created by an agent, and a single task gathered 122 turns while what it
still needed was the owner's. With `delegate` and `task_create` in every turn's list, handing on was the default move.

- **Found, not sent**: `delegate` and `task_create` join APX's tools named in `tool_search` (`OWN_GROUPS` in
  `tools/mcp-bridge.ts`), under "Another agent or a task for later, when the owner asks". They are called by name as
  before, with every check, card and confirmation of their own; nothing is lost, the model just stops seeing them as
  its first option.
- **The line every agent reads** says "Do the work yourself. Delegate (tool_search) only when the owner asks, or it
  needs another agent's tools, project or session".
- **The task line says the same** (`engine/context.ts`): "Do the work in this turn. Open a task only if the owner asks
  for one, or to start or track something later." It replaces D-238's "a task is for long work, another agent's, a
  later start, a promise to track, or if asked", which still invited a task as a first move while `task_create` is
  found only on request. The secretary's "pick (a task each, a plan, or yourself)" drops "a task each", and
  `task_create` ends its opening with "Only when the owner asks for a task, or to start or track something for later".
- **Unchanged**: a turn whose tools are named one by one keeps them direct, so WhatsApp's hand-off to a worker
  (D-237) still sees `delegate`; reviews, task assignment and `delegate` as the one way agents talk (AGENTS.md rule 2).

- **One message everywhere**: a review of the prompt after the first change found other texts still saying "capture",
  "coordinate" or "delegate" as a default move, so the two lines were not alone. They now say what the shared line
  says. The secretary's line drops "small and medium work yourself… hand on only long work of one project" (a size of
  work is not a reason): it does the work and what it hands on carries its notes. The secretary profile
  (`examples/profiles/secretary`) drops "Capture by default", "coordinate the other agents" and "anything owed to the
  owner becomes a commitment". The `[agents]` block is "Other agents here and what each owns", no longer "Agents you can
  delegate to"; it is still built once per roster and byte-stable. WhatsApp keeps its hand-off: its tools are notes and
  sends only, so work needing other tools needs a worker, which is the shared rule's "another agent's tools".
  `search_chats` and `read_chat` with no match point at `read_chat` by agent instead of `list_agents` and `delegate`;
  Home's computer note says only a task's chat reaches that computer; a reviewer's return asks the author to do the
  fix, not to "coordinate other eligible work"; `plan_continue`, an owner's comment on an unassigned task and a
  delegate's "the rest is another agent's" no longer suggest handing on.
- **`task_update` with `assignee` is the same door**: giving a task to another agent starts its session, which is
  delegating. In `task_update` itself, an agent's task goes to another agent only when the owner's words (this turn's
  message, an owner comment handed on as the turn, or the task's saved request) name that agent, or the task is in a
  project the target works in and the caller does not. Otherwise it is refused with "do this work here yourself" and
  when it would go. It stays in the tool, not in `tool_search`: `task_update` stays direct for status, plans and
  reviews, hiding it would hide those too, and only a check on the call can refuse one argument with a reason. Tasks the
  owner made keep [D-295](DECISIONS.md#d-295)'s path, and a hand-off for review or its return is not a transfer.

A default turn's tools went from 17,606 to 14,129 chars (13,541 was written here before; the budget test measures
14,129 for that commit) and its system prompt from 6,073 to 6,026. After the second pass: system prompt 5,976, tools
14,168 (`task_update` says "another agent only if the owner asked") (`rules/PROMPT_SIZE.md`). Measured after: the share
of `a2a` and `a2a_result` turns, of tasks created by agents, and of `task_update` calls refused for a hand-off.

Rejected: removing either tool (long project work and the owner's own "make it a task" need them); a code cap on
delegations per turn (D-096 already queues past two at once; the problem is the first one, not the third).

Docs impact: updated `rules/PROMPT_SIZE.md` and the Delegation section of `concepts/agents.mdx` under
`apps/docs/src/content/docs/` in English and Spanish. The second pass updates the same section and the secretary's card there.

<a id="merged-d-312"></a>
### D-312 — 2026-12-13 — Agents propose tasks; a task's turn reads a light task

*Its first half was merged into [D-322](DECISIONS.md#d-322) on 2026-12-18; the task block is still
[D-312](DECISIONS.md#d-312). The whole entry as decided:*

*Builds on [D-309](DECISIONS.md#d-309) and [D-310](DECISIONS.md#d-310); revisits [D-271](DECISIONS.md#d-271)'s "a helper may open the work it finds" and
[D-187](DECISIONS.md#d-187)'s task block.*

*Amended by [D-320](DECISIONS.md#d-320) (2026-12-16): a helper carrying on the owner's order, relayed through delegations, creates
tasks that start.*

Over one owner's last 30 days, 330 of 353 tasks (93%) were created by agents, 237 by the super-agent; one Android task
was rewritten 228 times, and every turn on a task carried its whole brief, up to 6,000 characters of the owner's words,
a 4,000-character plan, transferred findings and about 2,300 characters of how-to, each repeated in the chat's history.

- **Proposed by default** (`ownerOrdered` in `domain/task-asked.ts`, used by `task_create`): an agent's task is a
  normal one only when the owner's own words started the turn (their message, or their answer in a turn they asked),
  or the turn runs a routine they set up (a `routine` chat) or a Flow step they built (`flow_step`). Any other, a
  helper's included, is `proposed`: it starts nothing, and the agent is told to say what it proposed. Work APX starts
  on a task the owner gave or accepted is not their asking for another (`task_assignment` without their message); their
  comment on the task is (its `message_id` now rides on the turn). The same title proposed again by the same agent
  while the first waits is not created twice. The contact
  request tool keeps its own path (a task waiting for the owner, not work to start).
- **Accepting**: the board's **Accept**, as before, or the owner's yes in chat: `task_update accept: true` sends
  `proposed: false`, which `tasks.update` takes from an agent only in a turn the owner's words started (`ownerSaid`),
  never from an outside app's chat. Accepting thaws the task (D-310) and starts it.
- **A light task block** (`taskBlock` in `engine/office.ts`): the task's title, an excerpt of the owner's words (900
  chars, the first ones lead), **Done when** (the existing `goal` field, "what the owner checks to call it done"; no
  new field), the first 600 chars of the brief, its state, and the plan as the count done, the last step done and
  what is left (700 chars). History, comments, attachments, other sessions and the rest stay on the task for
  `task_get`, which the block names. Findings transferred with a self-assigned task open only the session's first turn. How to work a
  task (`TASK_WORK` in `engine/task-guide.ts`) moved to the task chat's system prompt (`Sections.task`), told once and
  byte-stable per chat (rule 12).
- **Measured, and kept so** (`engine/task-context-size.test.ts`): the block a task's turn reads went from 14,786 to
  3,267 chars on a heavy task (3,000-char brief rewritten 40 times, three 1,500-char owner messages, a 40-step plan, 40
  comments, three other sessions) and from 4,283 to 1,007 on a typical one; the test fails past 3,400 and 1,200.
- **`task_comment` stays gone** (removed with [D-308](DECISIONS.md#d-308)'s main session): no tool, skill, Flow list or review
  scenario names it for agents; the owner's own comments on a task keep their path in the panel, and stored comments
  stay readable through `tasks.get` and `task_get`.

Rejected: a new "done when" field (the goal already is it, and two fields would drift); dropping the owner's words
from the block (they outrank the brief, D-187: an excerpt stays); counting a helper's task as asked because the turn
that delegated it was the owner's (that chain is the loop this closes; the owner's agent may accept it in that turn).

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish, and the `apx`
skill's `tasks say` line in `apps/terminal/skills/apx/SKILL.md`.

<a id="merged-d-320"></a>
### D-320 — 2026-12-16 — The owner's order reaches whoever carries it on; work apart they did not ask for is offered

*Merged into [D-322](DECISIONS.md#d-322) on 2026-12-18.*

*Amends [D-312](DECISIONS.md#d-312) and [D-309](DECISIONS.md#d-309); builds on [D-315](DECISIONS.md#d-315) and [D-319](DECISIONS.md#d-319).*

Three things the owner found in one evening of CRM work. They told their super-agent "let's do all the pending ones";
it handed the work to the project's lead, whose result turn handed a part to a QA agent, whose task landed as a
proposal (`proposed`) because only the turn's own origin was read. The owner accepted three such proposals that night
and nothing ran: none had an assignee. And, over the last days, the super-agent never once asked before handing work
on or opening a session; it just did.

Evidence, from the owner's store, 2026-12-13 to 2026-12-16 (read-only): 461 runs of the super-agent, 203 started by the
owner. 44 runs called `delegate` (62 calls): 10 from the owner's own turns, 25 from turns hearing a delegation's
result, 6 from turns hearing several, 2 from a background command's end, 1 from a task's result. `start_session` ran
in 2 owner turns, `task_create` in 6 runs (5 the owner's), creating 7 tasks of which only one was a proposal (from a
check, not an offer). Of the 16 owner turns that opened work apart (delegate, session or task), 2 asked for it in
words ("una sesión aparte, una tarea aparte"; naming the lead). The other 14 were requests like "can you check it and
make it work?", "why did this happen?", "go with all the fixes". The super-agent's 6 `ask_owner` calls were about the
work itself; none offered a session or a task. The rule was already in its prompt ("Delegate only when the owner asks,
or it needs another agent's tools, project or session"): the exception covered nearly every project request, and
`delegate` sat one `tool_search` away (D-309; 189 searches in those days, 118 runs).

- **An order relayed is the owner's** (`ownerOrderRun` in `domain/task-asked.ts`). A task is the owner's
  (`ownerOrdered`) when the turn creating it, or one up its chain, took the owner's own words: the turn that delegated
  to it (`agent` origin), the turn whose delegation result it hears (the result's run's parent), the turn that started
  the background command whose end it hears (`job`), and the owner's turn whose plan it goes on with
  (`plan_continue` with `after: "owner"`). At most eight turns up, each once. Never through an outside app's chat, and
  never through a task given to an agent (`task_assignment`): working a task is not an order, as in D-312. A chain
  that starts at a routine, a check, mail or the agent's own idea has no owner's words: a helper's task there stays a
  proposal. The owner's messages a running turn takes mid-turn (steered) are now kept on the run
  (`input.owner_messages`): in the incident the owner's order went into a turn a background command had started, and
  nothing durable said so. `ownerSaid` counts them too, so a yes said mid-turn accepts a proposal.
- **Accepting needs someone, as [D-319](DECISIONS.md#d-319) says.** The owner accepted three proposals with nobody on them and
  nothing ran. D-319 already makes acceptance name who does the work (or save a capture), so an accepted proposal is
  never left with nobody; guessing the agent from who proposed it was dropped in favour of that choice.
- **Work apart is offered unless asked** (`offerFirst` in `domain/separate-work.ts`). In a turn carrying on the owner's
  order, the super-agent's `delegate`, `start_session` and `workflow` do not start when the owner's words in that
  order (their message and up to two before it, what they said mid-turn, or their answer) neither ask for work apart
  ("delegalo", "que lo haga…", "en paralelo", "una tarea/sesión aparte", "hand it over", "a new session"…, accents and
  case ignored) nor name another of their agents. The tool answers how to offer instead: `task_create` with
  `propose: true` and the agent as assignee, the D-315 card, whose **Accept** is the owner's "new session"; and that
  a yes to the offer is `task_update accept: true` in that turn. A `task_create` with an assignee and no later start
  in such a turn is a proposal on its own. Asking an agent again whose session is open in the chat goes on, so does
  a resumed workflow. Routines, Flows, checks and tasks the super-agent was given keep their way (no owner's order up
  their chain), and so do other agents (a project's lead hands work to its team).
- **One line of prompt changed**, 4 chars shorter: "Another agent, task or session only if the owner asks; else offer it:
  task_create propose:true, its agent as assignee, shows them a card to accept." The system prompt is 6,064 chars
  ([PROMPT_SIZE](PROMPT_SIZE.md)).

Rejected: a protocol-only confirmation that turns one delegated result into one task of the owner's (tried on a branch, with no control the owner could reach, so the CRM case would still stall); asking with `ask_owner` (a card that blocks the turn, and an answer that starts nothing by itself; the
proposal card starts the work on Accept, D-315); a model call to judge whether the owner asked (a second call per
hand-off, and the words that ask are few and plain); an argument where the agent quotes the owner's ask (it quoted
any request as one); following the chain through tasks given to agents (D-312's loop, a task's agent opening tasks
without end); counting a short "yes" after an offer written in prose (a "no" reads the same to a pattern: the offer
goes as a card, or is proposed and accepted in that turn).

Risks kept in mind: a word list misses some ways of asking and other languages (the tool's answer says how to offer,
and the owner's Accept or a named agent goes ahead); a common word that is also an agent's name lets a hand-off
through, as before this change.

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish, and
`rules/PROMPT_SIZE.md`.
