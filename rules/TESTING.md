# Testing and runtime verification

Only commands that exist. Report each level separately; anything not exercised is `UNVERIFIED`.

## Fix regression contract

Apply this to product fixes and test repairs (AGENTS.md rule 24). Documentation-only edits need relevant link,
command and static checks; they do not require rerunning application suites unless executable behavior changes.

1. **Map the failure before editing.** State the trigger, expected result and observed result. Trace entry point →
   protocol/operation → state or side effect → affected clients. Find existing tests for that path and its callers;
   an existing test file is not evidence that the broken behavior is asserted.
2. **Prove the regression.** Prefer a focused test that fails on the old behavior for the reported reason and passes
   with the fix. Keep the test and fix in the same change. If reproducing the original failure is unavailable or
   unsafe, record the limitation and the strongest substitute evidence; do not claim a red run that never happened.
3. **Assert an observable contract.** Check returned/persisted data, emitted events, visible UI, protocol arguments,
   exit status or resource cleanup as appropriate. A successful import, render, snapshot or mock call alone does
   not prove an action works. Mock hardware, transport and external services at their boundaries; keep the logic
   under test real. Validate recording-client requests against the real protocol registry.
4. **Protect the affected seam.** Add the relevant cases below, including the failure or lifecycle transition that
   caused the bug. Extend shared contract tests and affected consumers when changing shared code; testing one
   client alone does not establish compatibility for the others.
5. **Repair the cause, then integrate.** Classify a failure as product behavior, an intentionally changed contract,
   fixture/test defect or environment failure before changing expectations. For an intentional contract change,
   explain the before/after behavior and update producers and consumers together. Preserve unrelated assertions.
   Never resolve a red test by skipping it, swallowing its error, removing its meaningful assertion or weakening
   a timeout, budget or gate. Synchronize on real completion/events with bounded waits instead of arbitrary sleeps.
6. **Verify the resulting change.** Run the focused regression, affected suites and required repository gates.
   After a merge or conflict resolution, rerun the affected path on the integrated state. Broaden or repeat checks
   when changes, failures or unresolved risks justify it; unchanged passing suites need no repeated runs for counts.

| Changed seam | Regression evidence to include when affected |
|---|---|
| Core / protocol / SDK | Params and result shapes, errors, persisted effects, auth/scope and idempotency; HTTP/WS parity when transport behavior changes. SDK cancellation, timeout and connection failure must settle and close resources. |
| CLI | Exact protocol intent and meaningful output/exit status; failure cannot print success or leave sockets/processes open. Keep command quoting and fixtures portable. |
| Web / mobile React | Mount the real hook or component, trigger the user action and assert its result plus failure recovery. Preserve drafts and unrelated/concurrent state; test duplicate submissions when the action can be repeated. |
| Async chat / task / routine / preferences | Resolve requests out of order, switch entity or request scope, fail a later operation and unmount while pending. Old responses cannot overwrite the current entity or latest confirmed state; acknowledgements cannot erase newer live events. |
| Subscriptions / reconnects | Remove the exact listeners, cancel timers/retries and close late connections after cleanup. Revoked credentials must stop reconnecting and unpair once. |
| Desktop / preload | Strip native event objects, return working unsubscribe functions and test native restore/minimize/focus transitions in Electron. A renderer-only check or forced focus is not native transition proof. Native node revocation must fence calls immediately and end its transport without waiting for a peer's closing handshake. Pause reads and finish the current event-loop turn before destroying the stream, so queued native reads never see an already-destroyed socket. Test open, still-connecting and incoming-batch cancellation, plus the real change-connection journey. |
| Test tooling / coverage | Use synthetic fixtures for inventory, assertions and mappings. Cover replaced/missing build maps and chained library maps; do not read production source in behavioral tests. |

### Evidence and run isolation

- The core's speech-path regression wrapper runs Python's standard-library `unittest` suite with the first Python 3.10
  or newer on the test runner's PATH (`python3`, `python` or `python3.N`), so macOS's own 3.9 coming first does not
  matter; with none it fails naming the versions it found: spoken-reply tests exercise the async stream closer used by
  the voice engine. (The voice itself runs in an environment uv makes with a Python that fits, whatever the system has.)
  These tests stub model and audio boundaries and do not install speech packages or download models. Opening, closing
  and spoken-question tests are part of the normal core Node suite. Playback residual tests additionally need NumPy;
  exercise those in the isolated voice environment when changing echo filtering, separately from the dependency-free
  wrapper.
- Use the CI-supported Node version from `.nvmrc` and a frozen dependency install. Mobile has its own install,
  typecheck and mounted React suite; an Android export proves bundling, not camera, audio, notifications or phone UI.
- Run against a stable checkout. Parallel edits, branch switches or app builds can change the code/assets being
  exercised: use an isolated checkout and sandbox ports rather than stopping another task's app or replacing its work.
  Missing or mismatched source maps invalidate coverage evidence; do not report omitted counters as unexecuted code.
- For native failures, check the display session, window manager and runtime dependencies. Repair the environment
  and rerun the affected check; do not convert an environment failure into a skip or a weaker focus assertion.
