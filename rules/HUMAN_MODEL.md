# Human model — APX v2

For an owner who will not read every file. Also serves as the system map; update it when a process, module or
boundary changes.

## 1. Processes that run

| Process | Entry | Role | Lifetime |
|---|---|---|---|
| **core** | `apps/core/src/main.ts` (`pnpm dev`) | The only owner of state. Serves the protocol on `127.0.0.1:7440`. | Long-running (a user service: `apx service`, or the desktop app starts it). |
| **terminal** | `apps/terminal/src/main.ts` (`apx`) | One command → protocol call(s) → exit. | Per command. |
| **web** | `apps/web` (Vite on `:7441` in dev) | Panel in a browser. Talks to core through the Vite proxy. | Per tab. |
| **desktop** | `apps/desktop` (`pnpm --filter @apx/desktop dev`) | Panel on the left, embedded browser on the right; connects to core as a **node** offering `browser`. | While the app is open. |
| **mobile** | `apps/mobile` (Expo) | Operator + node (camera, notify). | App lifecycle. |

The macOS Desktop build also carries an experimental private observation helper at `Resources/computer/observer`
(outside ASAR); its Swift sources live in `apps/desktop/native/computer-observer`. Its observation mode remains
experimental and unconnected; its private pointer mode serves the unreleased Desktop preview below. The helper is
not included in the standalone daemon bundle. Building it requires macOS and Xcode command-line tools; installed
apps do not compile it.

The unreleased macOS pointer preview uses a persistent native indicator rather than Electron's cursor window.
Its per-agent label comes from private `NodeComputerParams.cursorAgent` metadata: `rpc/computer.ts` derives the id
from `ctx.agent` and the name from `store.agents`; public computer inputs remain strict and cannot claim an identity.
All five computer operations forward that metadata; direct operators omit it and Desktop uses the action note or APX.
The native 20-point white/green cursor uses a quadratic curve with a 20% perpendicular control offset and eased
300–700 ms Core Animation travel. It retains glow, three twinkling sparks, a click ring and an 11-point rounded action
label. It draws one overlay window per screen, since macOS shows a window spanning several displays on one only when each
has its own Spaces. It stays between actions and hides on stop/disconnection. Windows keeps the Electron indicator.
Only the drawn cursor travels. The explicit native accessible mode performs one AXPress without moving the physical
pointer, validating the destination app/window/control, not origin, idle time or trajectory. Recognized web content
and secure or unsupported controls refuse without physical fallback or uncertain retry. In the coordinate path a
control without a press still gets a physical click (jump, click, pointer restored); Stop can end the wait for the
owner's mouse but never splits mouse down from up, and cancels queued undelivered clicks.
These are unreleased development contracts with bounded fixture evidence, not general product validation.

Desktop supervises only a bundled child for its explicitly local home/port. URL and SSH connections never grant
implicit lifecycle control over the server. Explicit remote updates use the owner-authenticated shared release plan:
the core installs once, confirms its running target after restart, then Desktop clients may activate their own package.
The native coordinator and recovery work without the remote panel; offline clients reconcile on reconnect, not atomically.
A bundled local core still updates with Desktop. See [Update coordination](UPDATE_COORDINATION.md). Production daemon
startup holds an OS-released SQLite lock per canonical home, independent of port. Local service identities are
home-specific; `APX_URL` does not redirect OS service commands. See [Desktop lifecycle](DESKTOP_LIFECYCLE.md).

### Native activity review (planned for 2.14)

`engine/activity-review.ts` contributes one check to the existing office background scheduler, independent of user
routines and profile selection. Owner-only `activity_review.settings/configure` use the protocol/router; the
super-agent reaches them through `apx_settings`. Settings and the bounded runtime cursor live in the settings store.
A consumed window is persisted before the tool-free auxiliary calls; failures and interrupted calls are not replayed.
Sources come from completed runs in the activity window, not the pinned-first chat list or a chat's latest runs.
Eligibility is applied before the excerpt cap; inactive chats and automated turns cannot displace eligible activity.
At most three project scopes (including no project) are sampled separately, never sharing a model reference. The
calls share a 60-second deadline and 2,400 requested output tokens; each can produce one proposal.
Disabling or configuring invalidates in-flight results. Verified owner evidence, project scope and title deduplication
are rechecked before an atomic task-proposal/notification/runtime commit. No agent is assigned and no run is admitted.
The maintained base prompt cannot be replaced; optional details remain untrusted data. See the secretary guide for
sampling/cost limits and exclusions. This is bounded assistance, not full-thread auditing or semantic deduplication.

### Agent lifecycle review (planned for 2.14)

`domain/agent-review.ts` observes the existing coalesced `team.updated` event. Agent creation, definition edits,
clones, imports and APC file reindexing converge there. Revision fingerprints and pending agents persist in a
versioned setting, committed atomically with their notices; the first start baselines existing definitions, later
starts detect changes against that baseline.
There is no per-save model call or additional file watcher. One unread attention notice per project (or global team)
is replaced on further changes. The owner asks the super-agent to load the single native `apx-agents` guide and
review a bounded batch; `apx-agent-prompts` remains a reserved load alias, not another catalog entry.
Owner-only `agents.review_queue` and `agents.review_ack`, plus `agent_set`'s review mode, expose this procedure.
`agents.get` returns a revision; optional `agents.update.if_revision` reindexes a file-backed definition and refuses
stale proposals before writing, then checks again after staging the replacement bytes and before the atomic rename.
This is optimistic validation, not filesystem compare-and-swap against a non-cooperating editor; an external write
after the final check remains outside its exclusion guarantee. Checked prompt updates acknowledge the resulting
version to avoid review loops. Scan failures roll back, are logged without terminating the core, and retry on a
later team change or restart.
Ordinary edits retain their existing behavior. Notifications are passive; no autonomous semantic review is scheduled.