- Record the tested revision (and relevant uncommitted changes), exact commands, platform/runtime, passed/failed
  counts and any unverified paths in the change description or local verification report. A configured CI job is
  not a completed platform run. Evidence from before later edits is not verification of those edits.
- Passing suites, execution coverage and meaningful regression assertions are separate evidence. The default
  coverage command does not require every function to execute; strict coverage does. Inspect the current report
  for changed code, add tests for uncovered changed behavior and state remaining gaps. Never infer full coverage
  from zero skips, a historic green run or the test-quality gate. Keep reports and machine-specific logs out of rules.

## Portable tests

AGENTS.md rule 26. CI runs the unit tests on macOS and Windows as well as Linux; a test that holds only on the
machine it was written on is a broken test. The helpers live in `apps/core/src/testkit/platform.ts` (and
`engine/testkit.ts` for a sandbox core):

| Need | Use | Never |
|---|---|---|
| Wait until something is true | `waitFor(check, what, { ms })`: fails after `ms` of wall-clock time × `TEST_TIME_SCALE` | A loop of N tries, or a local `until` |
| A run's input or its end | `pendingInput(client, thread)`, `inputOrEnd(…)` | Polling `runs.pending` by hand |
| Idle, cap, deadline, burst | `manualTimers()` passed as `runTimers`; `tick(ms)`, or `autoAdvance` when runs chain | A window of real milliseconds |
| A schedule's times, a date shown | `clock` on `startCore`; in e2e `world.clock(at)` with `page.clock.setFixedTime(at)`, then `world.clock(null)` | Today's date or hour |
| A temp folder | `tempDir(prefix)` → `{ path, remove() }`; `removeDir(dir)` for a folder made otherwise | `fs.rmSync(dir, { recursive: true })` |
| A child to be gone | `await stopped(child)` (or the product's `await stopTree(pid)`) before removing its folder | Removing the folder while it runs |
| Compare paths | `isInside`, `samePath` (`paths.ts`), `assertPath` in tests | ``startsWith(`${root}/`)``, `===` on paths |
| End a process | `exitWhenClosed(code)` (`@apx/protocol/exit`) | `process.exit` with handles open |

`TEST_TIME_SCALE` (default 1) stretches every `waitFor`, `stopped` and `removeDir` budget on a slow runner; it
never changes what a test decides. A failure seen only on Windows is first classified: product (the probe read a
timeout as "gone", a path compared case-sensitively) or test (a real-time window, a folder still held). Fix the
class, not the instance.

`pnpm check:tests` runs `scripts/test-portability.ts`, an AST lint for these classes. Today's remaining hits are
counted per file and rule in `scripts/test-portability-allowlist.json`; a new hit fails, and so does an allowance
a file no longer needs. To shrink it, migrate a file, then run `node scripts/test-quality.ts --shrink`: it lowers
the counts to what is left and never adds one. A deliberate exception carries `// portable: <why>` on its line or
the line above, and review reads that reason; a real-time window under 2 s has none: inject the clock, or the
runner that would time out.

## 1. Build / typecheck
```bash
pnpm typecheck                     # builds @apx/ui once, then tsc (TS 7) in every package
pnpm --filter @apx/web build       # Vite production build
pnpm --filter @apx/ui build        # design system dist/ (what web, artifact-viewer and design-sync consume)
```

`@apx/ui` exposes its types from `dist/`, so a package's own `typecheck` (`pnpm --filter @apx/web typecheck`) needs
`pnpm --filter @apx/ui build` first on a clean checkout. Only the root `typecheck` builds it, once: the build empties
`dist/`, so packages rebuilding it while others typecheck in parallel would fail at random.

## 2. Static checks
```bash
pnpm lint                          # Biome; `pnpm lint:fix` applies safe fixes
pnpm check:private                 # public-safe gate (AGENTS.md rule 17)
pnpm check:decisions               # DECISIONS.md numbered and anchored, every link and D-NNN to a decision that exists
pnpm check:since                   # news and welcome slides say the release that really ships them
pnpm check:commits HEAD^..HEAD     # this commit only; use a base..head range for a change, see rules/RELEASE.md
pnpm check:schema                  # apps/core/src/db/schema.ts matches the migrations (`node apps/core/scripts/schema.ts` rewrites it)
pnpm check:design-sync             # the phone's synced files match the kit, packages/ui and the panel (`npm run sync:design` in apps/mobile rewrites them)
pnpm check:ui                      # panel screens use @apx/ui controls and tokens (AGENTS.md rule 32)
pnpm check:dead                    # knip: no file, export, type or dependency that nothing reaches
```

`pnpm check:ui` (`scripts/check-ui.ts`) reads every screen under `apps/web/src` (tests and `packages/ui` aside) and
fails on a native `<button>`, `<select>`, `<textarea>` or text/checkbox `<input>` where the design system has a
component, and on a literal colour (hex, `rgb()`, `hsl()`, `oklch()`…) in a string, template or stylesheet instead of
an `--apx-*` token; a `var(--token, #fallback)` counts too. A `mask` only reads alpha and passes. `data-testid` is not
banned: the e2e suite finds elements by it. Today's hits sit in `scripts/check-ui-allowlist.json`, counted per file
and rule with their reason; a new hit fails, and so does an allowance a file no longer needs. Fix a file, then run
`node scripts/check-ui.ts --shrink`; never add an entry. A deliberate exception (a QR code drawn dark on light, an
outside page on white) carries a `ui: <why>` comment on its line or the line above.

`pnpm check:dead` runs knip over the workspace with `knip.jsonc`, which names the ways in it cannot see from
`package.json` alone: runners and test fakes spawned by path, desktop's esbuild entries, the e2e configs and the
process e2e spawns, the design-sync previews, the widget kit. It fails on an unused file, export, exported type or
dependency. Remove what it finds after checking nothing reaches it by string (a path, a registry name); a false
positive goes in `knip.jsonc` with a comment saying why, and a config entry no longer needed fails too, so that list
only shrinks. `apps/mobile` and `apps/docs` install outside the workspace, so knip does not see their imports of
`packages/*`: before removing an export there, search those two apps for it.

## 3. Tests
```bash
pnpm exec playwright install chromium   # required by the headless core test; CI also installs OS dependencies
npm --prefix apps/mobile ci         # separate Expo install, including native component test dependencies
pnpm test                          # quality gate, workspace tests (UI included), mobile logic and React tests, scripts
pnpm check:tests                   # AST lint: disabled/exclusive/empty tests and unawaited Node assertions
pnpm test:coverage                 # all unit suites, then coverage/unit/functions.json and functions.md
pnpm test:coverage:all             # unit + browser + desktop execution, then coverage/all/ reports
pnpm test:coverage:strict          # fails if any inventoried function was not executed
pnpm test:coverage:all:strict      # the same requirement after unit, browser and desktop execution
node --test apps/core/src/server.test.ts
node --test e2e/install/onboarding.test.ts  # POSIX installer against a loopback feed and a temporary home
```
Rules: tests never touch the real home — pass a temp `home` to `createCore` (see `server.test.ts`); bind
`127.0.0.1` with port `0`; run offline (no network, no keys, no live core). No `test.skip`/`todo`: fix or delete
with a reason in the commit body.

The quality gate also rejects `t.skip()`, aliased test controls, conditional skip options, `only`, `fixme`,
literal-only assertions and empty callbacks. It parses TypeScript rather than matching comments or fixtures.
Promise assertions must be awaited or returned, including Jest's chained `.resolves` and `.rejects` matchers.
Browser coverage inventories repository source, not compiler-owned helpers. Coverage builds record each chunk's actual module IDs. Only a chunk containing exactly Rolldown's runtime module, or a module-free compiler facade whose parsed statements contain only static imports and re-exports, is excluded from the browser inventory; filenames alone never identify it. Mixed, application, executable and unknown chunks retain their counters and must have source maps. Missing or invalid provenance keeps every chunk, so the mapping gate still fails closed.

`typescript-parser` pins the TypeScript 5 parser for this lint and coverage inventory: the TypeScript 7 compiler
used by the workspace does not expose that parser through its default export.

Coverage includes tracked and new non-ignored JavaScript/TypeScript sources, including modules never imported.
It merges function execution across processes and maps compiled UI functions back through the build's source maps.
Chained maps are followed through compiled libraries to their original sources; missing intermediate maps fail collection.
Mobile React tests run with Jest Expo and React Native Testing Library; Babel instrumentation supplies original
TSX function declarations, including nested callbacks, to the same inventory. Never-loaded native screens remain
explicit zeroes. Tests replace only hardware and transport boundaries; React, hooks and the shared SDK execute.
The all-suites command builds browser source maps, collects Chromium function counters, and includes the sandbox
core and Electron processes. On Linux without a display it runs desktop tests under `xvfb-run` and Openbox
(CI installs both): native focus and minimization checks need a window manager as well as a display server.
Electron also needs the GTK 3 runtime (`libgtk-3-0` on Debian, `libgtk-3-0t64` on Ubuntu 24.04); the Chromium
dependency installer may supply GTK 4 without GTK 3, so CI installs Electron's runtime explicitly.
The headless browser test disables Chromium's sandbox only when the test process runs as root in a disposable
container; production browser launches retain it. On macOS, desktop coverage uses `caffeinate` for the test
process so the display does not sleep. Start native window tests in an unlocked graphical session with an
awake display; a sleeping or locked display cannot supply reliable native focus events.
Every Playwright run (coverage or not) picks free loopback ports and a run id in `playwright.config.ts`
(`e2e/sandbox.ts`) and verifies it is talking to its own control API and core. The emulated WhatsApp phone binds
an OS-assigned loopback port directly and publishes it through the control API before Playwright starts. For
manual debugging, `E2E_PORT`, `E2E_CONTROL_PORT` and `E2E_WA_PORT` can override the respective ports.
Local browser coverage runs twelve Playwright shards sequentially, replaying setup for each shard and merging their
counters into the same report. Playwright groups by test count, so smaller shards leave room for clusters of slow
specs on a shared machine. An explicit `--part=web --shard=i/n` still runs only that part (CI uses eight shards).
`node scripts/coverage-parallel.ts` runs fourteen parts (unit, panel in twelve, desktop) side by side on one machine
instead, four at a time (`APX_COVERAGE_JOBS`; starting every panel core and browser at once can
make their setup miss its budget). It makes the coverage builds once (panel, Worker, desktop), starts
each part with `--together` (no part rebuilds a
`dist/` another is reading, and each keeps Playwright's results in `coverage/all/parts/<part>/test-results`), writes
each part's output to `coverage/all/logs/<part>.log`, shows a failing part's last lines, and merges them as CI's
coverage report does (`--merge --expect-parts=14` locally). The unit part gets `TEST_TIME_SCALE=2`, as in CI, and runs at most
12 test files at once so the panel parts beside it keep their CPU. Each lane starts a minute after the one before, so
the panel parts' replayed setups never begin together; a part still
running after 45 minutes is stopped and fails the run. The remote runner's `verify` uses it.
Each E2E command retains its 15-minute deadline; a timeout fails the run and stops its owned process tree before
the next sandbox starts. Failed builds do not run tests against stale output.
The remote runner and coverage's disposable Xvfb screen park their idle X11 pointer at the root's top-left before
Electron starts (`scripts/virtual-pointer.py`). Otherwise native-view reparenting can inject a stationary physical
hover into Playwright's separate synthetic drag and release its capture. This uses Python 3 and the existing X11
library in the Linux test images, not a product dependency. The helper refuses without `APX_TEST_VIRTUAL_DISPLAY=1`;
it is never run against an already supplied display by coverage, nor on macOS or Windows.
Owned Xvfb servers use `-noreset`, preserving that position when the helper closes its last X11 connection before
other clients start. On Linux, `python3 scripts/virtual-pointer.test.py` verifies parking across reconnect on a new
server allocated with `-displayfd`; `--reset` reproduces the failure without that flag. Both paths close their server.
Reports identify each unexecuted function by file and line. An executed function still needs meaningful assertions;
unit coverage does not replace Playwright or a real phone. The default coverage command fails on suite failures;
the separate strict command additionally requires every inventoried function to execute. CI runs all suites with
coverage and keeps the JSON and Markdown reports.
Build text and source maps are snapshotted before each suite, so a concurrent app build cannot silently erase
browser execution from the report. Missing mappings for repository build counters fail collection.
CI also runs preflight and mounted mobile tests on macOS and Windows; Linux runs browser and desktop E2E too.
Package test globs use double quotes so Node receives the same pattern in POSIX shells and Windows cmd.exe.

## 4. Real path
```bash
pnpm dev                                    # or: APX_HOME=$(mktemp -d) node apps/core/src/main.ts
node apps/terminal/src/main.ts status       # code_sha must match `git rev-parse --short=12 HEAD`
node apps/terminal/src/main.ts ping hola    # proves the WS path
curl -s 127.0.0.1:7440/health               # raw HTTP
pnpm --filter @apx/web dev                  # open http://127.0.0.1:7441 — badge shows the core's code_sha
```
While developing against a scratch state, set `APX_HOME` to a temp dir so `~/.apx/v2` stays clean.

## 5. All at once
```bash
pnpm check                         # the gates, then only what the branch's changes reach (below)
pnpm preflight                     # check:private, check:decisions, check:since, check:schema, check:design-sync, lint, check:ui, check:dead, typecheck, unit tests
pnpm verify                        # static checks, all-suite execution coverage (unit tests run there), then lightness budgets
pnpm verify --stream               # the same, with every step's output as it runs
```
Both run through `scripts/verify.ts`, which expands the root scripts they name (`preflight:static`, `test`,
`test:coverage:all`) into steps and stops at the first failure with its exit code. Verify does not run preflight's unit
tests first: coverage's unit part runs every file they do (`unitTestFiles`, checked in `scripts/verify.test.ts`) plus the
phone app's, so a unit failure shows there. In a terminal it keeps one status
line: step k of N, a bar, time for the step and in total, and the time left estimated from each step's last passing
duration (`node_modules/.cache/apx-verify/history.json`; none on the first run). The steps' output goes to
`node_modules/.cache/apx-verify/logs/`, and only a failing step's is shown. Outside a terminal (CI, a log file) or with
`--stream`, the output streams and the status is one plain line per step start and end.

### Only what changed

Run `pnpm check --base origin/main` locally before pushing or opening a PR. Fetch `origin/main` first.
Report the selected groups and results in the PR. A failed check blocks the PR; a preview is not a test.
Automatic verification runs only on pushes to `main`, including merges ([D-359](DECISIONS.md#d-359)),
and a release cut runs `pnpm preflight` and `pnpm verify` whole ([RELEASE.md](RELEASE.md)), so the local run only has
to catch what the change itself breaks ([D-304](DECISIONS.md#d-304)).
```bash
pnpm check                         # the gates (check:static, seconds), then typecheck, tests, specs, budgets for what changed
pnpm check --wide                  # the tests through the hubs too (below): a broad change
pnpm check --e2e                   # every panel spec, not only those that load a changed e2e file
pnpm check --base origin/main      # pin the PR base even if APX_CHECK_BASE is set
pnpm check:affected                # what changed and what each step would run; --files a,b asks for given files
node scripts/affected.ts test --files apps/core/src/tools/folders.ts   # one step by hand
```
`scripts/affected.ts` compares the working tree with the merge base of `HEAD` and `origin/main` (local `main`
if the remote ref is missing). It includes commits, edits and new files, follows imports backwards and runs:
- **typecheck**: the projects (each package, `e2e`, `prototypes/vm-desktop`, `apps/chrome-extension`, `firebase`) with a
  file that reaches a change, type-only imports included.
- **unit tests**: the test files that load a change when they run (`import type` does not count), each package's own
  flags kept, in up to four processes at once (`APX_TEST_SHARDS`). A test that starts a file in a child process (a
  path in a string) counts; product code that does is not followed. A data file (a skill, fixture, voice line) runs
  the package's tests that name it, its folder or its top folder, or the whole package's when none does; a stylesheet
  no test names is left to `check:ui` and the budgets. The phone app's Jest runs whole when `apps/mobile` changed.
  Repository scripts run one file at a time within each lane, in full and affected runs: build and service-update
  fixtures must not multiply Node's default file concurrency by the lane count. Assertions and deadlines stay unchanged.
- **e2e**: the panel specs that load a changed file under `e2e/`; every spec when the sandbox changed (`e2e/env.ts` and
  what it starts), with `--e2e`, or when the lockfile or `playwright.config.ts` changed, in CI's eight parts one after
  another, each with a core of its own (one core through every spec gathers state no part has, and specs that pass in
  CI fail). A change to the panel or the core runs no spec here: CI runs them all.
- **perf**: the lightness budgets when `apps/web`, `packages/ui` or `packages/surfaces` changed.

Hubs: nearly every core test loads `server.ts`, `engine/testkit.ts`, `engine/engine.ts`, `domain/store.ts` or
`rpc/router.ts`, so following them would run most of the suite for any change. By default a change reaches the tests
that load it without going through a hub; a change to a hub itself, and `--wide`, go through them. A change to what
every check stands on (the lockfile, a `package.json` or `tsconfig`, `biome.json`, `packages/config`, these scripts)
runs each layer whole.
A test that reaches its module only through a hub's harness still runs when it is named after the module
(`inputs-retire.test.ts` for `inputs.ts`, `turn-lifecycle.test.ts` for `turn.ts`) or says so on a line of its own
(`// covers: recovery.ts`, relative to the test). Give a regression test one of the two when it imports only `testkit.ts`.

Before cutting a version, run `pnpm preflight` whole (`pnpm remote preflight` when a remote runner is set),
and `pnpm verify` for a release candidate.

### Remote runner

When a Linux machine with Docker is set as `APX_REMOTE_HOST` or `git config apx.remoteHost` (an ssh host alias), preflight and verify run there and the
laptop only watches. What runs is what is on disk, uncommitted edits included: `scripts/remote.ts` makes a commit of the
working tree without touching any ref or the index, pushes it to a bare repo on the machine (no GitHub push), checks it
out in a folder per branch (installs are kept between runs) and starts a container from `scripts/remote/Dockerfile`.
```bash
pnpm remote setup                  # once per machine, and after scripts/remote/ changes: folders, bare repo, image
pnpm remote check                  # only what changed; the commit the branch left main goes with the run
pnpm remote preflight              # the plan with the same live bar; Ctrl-C leaves it running there
pnpm remote verify
pnpm remote run -- pnpm perf       # any command in the same box
pnpm remote status                 # every branch's run and its last line
pnpm remote attach [branch]        # follow a run again (exit code is the run's)
pnpm remote screen [branch]        # the run's virtual screen in the browser (noVNC through an ssh tunnel)
pnpm remote stop [branch]
pnpm remote clean [--days N] [--dry-run]   # what every run removes first; --days 0 frees every idle slot
pnpm verify:mac                    # on the Mac: native pointer, Mach app-shim cleanup, and macOS Desktop paths
```
Each branch has one run at a time; several branches run side by side, each capped at `APX_REMOTE_CPUS` (24) and
`APX_REMOTE_MEMORY` (40g). In the box the unit tests run in `APX_REMOTE_SHARDS` (8) parts at once
(`APX_TEST_SHARDS`, `node scripts/test-shard.ts all/8`), since the core's own run goes one file at a time, and
verify runs coverage's fourteen parts four at a time (`node scripts/coverage-parallel.ts`) instead of one after another. Its cores are slower than CI's, so `pnpm perf` there stretches the time budgets (`*_ms`) by
`APX_REMOTE_PERF_SCALE` (1.5, passed as `APX_PERF_TIME_SCALE`); sizes, memory and CPU share keep their budget. CI never
sets it: a time regression is caught there. The screen is a desktop on `:99` inside the box: Electron and anything headed shows there;
its VNC port only listens on the machine's loopback, reached through the tunnel. `APX_SECRETS=file`, `APX_TELEMETRY=off` and `DO_NOT_TRACK=1` are set in the box, so no core started there counts as an
install in telemetry; `DO_NOT_TRACK` also reaches a core the desktop app starts, which passes it no `APX_*` variable.
A scratch core started by hand sets the same three (`APX_SECRETS=file APX_TELEMETRY=off DO_NOT_TRACK=1`).
The box runs under the `apx-remote` AppArmor profile (`scripts/remote/apparmor`, installed by `setup` with sudo) and
without Docker's seccomp filter, so the core's headless Chromium keeps its sandbox; `--init` reaps the processes tests
orphan, as their process-tree checks expect.

Each slot is a full checkout with its installs (about 14 GB), so every run cleans up first (`scripts/remote-clean.ts`):
- **Slots** go when the commit of their last run is in `staging` or `origin/staging` or `origin/main` of this checkout
  (pushed with each run as `refs/merged/*`), or when no run fetched into them for `APX_REMOTE_KEEP_DAYS` (3) days.
  The `staging` and `main` slots go only by age. A slot never goes while its box runs, nor the one this run uses: a
  starting run holds `locks/<slot>.lock` until its box runs, and the cleanup takes the same lock, checks again that no
  box runs for it and nobody fetched into it since, and moves it to `trash/`, which is deleted in the background.
  A branch with no commits of its own counts as merged; its next run clones it again from the shared caches.
- **Boxes** that finished go once `pnpm remote` has read their exit code, with their slot, or a day after they ended
  (until then `status` shows how they ended).
- **Docker's build cache** is capped at `APX_REMOTE_BUILD_CACHE` (20gb); `setup` also removes the image it replaces.
- **Free space**: with less than `APX_REMOTE_MIN_FREE_GB` (40) free after that, the run waits for the trash to be
  deleted and then refuses to start, listing the idle slots `pnpm remote clean --days 0` would free (with sizes) and
  what Docker could free on the machine (images and cache that are not only these runs').

## 5a. End to end (Playwright)
```bash
pnpm e2e                           # builds the panel, then every spec in e2e/specs against a sandboxed core
pnpm exec playwright test e2e/specs/06-telegram.spec.ts --headed    # one spec, watching
E2E_KEEP=1 node e2e/env.ts         # the sandbox by hand (core :7460, control :7461 unless E2E_* ports say); its folder stays after
E2E_CHROMIUM=/path/to/chrome pnpm e2e   # a Chromium other than the one Playwright pins (container, distro build)
pnpm e2e:desktop                   # the Electron app (e2e/desktop) against the same sandbox; Linux: xvfb-run -a …
pnpm exec playwright test --config e2e/calls-preview.config.ts  # local/remote call cards: reserved vs saved chats, no core or mic
```
The desktop specs launch the real app with a temp `HOME` and `APX_DESKTOP_DATA` (its data folder, sessions and
single-instance lock never touch the owner's running APX; macOS ignores `HOME` for that folder), the panel
served by the sandbox's core, and check the window, the browser it lends to the core as a node, and the quick chat.
They launch it only through `launchSandboxApp` (`e2e/desktop/app-shell.test-support.ts`), which refuses an
`APX_DESKTOP_DATA` outside the temp folder or on the APX app's own folder, and first checks that the core answering on
`E2E_PORT` is this run's own (its home's `home-id`, the control API's run id); `e2e/env.ts` refuses to start on a port
already in use. See [HISTORY.md](HISTORY.md#e2e-foreign-core).
Each sandbox is a whole APX home in the temp folder (over a gigabyte). Playwright stops it with SIGTERM
(`gracefulShutdown` in `playwright.config.ts`) so it removes its folder; a run killed before that leaves the folder
marked with its owner's pid (`e2e-owner.pid`), and the next run removes every marked folder whose owner is gone. A
folder kept with `E2E_KEEP` has no mark and stays until removed by hand.
`e2e/env.ts` is a whole APX apart from the owner's: a temp home and port, `APX_SECRETS=file`, a fake
OpenAI-compatible model (`e2e/fake-llm.ts`, answers "Got it: <what you wrote>"), an emulated Telegram Bot API
(`APX_TELEGRAM_API`), an APX v1 and Claude Code / Codex sessions to import (`e2e/fixtures.ts`), and its own "installed"
APX app (`e2e/fake-desktop-app.ts`): "Open desktop" records the launch and saves the connection in the sandbox, never
opening the machine's APX app or writing its data folder ([HISTORY](HISTORY.md#e2e-desktop-handoff)); under a test
runner `saveLocalTarget` itself refuses that folder, like the store refuses the real home. Specs act as the
outside world through its control API (`world.telegram(...)`, `world.sentTo(chat)`). Specs run in file order on
one core, like one owner from the first-run setup on. CI splits them into eight parts (`--shard=i/8`), each on a core
of its own, so a spec may build only on what the `setup` project leaves (`01-setup`, `06-telegram`, `10-whatsapp`,
replayed first in every part; `playwright.config.ts`), never on another spec: set up anything else in the spec itself. Any console error or 5xx response fails the test. Specs
are written in Spanish, as the owner uses the panel. WhatsApp is emulated inside the sandbox's core: it starts
with `--import e2e/baileys-hook.ts`, which resolves the library to an in-memory phone (`e2e/fake-baileys.ts`, driven
through `world.whatsapp`), so the real adapter runs with no test path in the product.

## 5a'. Mobile
```bash
cd apps/mobile && npm install && npm run typecheck && npm test
npm run test:unit                       # pure logic under node:test
npm run test:ui                         # React hooks and native components under Jest Expo
npm run test:android                    # the native voice's Kotlin unit tests, on the JVM (part of `npm test`)
npx expo export --platform android     # Metro bundles the app: proof it resolves, without a device
```
`test:android` needs the Android SDK and JDK 17 or 21; a computer without them skips it and says so. CI runs it in a step
of its own (`APX_ANDROID_TESTS=required`), where not being able to run it fails.

It installs outside the pnpm workspace (React Native never weighs on the rest). On a device: pair it from
Config › Devices with the core listening on the network (`APX_HOST=0.0.0.0` and `APX_TOKEN`, or Tailscale).
Jest Expo, its Jest version, Jest types and React Native Testing Library are development dependencies required to
exercise mounted hooks, component events and effect cleanup. Plain Node tests cannot execute React Native's
native modules or TSX screens. Their install does not change production dependency versions.

## 5b. Lightness
```bash
pnpm perf                          # builds the panel, then scripts/perf.ts
```
A core on a temp home with the fake model: startup, idle memory and CPU, protocol latency, chat turns, memory
once quiet again, and the panel's first load (gzip). Each number has a budget in `scripts/perf-budget.json`;
going over fails. Raising a budget is a regression: it needs a reason in the commit body. `APX_PERF_TIME_SCALE` (at least 1)
multiplies only the time budgets, for a machine slower than CI; the run says so, and `perf.json` records it.

The memory numbers are `ps` RSS. Native allocator layout, retained resident pages and the operating system's
compression can vary that number without the same change in useful live objects. A single before/after pair does
not establish an improvement or identify its cause. Preserve every sample in a predefined consecutive cohort and
keep the original gate. On macOS, compare `vmmap -summary <pid>` dirty/compressed sizes and malloc live/resident
sizes with the V8 heap; do not attribute every RSS difference to compression. CI's Linux job checks the budget on
another allocator and platform too.

`turn_p95_ms` over budget on one CI run is read from the `perf-reports` artifact before anything changes: each turn
sample splits `send_ms` (the `threads.send` call) from `wait_ms`. A regression shows on every run of the commit, at
the same turns and in the same half. Spikes scattered over different turns of the run and its `PERF_DIAGNOSTICS`
rerun, with `turn_p50_ms` unchanged and the same code under budget on another run (its `main` twin, the next
`staging` push, `pnpm perf` locally), are the runner: record that evidence in the change that fixes the rest of the
red run and leave the budget alone. The usual cause is the runner's disk: an fsync on the event loop, which a busy
runner sometimes holds for 100–300 ms. Since [D-251](DECISIONS.md#d-251) a commit does not fsync
(`synchronous = NORMAL`), and since [D-259](DECISIONS.md#d-259) WAL checkpoints run in a thread of their own
(`db/checkpointer.ts`), so no turn waits on one. A plain turn commits
about ten times (`engine/turn-commits.test.ts` bounds it); a write added to the turn joins one of its transactions
instead of committing on its own.
`Performance profile (diagnostic)` (`gh workflow run performance-profile.yml --ref <branch>`) times every fsync with
strace; match them to `turn_samples` before calling a miss noise.

Protocol methods use `deferMethod` to construct each real params/result schema once on first access. Authorization
and idempotency metadata stays eager. Shared object fields use `schemaFields` to defer unused child trees through
Zod's native shape getters. Objects stay real Zod instances; their first `.shape`, validation or JSON Schema conversion resolves the same field schemas,
including through `.extend`, `.omit` and `.partial`. The isolated startup regression bounds live schema objects,
not platform-dependent byte sizes or elapsed time. Changes here also compare public schemas and every method's
metadata and input/output JSON Schema, materialize the full contract, exercise real cold/warm calls and preserve
authorization, strict validation, defaults and refinements. A lower idle number alone is not enough.

Built-in tools cache their model-facing argument schema on first access; validation still uses the original Zod
schema. Adding approval metadata preserves these getters without changing the supplied tool. Regression coverage
checks unused schemas at boot, enumerable schema copies, validation before first access and a real first tool call.

Frontmatter parsing scans header lines only and slices the body rather than splitting and rejoining every body
line during catalog discovery. It retains the same fence, newline, block/list and missing-header semantics.
Regression cases include large bodies, later fences and both LF and CRLF; real skill/catalog suites check callers.
Allocation profiles identify repeated parsing separately from retained memory; acceptance still uses the unchanged
normal performance gate, not an instrumented low sample.

The first load is read from the built `apps/web/dist` (`scripts/bundle.ts`), never from source:
`initial_bundle_gzip_kb` is what `index.html` names plus the chunks it imports statically; `boot_gzip_kb` adds the
heavier language chunk `main.tsx` waits for, with its own static imports — what a first screen really downloads.
`perf.ts` also fails when zod reaches that set or a named lazy screen (`ProjectScreen`, `ConfigModal`…) loses its own
chunk. Over budget or failing, it prints each first-load chunk's size and, with a sourcemap (CI's perf job builds
with `APX_TEST_COVERAGE=1`), the five packages or files that weigh the most: split the module it names.
Code loaded late is declared only in `apps/web/src/lazy.ts` (AGENTS.md rule 27); `biome.json` fails a first-screen
file (`App`, `main`, `shell/`, `inbox/`, `chat/`) that imports one of its modules directly, and
`e2e/specs/89-first-load.spec.ts` checks what opening the inbox fetches, its own late parts included. Strings only
late screens show go in a language pack (`PACKS` in `apps/web/src/i18n/messages.ts`), never in the language chunk:
the screen waits for it with `usePack`, or its `lazy.ts` loader with `withPacks`; the few keys a first-screen file also
uses stay in the language (`*-shared-en.ts`), and `messages.test.ts` checks each pack stays out of it.

## CI
`.github/workflows/verify.yml` runs automatically only on pushes to `main`, including merges. Every job starts from
`.github/actions/setup` (Node, `pnpm install`, and when the job needs them Playwright's Chromium and `apps/mobile`'s
own install, both cached: the browser by Playwright's version, the mobile `node_modules` by its lockfile). The jobs
start together:

| Job | What | Machines |
|---|---|---|
| Static checks and lightness budgets | commits, `pnpm preflight:static` (private terms, schema, lint, UI controls and tokens, dead code, typecheck, test quality), mobile types, Android bundle; then `pnpm build:web` with coverage maps and `scripts/perf.ts` | 1 Linux |
| Unit tests | every package's tests, `node scripts/test-shard.ts <i>/2`, plus the POSIX installer onboarding and the phone's Kotlin unit tests | 2 Linux |
| Coverage | `node scripts/test-coverage.ts --e2e --part=…`: unit, panel in eight (`--part=web --shard=i/8`), desktop | 10 Linux |
| Coverage report | merges the parts (`--merge --expect-parts=10`: a function ran if any part ran it; a part that never uploaded fails it) | 1 Linux |
| Unit tests (portability) | the unit tests only, `test-shard.ts` over 4 Windows and 2 macOS machines | 6 |

The unit part runs each package's tests as one `node --test` with a 10-minute limit; a package with more than 160
test files (the core) runs in parts dealt out in turn (`apps/core 1/3`…), each with its own limit, all into the same
report. A part that runs out of time is named as such; its files still running show as "still pending", not as
failures of their own. That job sets `TEST_TIME_SCALE=2`: coverage slows every test.

Static checks and unit tests together are `pnpm preflight`; coverage does not replace them (it runs the suites
another way, with instrumentation). The budgets share the static job: a separate one sat in the runner queue for a
quarter of an hour while taking one minute. `test-shard.ts` reads each package's own `test` script and deals the
files out in turn; every part runs each package's build step first. The aggregate `verify` job requires every
other job, so branch protection that requires it waits for all of them; a failed job can be retried on its own.

Windows: tests that wait scale their waits by `TEST_TIME_SCALE=3`, and a failed file runs once more
(`--rerun-failed`): passing then, it is reported as flaky (a warning annotation and a row in the job summary) and
the job stays green; failing again, the job is red ([D-145](DECISIONS.md#d-145)). Linux and macOS never rerun.
`.github/workflows/windows.yml` is manual only. Branch pushes and PRs use local affected checks.

Tags: release tags build installers, and publication waits for the verify run of the exact commit on `main`,
without running the suites again. Tag only a commit that run already passed: `pnpm release:check --tag v2.x.y`
([RELEASE.md](RELEASE.md#tagging-a-release), AGENTS.md rule 28).

Reports are kept 14 days: `verify-reports` carries Playwright HTML, failed-test snapshots and coverage;
`perf-reports` explicitly includes `e2e/.out/perf.json`, even though its directory is hidden. The `autofix` job is
off by default: with the repo variable `APX_AUTOFIX=true` and the secret `ANTHROPIC_API_KEY`, a failure on main
hands the reports to an agent that fixes the cause and opens a pull request (never merged on its own, never by
weakening a gate).

## 6. Embedded browser (real path)
```bash
pnpm dev                                         # core
pnpm --filter @apx/web dev                       # panel
pnpm --filter @apx/desktop dev                   # Electron; `apx status` must show "browser ok — apx-desktop"
node apps/terminal/src/main.ts browser open https://example.com --by Roby
node apps/terminal/src/main.ts browser snapshot t1
node apps/terminal/src/main.ts browser shot t1 /tmp/t1.jpg
```
Profiles: open `https://httpbin.org/cookies/set?probe=1` in `shared`, then `https://httpbin.org/cookies` with another
`--by` (must show it) and with `--profile incognito` (must be empty). Credential guard: `browser type` into a
password field must fail with `credential_field`.

## Documentation checks

Documentation impact is a review contract, not a source-reading behavioral test. Every feature and fix records the
assessment required by [WORKFLOW.md](WORKFLOW.md#documentation-impact-contract), even when docs stay unchanged.
For site edits, from `apps/docs` (a standalone install, outside the root workspace):

```bash
pnpm install --frozen-lockfile
DOCS_BASE=/ pnpm build
DOCS_BASE=/ pnpm check                 # EN/ES page and heading structure, built internal routes and fragment targets
```

Also run root `pnpm check:private` and `git diff --check`. The site check deliberately ignores external URLs and
cannot prove translation meaning, screenshots, command correctness or product behavior. Read the real source and
exercise changed instructions where safe; record anything not exercised as `UNVERIFIED`. A build is not a semantic
audit. Runtime application suites are needed only when executable application behavior changes.