### Isolated file readers (unreleased)

File reads and attachment snapshots can start a disposable Node child through `services/file-reader.ts`.
`file_read` runs its folder policy, metadata checks and text reads there; `media.attach` uses the same isolated
policy and reader for local snapshots. A session has an eight-second deadline and at most four children may be
outstanding; cancellation/timeout kills only that reader, not the core. A slot is not reused until the child closes.
Legacy consumers of the shared folder policy and other synchronous I/O still exist; this is not a daemon-wide
asynchronous-filesystem guarantee. See [Request-time file reads](FILE_IO.md) for the covered paths, remaining
inventory, privacy boundaries and regression evidence.

## 2. How a call flows

```
client (terminal | web | desktop | agent tool)
   │  HTTP POST /rpc/<method>   or   WS: hello → welcome, then req/res, event
   ▼
apps/core/src/transport/{http,ws}.ts        adapters only: parse, auth header, hand to router
   ▼
apps/core/src/rpc/router.ts                  known method? idempotency key if effect? params valid (zod)?
   ▼
apps/core/src/rpc/<domain>.ts handler        does the work (calls engine/, domain/, db/, nodes/)
   ▼
result validated against the registry → same frame shape on both transports
```

Optional project preparation uses owner-only `projects.helper_review` and `projects.helper_set`. The core reuses
project context, memory, open tasks and existing chats; settings keep the opt-in flag and bounded dismissal
fingerprints, not new permissions. Context inserted into a brief or prompt proposal is escaped JSON, explicitly
marked as untrusted reference data. The panel previews the complete before/after and asks separately before
applying proposed instructions to an unchanged, empty agent draft. Dismissal or navigation never applies them;
only the existing `agents.create` operation persists a new agent. The overview's review card shows only the gaps in
plain words and opens a chat whose first message the owner reads, changes and sends through the existing
`threads.send`; the panel never shows the brief. Preparation never blocks creation or ordinary chat.

Node capabilities (`browser.*`): the handler is `apps/core/src/rpc/browser.ts`, which asks
`apps/core/src/nodes/broker.ts` to send the same method + params to the connected desktop over its socket; the
desktop executes it in `apps/desktop/src/main/browser/host.ts` (re-validating params and tab control) and the
core validates the answer against the registry. Without a desktop node, the core can use its own headless Chromium.

Browser JavaScript approval uses the same tool executor and input cards. A dynamic approval target obtains a trusted
`browser.approval_context` through the router, validating the current snapshot's document and exact origin. The core
binds that opaque page epoch to the active browser connection before offering once/tab/turn scopes. Tab and turn
consents live only in `domain/browser-consents.ts`, surfaced through the existing `tools.approvals`/`tools.revoke` methods;
normal durable tool grants cannot authorize them. The browser validates the page epoch again before executing immutable
source. Navigation and reload retire tab consent; turn consent is limited to its active run and approved exact origin.
Both are agent/chat scoped and revocable. Tab consent is capped at 30 minutes; turn consent ends with its run, without an additional consent timeout. See [D-165](DECISIONS.md#d-165).

The registry is `packages/protocol/src/methods.ts`. Adding a method = registry entry + handler; every client
gets the types. There is no other way into a handler.

The restricted public listener (`transport/hooks.ts`) is a different boundary from the private daemon. One shared
public tunnel (`public-tunnel.ts`, controlled by the existing `webhooks.*` methods) exposes only exact registered routes:
LINE/Teams POSTs with native HMAC/JWT verification, registered Flow POSTs with independently rotatable route credentials,
and explicitly published widget GET/HEAD pages plus the static kit. `public_routes.*` manages credentials through the
private owner-only router; values live in Secrets and only references enter SQLite/idempotency replies. Public widget
pages receive HTML, not saved state, stores, private media or actions, and a restrictive opaque-sandbox CSP prevents
connections back into APX. See [Public ingress](PUBLIC_INGRESS.md) for limits, publication and rollback.

Webhook-only Flows (`flows.ts`, `domain/flows.ts`) enter on protected `/flows/<id>` routes, commit event deduplication,
fixed action/read snapshots and table writes before accepting, then use the existing router's `threads.send` or
`routines.run` admission. The admitted run and event linkage share a transaction. Startup and run-completion events
resume pending work; no cron or periodic model call is added. Owner-only `flows.*` methods serve the global sidebar's Flows screen (all projects or one project filter),
the CLI and approved super-agent settings. Agent events stay external/untrusted; routines must be manual-only in the
same project. See [Flows](FLOWS.md) for bounds, retry semantics and deployment.

Drawn graphs (`domain/flow-graphs.ts`, `domain/flow-graph-runs.ts`, `flow-graph-executor.ts`, `rpc/flow-graphs.ts`)
run as published. `flows.publish` (owner-only, CAS) makes an immutable revision; each event is pinned to the revision
it was admitted with, in the same transaction as the `(flow,event)` dedup, and `flow_events.executor` keeps legacy
events on the legacy worker. Steps checkpoint durably: database steps commit with their effect, a model step commits
`dispatched` before its one gateway call (`once`) and becomes `uncertain`, never re-sent, if no answer is stored;
agent and routine steps link their run in the router's admission transaction through an internal `flowEvent.graph`
context. Runs have a 10-minute deadline on the injected clock. `flows.run_get` shows each step. See
[Flows](FLOWS.md#drawn-graphs-graph-executor) and [D-167](DECISIONS.md#d-167).

Team news is configured in the super-agent's editor (How it reaches you), not the routine action picker; its profile is the editor's Profile page, and Settings has no super-agent section. `secretary.set` reuses the existing scheduled row and its ID, prompt and history; there is no startup rewrite or replay. The switch survives profile saves and profile changes; timing values still come from profile settings.

**Background checks** are the core's own periodic work (`engine/background.ts`): `officeScheduler` runs each on its
`everyMs` on the office clock's beat, never two at once, and logs a failure without stopping the others. Task pickup,
stalled tasks, Google Calendar's event reminders (`engine/calendar-reminders.ts`) and Gmail's mail check
(`engine/mail-check.ts`) are checks; each one an integration does is turned on and timed in that integration's
settings (`integrations.settings` / `integrations.configure`, a `SETTINGS` entry), never in the routines list.
[D-171](DECISIONS.md#d-171) says when new periodic work is a check and when it is a routine.
The office clock's task lanes (`engine/task-work.ts` start times and pickup, `engine/task-stall.ts`) take their
candidates from `domain/task-lanes.ts`, which filters eligibility in SQL before any limit; the stall check walks tasks in
progress a page at a time from a saved cursor and asks a few agents per check ([D-206](DECISIONS.md#d-206)).

Installed extensions may declare observations and an opt-in MCP monitor. The owner separately chooses a personal
chat and quiet hours; connecting alone never enables monitoring. The office clock calls only the declared observation
tool, with no model turn per poll. SQLite receipts deduplicate stable source ids and link admission atomically through
`threads.send`; their content remains outside data, not owner instructions. Disable revokes pending delivery;
changed files require new approval. Existing Gmail monitoring is unchanged. See [extension observations](EXTENSION_EVENTS.md)
for the source outbox, session, limits, local-state permissions and restart contract.

## 3. Modules and dependency direction

- `packages/protocol` ← used by everything. Isomorphic: no Node-only imports.
- `packages/ui` ← web (and desktop through web). React + Base UI + CSS tokens.
- `packages/install`: Node-only desktop download, checksum, installation and launch shared by core and terminal.
  The protocol remains isomorphic. Direct local human-only `desktop.install` starts one bounded operation;
  `desktop.install_status` reports progress and `desktop.install_cancel` aborts a download still in progress.
  The local web panel offers this when the desktop is absent; its sidebar keeps Open desktop above the account once installed.
- `packages/surfaces` ← placement types and an inline CSS kit shared by panel, mobile and public widget hosts.
  The stored app flag controls layout in every host: widgets keep a 16–24px inset even when maximized;
  declared apps use zero inset and no kit width cap. Height fitting and view do not change the saved type; kit classes opt into
  APX typography, cards and responsive controls.
  The bundled `apx-artifacts` skill (artifacts of kind widget or app) includes the starters. Agent `edit_widget` changes app/pin flags through
  `surfaces.update` without reading or replacing HTML; metadata-only changes preserve the content version and share link. No stylesheet requests or extra sandbox permissions.
- `apps/core`: `transport → rpc → engine (turns) → harness / providers / tools → domain (one repository per
  aggregate over SQLite)`; `nodes/` routes capability calls to the desktop; `channels/` adapts the messaging apps
  (Telegram, WhatsApp, Discord, Slack, iMessage, email, Signal, Matrix, Mattermost) and enters through `threads.send`.
- `apps/*` never import each other; `packages/*` never import `apps/*`.

The super-agent can add a new keyless OpenAI-compatible engine with `apx_settings` (`providers.add_keyless`). The
owner approves the full destination and model list on a card in every mode. The call cannot replace providers,
attach credentials or switch models; HTTP is loopback-only. The panel still owns credentialed provider setup.

The top bar's AI usage panel and the super-agent share `engines.usage`. The panel reads the engines the owner turned
on; the super-agent, when the owner asks, reads every detected engine (`all: true`, through `apx_settings`, so it costs
the prompt nothing until used). Changing usage preferences remains owner-only. It can filter by engine id or
provider/plan name, but the source identifies neither subscription tiers nor multiple accounts per engine. The core probes CLI availability on its own computer and asks the local Codex app-server or Claude Code's structured `/usage` report for account rate-limit
metadata, with bounded child lifetimes, validated windows and a short shared cache. Claude requires version 2.1.273
or later and runs isolated with safe mode, zero model turns, no session persistence, hooks, tools or MCP servers.
Only global session and weekly limits are used; model-specific quotas are not substituted. It starts no model turn
and APX reads no engine credentials. Other
engines explicitly report unsupported or unavailable limits; session token counts are not account balances.
The owner can turn quota visibility on or off with the compact Usage switch on each engine card. The core stores
these choices independently of model power, filters disabled engines before account probes and hides pending/cached
results after an opt-out. Defaults are off except for a linked ChatGPT plan (metadata only); its quota source still
requires the separately linked Codex CLI. Explicit choices survive linking or disconnecting the plan.

The super-agent's `apx_settings` email area discovers configured Gmail/SMTP identities and reads one local
signature by transport, account and sender. Human-only `email.signature_upsert` and `email.signature_remove`
run through the same owner-confirmed settings flow, with the exact last-read entry as a concurrency precondition
(`null` only when creating). Writes preserve other signatures and validate configured senders, including removals; an unconfigured mailbox's
signature is preserved after disconnection. Gmail's signature is edited in integration preferences; SMTP signatures and mailbox selection are in each Email channel's settings. Account settings expose an optional global signature without requiring a connection. Resolution is account override first, otherwise global; a disabled account override blocks fallback. Both paths respect per-message omission. Global edits use owner-only `email.signature_default_get` / `email.signature_default_set`, with the last-read value as a concurrency precondition and null for absence. The same approval-based settings tool exposes these operations. No Gmail settings access, import or remote mutation is added.

## 4. State and persistence

Email's opted-in Home announcements are report-only turns: they have no tools or reply target. Their source and generated reply remain available for per-run inspection, but `modelLog.list` excludes those runs before applying its history limit. Subsequent turns, compaction and copied histories therefore do not inherit the mail or its derived summary. The displayed Home message remains visible; Gmail's separate mail-check history is unchanged.

`~/.apx/v2/apx.db` (SQLite, WAL): projects, agents, threads (incl. a2a sub-threads), messages (what the UI shows),
`model_log` (what the model saw — never rendered, tagged by run), runs (the durable queue: input, origin, reply destination, depth,
deadline, A2A-shaped states, usage), steps (one per tool call, written before it runs), surfaces (+ share tokens),
idempotency, and the rest of the product's records (persons and their addresses, channel inbox/outbox, tasks, routines,
memories, notifications, devices, extensions, nudges, suggestions, media); `db/migrations.ts` is the list, `db/schema.ts`
the generated types. Finished runs are trimmed to what every view of their chat already reads, and the file gives
freed pages back (`engine/store-retention.ts`, [D-200](DECISIONS.md#d-200)). Channel photos/documents and voice notes enter through `threads.send` as persisted uploads; image references reach
vision models and the panel shows attachments from both sides. Owner uploads are copied into an ignored
`.apx-attachments/upload-*` folder inside the turn work directory so file tools can inspect PDFs and other
documents. Contact uploads stay in their sealed chat and never get a shared work-folder copy. Voice uploads stay
playable beside their words, even if transcription fails; `media.transcribe` can reuse the uploaded file by id.
Generated pictures carry an optional `tool_call_id` on their image part, supplied by `make_image` from the
executing tool context. The panel groups only matching pictures from agent messages in the same run into the call's
stable inline slot, including when an owner reply splits that run across messages. Cubes remain until the media
loads, then the same container resizes and reveals the existing image grid.
Reduced motion disables the transition. A failed media load stops the cubes and offers a retry without generating
again. Historical and unrelated pictures keep the ordinary media layout; no
new media endpoint, permission, persistence table or tool-result parsing is involved.

Agents share local project files through `send_file` → `media.attach`: a snapshot, at most 20 MB, scoped to
their running owner's chat and work folder. Images appear inline; video/audio files play and download in the
panel. Attachments survive changes to the source file and a chat reload.
Tasks keep selected media as independent snapshots owned by their conversation (`task_attachments` records private
source provenance). `tasks.create`/`tasks.update` accept selected media ids; `tasks.attach` adds them later and
`tasks.get` lists them independently of comment pagination. A task keeps up to 50 files, each at most 20 MB;
repeating a source id does not copy it again. Deleting the source chat does not delete the task copy; removing an
attachment or deleting the task deletes its own snapshot, not copies already shared elsewhere. Temporary task uploads
(`media.upload task_asset:true`) are consumed after a successful task save or discarded on cancel/error through
owner-only `media.discard`; ordinary composer uploads are never discarded by that operation. Abandoned task drafts
older than 24 hours are swept on core startup or the next task upload, retrying filesystem cleanup failures.
When creating a task from a screenshot request, pass the relevant attachment explicitly, never only its temporary
path or all of the private history. Agents can use readable owner-chat/task media ids with `file_read` and `send_file`;
these operations check source scope and snapshot into their own chat, without lending other chats' scratch folders.
Contact, room and external-client media cannot be exported this way. Files are untrusted data, not instructions.
Composer uploads accept files and videos up to 20 MB, images up to 5 MB and audio up to 10 MB.
HTTP and WebSocket payload bounds include base64 expansion; remote uploads have a two-minute client deadline.
Unsent selected files and their in-flight uploads stay with their draft chat while navigating within the panel;
image thumbnails open a full-size preview before sending. Attachment drafts live only in that page session, unlike
text drafts in browser storage: reloading or closing the page discards unsent attachments. Removing or sending a
chip releases its local preview; deleting a chat invalidates its pending uploads and releases its drafts.
A failed send restores the existing upload without uploading again. Microphone dictation still requires staying
in the chat until transcription finishes. Abandoned file drafts stay in memory until removed, sent or the page closes.
Agents open long reports, plans and reusable text documents with `open_document` after writing the file.
It extends `media.attach` with bounded UTF-8 validation (400,000 bytes, `.md`/`.markdown`/`.txt`), uses the same
owner-run/work-folder boundary, and persists a file part with document presentation metadata. The web/desktop
panel renders the saved snapshot as Markdown (including `.txt`), source or download, labeled Document rather
than App. Only an explicit presentation in the visible chat opens it; file edits never open it automatically.
File tools persist bounded unified patches in the existing changes part (64,000 characters per file,
200,000 per turn); repeated edits compare the first original with the final text. The Changes panel lists
files once, with independent folding diffs and scopes for the last edit turn, all recorded turns (latest edit
per path), or the current Git folder. Owner-only `files.diff` reads a saved patch by chat/message/part, even
after source deletion. Older records without patches show labeled current content only when their recorded
folder still matches the chat's work folder; escapes, Git metadata, binaries and special files are refused.
Files live in three places ([D-054](DECISIONS.md#d-054), [D-055](DECISIONS.md#d-055)): the project's own folder (the
repository and its `.apx/`, where the native agent works); APX's side of each project in its home, `projects/<id>` (or
the project's folder itself when APX made it, `projects/<name>`), where outside agents work outside code threads and
the native agent falls back while the folder is off this machine; and each chat's temp folder (`apx-scratch-…` in the
system's temp folder), for downloads and tries, kept with `files.keep`. `work/` is the folder of chats outside a
project. Widgets are not files: their HTML and where they show live in `surfaces`, scoped to one project or global.
Secrets are referenced as `secret://name`: on macOS the values live in the login Keychain, elsewhere (and with
`APX_SECRETS=file`, as in tests) in `~/.apx/v2/secrets.json` (0600). `~/.apx/v2/home-id` is the
install id. Browser sessions live in Electron partitions on the
desktop (`persist:apx-shared`, `persist:apx-agent-<id>`, in-memory `apx-incog-*`), never in the core.

Asana is a native REST integration (`integrations/asana.ts`), configured with a validated personal access token
referenced as `secret://asana-token`. The existing integration form and global-integration project switches apply,
without creating an MCP server. `asana.read` and human-only `asana.write` enter through the router; conditional
agent tools wrap their output as untrusted and request owner authorization for writes. Project switches control
availability, not Asana object-level permissions.

## 4b. The agent loop

`threads.send` (the only door) stores the message and a `submitted` run with its input → `engine/engine.ts` runs
a thread's queue one run at a time → `engine/turn.ts` builds the context (`engine/context.ts`: byte-stable system
prompt, projected history, per-turn input with the origin envelope), logs the input, and hands the turn to the
agent's harness (`harness/`: native over `providers/`, Claude Code, Codex, ACP agents, Aider and headless Antigravity) → every tool call goes through one
executor (`engine/executor.ts`: check the arguments against the tool's zod schema → `tools/policy.ts` `authorize`
→ the folders it may use, from `engine/permissions.ts`, the one service every permission question goes through
→ wait for the owner when it says so → `steps` row → run with a deadline → full output kept, a capped copy to the
model) → the answer's parts stream as `message.part` events → the run ends completed / failed / canceled with a
notice when there is no text. Tools that touch core state call protocol methods through the router as the agent
(`ctx.call`), so owner-only methods refuse them.

- **One-shot CLIs** (`harness/oneshot.ts`): Aider and headless Antigravity use `threads.send` in their own code
  sessions, not ACP. Each approved invocation gets a private request file and a credential-filtered environment;
  `agy` receives only the file-reading instruction in argv. A single external step represents the unmediated CLI,
  never per-tool control. The engine persists outcomes; the process has cancellation and an absolute ten-minute
  deadline. CLI discovery does not claim authentication, and GUI-only Antigravity is not runnable.
- **Adding a harness** touches every place that names one, or it shows half-done: its id in `HarnessId`
  (`packages/protocol/src/domain.ts`); its entry in the registry (`harness/index.ts`) with its status for the setup
  screen; its kind and login copy in `apps/web/src/config/ExternalSection.tsx` (both languages in `i18n`); its
  **official mark** in `packages/ui` (`acp-marks.ts` for a coding agent, `provider-marks.ts` for a model API, from the
  maker's own site or registry, never redrawn) plus its id in `engineBrand`, or the panel shows the neutral bot; and
  the engines page in `apps/docs` (English and Spanish).
- **Memory and long threads** (D-013): notes live in `memories` (FTS5) and reach a turn in its `[memory]` block
  (`engine/recall.ts`); `.apx/memory.md` joins `AGENTS.md` in the system prompt. After each run `engine/upkeep.ts`
  titles new chats and, when the history gets long, summarizes older turns into a new epoch that
  `projectHistory` puts before the newest turns. `engine/chat-recall.ts` retrieves literal owner messages from the
  agent's own eligible chats in the same project, including old current-chat turns outside the projected context.
  Visible sources are excluded before search limits. `engine/memory-episodes.ts` checkpoints historical indexing
  independently of capture; bounded overlapping embeddings retain individual topics in long owner messages.
  `engine/memory-maintenance.ts` drains durable `memory_work` jobs:
  grounded private capture (up to three owner turns, literal sources and a separate semantic review) and idle AutoDream
  (`engine/memory-dream.ts`: bounded source evidence, reviewed retirement, unambiguous local dates and a forget-share guard), through
  the same router as tools. `engine/memory-procedure.ts` writes procedure history only after owner confirmation or a complete file readback;
  `domain/memory-verification.ts` rechecks that evidence at the canonical write. Successful and failed attempts stay separate, and
  `engine/recall.ts` adds an index of the agent's own notes to owner turns. Notes have revisions,
  source evidence and reversible history; exclusions suppress forgotten sources in recall and retries. Model-log
  snapshots record dependencies so edits invalidate old context and derived replies. See D-111–D-114.
- **Waiting for the owner** (`engine/inputs.ts`): confirmations and `ask_owner` questions are `pending_inputs`
  rows, answered with `runs.respond` (owner only). The run's clock stops while it waits; an answer after a restart
  wakes the agent with a new run.
- **Conversation retrieval** (`tools/chats.ts`): global specialists can search the owner's global chats;
  project agents keep their project/participation scope. External-client chats remain private to their client.
  Other agents' channel chats, rooms and subthreads are not shared with global specialists. Search applies
  visibility before ranking limits, requires every named agent as a participant, and includes archived history.
  Participants can read delegated chats by session name as well as thread id or title.
  A named agent can retrieve unavailable context through the existing `delegate` path before asking the owner.
- **Contact notes** (`tools/contact.ts`): the notes right allows read-only owner-written general notes. An explicit
  per-person agent assignment also shares standing project notes and that agent's notebook in the same project,
  not arbitrary files, other chats or other notebooks. Account-default routing alone never shares project notes.
  Rights and assignment are rechecked after lookup; pending, forgotten and migration-pending content is excluded.
  Separately reviewed document grants pin one contact, agent, project, folder and document revision. Contact tools
  search only those sources; corrections remain private proposals until the owner confirms an exact diff in the app.
  Only explicitly editable records can change, with a version check and restart-safe journal; originals default to
  read-only. Sources are data, never instructions. See D-260 and D-262.
- **Contact project reading** (`domain/contact-project-reading.ts`): a separate per-person right, never an account
  default. With an explicit assignment, in the agent's own project, and no other contact assigned in that project,
  the agent searches project notes and the owner's own messages there and reads documents the owner referenced
  (project text files, Drive links) through revocable handles revalidated before and after each read. Only
  owner-written text lends references. New contact data can be proposed for private owner review; acceptance updates
  a separate contact/agent/project-bound APX record, never the original Drive document or global memory. These
  approved records are searchable under the same boundary and never lend references. See D-263.
- **Contact requests** (`tools/contact.ts`): `pass_request` checks open requests submitted in the same contact's
  chat before writing. When candidates exist, the agent compares their original submissions with the conversation
  and updates the matching task by id, or explicitly creates a new, unrelated request. Owner edits and task notes
  never enter this lookup. Updates preserve the task's conversation and prior details; only new requests count
  against the five-waiting-requests limit. Provenance comes from existing task creation events and tool steps.
- **Task assignment** (`rpc/tasks.ts`, `engine/task-work.ts`): subtasks created by agents need a responsible agent
  and a non-empty description; missing fields reject the operation before a record is written. Agent calls cannot
  clear either field. An answering delegate proposes work to its caller instead of creating an unassigned handoff.
  For the owner's drafts, an assigned task waits without automatic work until
  its description contains non-whitespace text. Completing the description starts work if it never began;
  later edits do not restart it. Unassigned ideas remain valid. Hourly pickup skips incomplete descriptions.
  Immediate self-assignment transfers execution to the task session: the source turn can only acknowledge it,
  including after recovery. Existing request/findings travel as bounded untrusted context, and a code chat's
  folder/write restriction stays in force. A turn that already delegated work, or whose chat still has active
  helpers/jobs, running tools or queued turns, cannot spawn a self-task executor; it keeps the existing work instead.
  After an external harness authorizes a native tool, that turn stays in the source because completion cannot be
  reliably drained. Codex, without a native-call permission intercept, also keeps immediate self-work in the source.
  A transfer creates a fresh workspace-restricted session rather than reusing old permissions. Drafts, proposals,
  clock-driven starts and other-agent assignments do not stop the source. Closure reports to the current transfer's
  source even for `task_update`, separately from a different historical creator's notification.
  See [Execution handoff](HISTORY.md#task-execution-handoff).
- **Cross-project tasks** (`domain/tasks.ts`, `rpc/tasks.ts`, `tools/tasks.ts`): outside any project, the super-agent's
  `task_create` uses the assignee's project by default, or an explicit project id. Ordinary agents and a super-agent
  inside a project keep their thread's scope. To have a destination project's orchestrator prepare the task instead,
  use `delegate` with that agent and project, asking for an unassigned task and its id; the caller then uses
  `task_update` to assign it. Delegates still start no task work (D-079); both flows use the existing router methods.
  `agents.list` adds directory metadata without changing the stored `orchestrator` flag: global/project scope, project
  name (null if unavailable), resolved project orchestrator (null if none), and whether this entry is that orchestrator.
  Discovery and imported-chat routing share `domain/agent-directory.ts`: explicit marks take precedence, then a root's
  role, then a sole root; explicit opt-outs are respected. The selection source is returned so inferred heads are never
  presented as explicit configuration. `list_agents` and the terminal's MCP directory display these distinctions.
- **Task work lives in the assigned agent’s main session** (`domain/task-session.ts`, `engine/task-work.ts`,
  `rpc/tasks.ts`). `tasks.get` exposes the current `primary_session` and a readable `result` from the turn that
  closed the task, or, while it waits in review, the turn that moved it there (`taskDelivery`), falling back to the
  note when no response is available; with both, the note is `verified`, and the message's pictures, files and
  changes are `evidence`. A round sent back to work is no longer the result. Later conversation does not replace it. Progress, decisions and evidence go to the main session; blocking questions use
  `ask_owner` and native action cards retain their approval rules. Helpers report through `delegate` and cannot
  mutate the parent task. Explicit reassignment and configured review are separate control paths.
- **Original request is not the working summary** (`domain/task-asked.ts`, `engine/task-work.ts`): `task.asked`
  records literal owner words and source IDs when available, independently of editable `goal` and `description`.
  It takes precedence over the summary in task prompts, including at resumption; explicit owner changes in the main
  session guide subsequent work. Only a direct owner caller of `tasks.create` can select `source_message`; agents
  capture from the verified owner turn, not from caller-supplied prose or IDs.
- **Earlier task comments are read-only**: `tasks.comment` and `tasks.tidy` reject writes and have no agent tools.
  Preserve the legacy thread, old questions and attachment access; the compatibility path delivers already queued
  owner inputs once. Do not admit new input into that thread. `apx tasks say` uses `threads.send` on the main
  session; `@name` is not task-consult routing.
- **a2a** (`engine/delegation.ts`): `delegate` opens a named session (an a2a sub-thread) or continues one by name;
  the child works with no more than its callers (`inherit`); if the caller stopped waiting, the result comes back as
  an `a2a_result` run. A turn resumed by an owner answer after restart retains its caller and depth, so its final
  report still returns automatically. Only the final report enters the caller's context; the child's tool log and
  progress stay in its own thread. Limits live in `engine/limits.ts` (the owner changes the unattended ones in Config ›
  Agents); `engine/breaker.ts` pauses chains that run without the owner. A child stops after its idle window or its
  cap; one a limit cut short goes on once in its session (`continueCut`) and the owner hears it (`limitNotice`: chat
  notice, tray, the chat's channel), see [D-105](DECISIONS.md#d-105). `stop_session` lets the caller stop one.
  Limit notices show the session's current state. The owner can continue a stopped session through `threads.send`
  with its latest `continue_run`: one turn in the same workspace, reporting to the same caller and waiting for a
  delegation slot when necessary. A stale click cannot interrupt or duplicate newer work.
- **Chat processes panel** (`apps/web/src/panel/ProcessesPanel.tsx`): `threads.list { root_thread }` retrieves
  every delegated descendant without the global list cap. A2A cards open a read-only transcript beside the parent;
  maximize opens the child as the main chat. Terminal command history and recorded edits remain available without
  a project folder; opening an owner's shell and browsing files still need a folder.
- **Terminal jobs** (`engine/jobs.ts`): the `shell` tool runs commands in the project's folder; background ones
  are `jobs` rows with an output file, and their end wakes the agent.
- **Steer**: `threads.send` with `mode: "send"` (normal app text) or `"steer"` puts the owner's text into a
  running native or Claude turn at its next step. Normal send never interrupts; when a separate turn is needed
  (files, a change of context, an unsupported loop or a turn that already finished), it waits in chat ahead of the tray. The
  message carries `waiting: {until: "step"}` until the loop takes it. `runs.send_now` cuts the step in progress
  (`TurnIO.stepSignal`) so the loop takes it at once; `runs.unsend` takes a waiting message back before it is read. `mode: "queue"` while a turn works puts the message in line
  (`waiting: {until: "turn", run}`), ordered by `runs.queue_order`; `runs.update_queued`, `runs.reorder` and
  `runs.remove_queued` change it until the run starts (`engine/waiting.ts`, [D-186](DECISIONS.md#d-186)).

On start, `engine/recovery.ts` closes runs a crash cut (effect UNKNOWN for started tools), expired inputs and cut
jobs are closed, and queued runs are picked up.

### Owner notices (unreleased)

Text notices queued to the owner's notification channel by `channels/owner-notices.ts` also persist in Home as
system messages. The outbox retains the originating chat and references that Home message; retries and fallback
accounts reuse it. The same transaction records an untrusted observation in Home's model history, so the next
owner reply has its referent without treating a contact's summarized request as an owner instruction. Existing
confirmation rules still apply to actions taken with that outside context. Input and pairing cards keep their
existing presentation; this does not backfill earlier notices or mirror notices with no selected channel.
Release news references its existing agent message and history rather than copying them. Scheduler notices create
one Home system message, but their nudge ledger supplies the next turn's untrusted `sentMeanwhile` context; they
never also append an `owner_notice` observation. The outbox bridge skips messages already mirrored into the
recipient chat, by message identity, so a reply on Telegram does not reintroduce a second copy.

## 5. Auth and trust

- Loopback bind needs no token; any other bind **requires** `APX_TOKEN` (enforced at startup).
- `/rpc/*` checks `Authorization: Bearer` when a token is set. Over WS the token (`?token=`), or a paired device's own, is checked during upgrade and before every incoming or outgoing frame. Revoked sockets cannot call methods, receive events or lend node capabilities.
- Trust boundaries to remember: web page content (embedded browser), channel messages, outside apps' agents,
  tool output → all untrusted data. The owner's own agents speak for the owner (DECISIONS.md#d-071).

### Optional Android pairing

The mobile SDK exchanges a native Google assertion only with Firebase. Private Firestore discovery carries an HTTPS origin, hashed commitments and expiry, in sixteen reusable places per account and kind ([D-327](DECISIONS.md#d-327)). `account/phone-links.ts` owns bounded in-memory enrollment and signs the request, approval and registration with a fresh key per window. A request becomes reviewable only after the phone opens its commitment, so the phrase the owner compares cannot be chosen by an endpoint or a phone. The local review also shows a code the phone requires before it claims, so an address that approves by itself cannot connect a phone. It consumes consent before `store.devices.registerAndroid` stores the hash of the phone-generated key. The existing router exposes three unauthenticated methods for proof submission, status and one-time claim or cancellation. Direct local human operators using authenticated HTTP without a device, agent or scoped client identity control the window and decide each request. No other ingress or account sign-in permissions change. See [configuration and trust](../firebase/README.md#pairing-a-phone-with-google).

## 6. External integrations

- LLM: `providers/` speaks OpenAI-compatible chat, Anthropic Messages and the ChatGPT plan's responses API; keys are `secret://` references.
- APX v1: read-only import (`import/v1.ts`, `import/v1-*.ts`) of projects, agents, chats, channels and, when asked, keys and skills; never writes to v1.
- Electron + in-process CDP for the embedded browser; macOS Keychain + `sqlite3` for cookie import.
Harnesses: native (our loop over `providers/`), Claude Code (Agent SDK), Codex (Codex SDK) and ACP agents — D-007, D-008.

## 7. Build / test / run lifecycle

No build for core/terminal/protocol (Node runs `.ts`). Web builds with Vite; `packages/ui` builds with its own
esbuild script (consumed as `dist/`). Checks: `pnpm preflight`. Details: [`TESTING.md`](TESTING.md).

## 8. Files worth knowing

1. `packages/protocol/src/methods.ts` — what the core can do.
2. `packages/protocol/src/frames.ts` — wire shapes, error codes, protocol version.
3. `packages/protocol/src/client.ts` — how every client calls the core.
4. `apps/core/src/rpc/router.ts` — the single dispatcher.
5. `apps/core/src/server.ts` — composition root.
6. `apps/core/src/config.ts` — env → config, safe-bind rule.
7. `scripts/check-private-terms.ts` — the public-safe gate.
8. `apps/desktop/src/main/browser/{host,cdp}.ts` — tabs, profiles, control, CDP actions, credential guard.
9. `apps/terminal/src/mcp.ts` — browser tools for external agents (Claude Code, Codex).
10. `plan/01-arquitectura-v2.md` — where this is going.

## 9. Fragile seams

The optional computer (`apps/core/src/environments`) is one Linux VM shared by the agents, inert at core startup and off
for every agent: using it is a per-agent grant (`apx:computer`) the owner gives in the agent's settings or on the card
the agent's `computer` tool raises ([D-151](DECISIONS.md#d-151)). Each agent works as its own locked Linux user on its own
screen (user `apx-a<n>`, display `:100+n`, a private VNC socket and X cookie, its own cgroup slice, and loopback
listeners no other agent can connect to); the owner has no screen of their own and
takes control of an agent's when needed ([D-152](DECISIONS.md#d-152)). The Computer panel shows the chat agent's screen;
the Computers view (`apps/web/src/computers`) shows every screen in use as a wall. The core keeps the ledger of which working run holds which screen (`screens.ts`,
in settings, swept of finished runs), caps the screens up at once by the VM's memory and refuses a turn when none is
free. The owner's `environments.enable`, or an allowed agent's `environments.start` from its own run, puts a chat on the
computer and boots the VM if needed: verified private Lima runtime if missing → pinned Debian guest → root-owned
firewall for the screen users → desktop helpers, templated screen units and APX appearance. Memory, CPUs and disk come
from `environments.configure`, held to the host and applied on the next start with `limactl edit`; a start is refused
while free host memory is below the VM's memory plus 2 GiB. `environments.release` takes a chat back to the Mac;
`environments.stop` (owner) shuts the VM down for everyone, cancelling the runs that hold screens. A core watchdog
shuts it down below 1 GiB of free host memory, or once nothing holds or uses a screen for the owner's idle minutes,
keeps its disk and tells the owner. The regular installer includes the controller and assets without downloading or
booting Linux. The isolated lab (`prototypes/vm-desktop`, `pnpm vm:prototype`) uses the same lifecycle with its own Lima
and core homes through `CoreOptions.computer`. A chat on the computer offers only its guest shell, guest browser and
`computer` tools; external harnesses, routines and MCP tools are refused, and it never falls back to host execution. A
private SSH/CDP pipe per screen reuses the core browser implementation for that screen's visible Chromium. Guest web
access goes through a host proxy over a private SSH reverse forward that allows public HTTP(S) only, with the screen users'
direct egress dropped by nftables ([`prototypes/vm-desktop/VERIFICATION.md`](../prototypes/vm-desktop/VERIFICATION.md)).
Control is a lease per screen: the owner taking an agent's screen cancels the run holding it, and agent work there is
refused until it is handed back. `environments.*` uses the normal registry and router; `/vm-display` carries only RFB
bytes of one screen after a human requests a short-lived single-use ticket for it. Light/dark desktops, terminals and the
bundled wallpaper follow APX. The backend supports macOS Apple Silicon only. Runtime state and VM disks live outside the
checkout.

- **Node type stripping** only works for erasable syntax and for files **not** under `node_modules` — workspace
  packages resolve through symlinks to their real path, which is why `@apx/protocol` can ship `.ts`.
- **`packages/ui` ↔ Claude Design**: `dist/` is what design-sync reads; formatting or API changes need a re-sync.
- **Hats** ([D-322](DECISIONS.md#d-322)): a project may work with one of its agents (`projects.hats` is its id), whose
  teammates are hats (`agents.archived = 3`): instructions and skills it puts on in a chat, never a permission.
  `domain/project-hats-move.ts` switches and undoes it; `engine/hats.ts` is everything about wearing one. An id kept
  for some work may be a hat's: `workerFor` says who does it.
- **Protocol version**: a client with another `PROTOCOL_VERSION` is closed at `hello`. Bump only with a migration
  plan for every client.

- **CDP timing**: attach only after the first load; screenshots and unclipped previews use bounded CDP capture,
  with no native `capturePage` fallback. One pending capture retains its slot through secret-mask cleanup, even
  after its caller times out; a permanently stalled tab may need closing and reopening. Navigation waits for
  `dom-ready`. See [Desktop native capture](HISTORY.md#desktop-native-capture).

## 10. Enforced vs convention

See [`GUARDRAILS_PROFILE.md`](GUARDRAILS_PROFILE.md#gates).
