# Decisions

Durable architectural choices. Code points here with `See DECISIONS.md#d-NNN`. Product-level reasoning lives in
`plan/`.

Each entry is `## D-NNN — date — title` under its own `d-NNN` anchor, in number order; a number is never reused.
A later entry that amends or supersedes one says so, and the older one carries a pointer to it under its title. Two
numbers were taken twice by parallel branches and stay so: the second entry of each keeps a suffixed anchor
(`#d-059-routines`, `#d-182-news`). Number 146 was never used.
An entry merged whole into a later one keeps its anchor and title and one line that says where its rule now is;
its text as decided is in [HISTORY](HISTORY.md#merged-decisions). `pnpm check:decisions` checks all of this.

<a id="d-001"></a>
## D-001 — 2026-09-30 — TypeScript everywhere, run natively on Node 24
Core, terminal and protocol are `.ts` executed by Node's type stripping: no build step, no `tsx`. Consequence:
erasable syntax only. Rust/Go were rejected for the core: APX is I/O-bound and every agent SDK that matters is
TS/Python first. Speed comes from native tooling (TS 7, Biome, Vite 8).

<a id="d-002"></a>
## D-002 — 2026-09-30 — One contract, one dispatcher
`packages/protocol` holds every method (params, result, effect); `apps/core/src/rpc/router.ts` is the only way into
a handler, shared by HTTP and WS (and later node links and agent tools). Replaces v1's hand-written REST + separate
WS hubs + per-surface type copies.

<a id="d-003"></a>
## D-003 — 2026-09-30 — 5 apps + 4 packages, not 12 packages
Core modules are folders with lint boundaries. A module becomes a package only when a second app consumes it.

<a id="d-004"></a>
## D-004 — 2026-09-30 — Electron for desktop
The embedded browser needs Chromium with CDP and isolated session partitions; the system WebView used by Tauri
(WKWebView on macOS) offers neither. Evidence in `plan/research/06-navegador.md`.

<a id="d-005"></a>
## D-005 — 2026-09-30 — `packages/ui` lint findings as warnings (ratchet)
*Closed 2026-09-30: every finding is fixed and the override is gone.*
The design system predated the lint gate and had a11y/array-key findings, so a `biome.json` override downgraded
them to warnings while the gate landed. All findings are fixed and the override is removed: `packages/ui` now gets
the full rule set like every other package. Lists whose items carry no id key by content (`src/keys.ts`), not by
index. The fixes change markup, not visuals or the public API; a Claude Design re-sync is due.

<a id="d-006"></a>
## D-006 — 2026-09-30 — Biome instead of ESLint + Prettier; `node:test` instead of Vitest
Fewer dependencies and one fast binary. Vitest may be added for `apps/web` component tests if needed.

<a id="d-007"></a>
## D-007 — 2026-10-01 — Claude and Codex run as harnesses with the user's own login
*Amended by [D-042](#d-042) (2026-10-05): the ChatGPT plan runs in APX's own loop, and the Claude and Codex harnesses keep to APX's tools; and by [D-043](#d-043) (2026-10-05): agents and the router run on model APIs, CLIs only in their own sessions.*
An agent's turn can run inside the user's installed `claude` (Claude Agent SDK, `pathToClaudeCodeExecutable`) or
`codex` (Codex SDK). APX never implements their OAuth nor reads, copies or refreshes their tokens: each CLI uses
its own login on the user's machine. APX keeps identity, system prompt and tools: Claude gets APX tools as an
in-process MCP server; Codex gets them through `apx2 mcp --run <token>`, a stdio proxy bound to one run by a random
token that dies with the run. Claude runs isolated (`settingSources: []`, only WebSearch/WebFetch built-ins,
`permissionMode: "dontAsk"`); Codex runs read-only with no approvals. Each thread keeps the harness session id so
the conversation resumes. If a harness fails before any tool ran (quota, logged out), the turn falls back to the
native model with a visible card; after a tool ran it fails honestly (a retry could repeat an effect).

<a id="d-008"></a>
## D-008 — 2026-10-01 — Our own model client: one interface, two wire formats
The built-in harness calls models through `apps/core/src/providers/`: a `Provider` config (id, transport, base URL,
key reference, models) and two transports, `openai-chat` (OpenAI, Gemini's OpenAI endpoint, OpenRouter, Groq,
Ollama, LM Studio) and `anthropic-messages`. The gateway (`llm.ts`) classifies errors (`rate_limit`, `overloaded`,
`quota`, `auth`, `bad_request`, `model_gone`, `network`, `empty`), retries what is retryable once, falls back down
the chain for that call only and reports `finish` (a `length` stop is continued, not shown as complete).
Not the AI SDK: daily use goes through the Claude/Codex harnesses with the owner's subscriptions, so the built-in
model is the fallback and the cheap path; two transports cover it without a large dependency (rule 20).

<a id="d-009"></a>
## D-009 — 2026-10-01 — One door for agent turns, and in-flight work is durable
Every turn is a row in `runs` written with its input before it starts (`engine.admit`); `threads.send` is the
only public way to create one, and delegation results, widget prompts and channels come in the same way with a
typed `origin`. One coordinator runs a thread's queued runs in order. Each tool call is a `steps` row written
before it runs and the model log is appended as the turn goes, so after a crash the core can close a cut turn
honestly: a started tool with an effect is reported "effect UNKNOWN", one that never started "not run", queued
runs run, and a finished delegation wakes its caller even when the caller's turn is long gone.

<a id="d-010"></a>
## D-010 — 2026-10-01 — Secrets in the macOS Keychain; agent harnesses get a clean environment
A Codex harness in its read-only sandbox can read any file of the owner, including `~/.apx2`, but not the login
Keychain (checked with `codex sandbox`). So on macOS secret values live in the Keychain (service `apx2` for the
default home and `apx2:<home path>` for any other, so a second home never overwrites the first's values; written
through `security -i` on stdin so no value reaches argv); `~/.apx2/secrets.index.json` keeps only names and dates.
Other platforms and tests use `~/.apx2/secrets.json` (0600). Harness processes (Claude Code, Codex) get the
environment without `APX_*` variables, and the per-run tool token travels in `APX_RUN_TOKEN`, never on argv.
Residual risk, accepted for now: a harness with web tools can still be talked into sending what it reads in a
page or a tool result; high-impact confirmation (rule 10) is the next layer.

<a id="d-011"></a>
## D-011 — 2026-10-01 — Models are named by their engine; a router picks per turn; no model names in code
A model is a ref `<engine>/<model>` (`claude/…`, `codex/…`, `gemini/…`); an engine alone means its default model.
The engine decides the harness (Claude Code, Codex, or our loop for every provider), so "engine" and "model" are
one choice. Each agent has a `model_choice` — a fixed model, a model with the router as its fallback, or the router
alone — and agents without one use the install default. The router (settings) has per-turn rules (first match:
image, size, context, channel, trigger, agent kind, keywords) and a fallback chain; a turn walks the resulting list
and moves to the next engine only if one fails before running a tool. The model lists come from the engines
themselves (`/models`, the Agent SDK's `supportedModels()`, `codex debug models`) and are cached a day. Code holds
no model names: defaults, chains and rules are data an owner sets from the app or `apx2 models`.

<a id="d-012"></a>
## D-012 — 2026-10-01 — One tool registry, one policy, one way to wait for the owner
A tool is defined once with `defineTool`: its zod schema is the spec every harness sees (Claude Code gets it rebuilt
with `z.fromJSONSchema`, never a hand-made copy) and the check the model's arguments go through. Tools that touch
core state call protocol methods through the router as the agent, so the router's rules (validation, owner-only
methods) apply to agents too. Whether a call runs is decided in one place, `authorize`: the agent's `tools:` list,
its `autonomy:` (`ask` / `standard` / `total`, from its APC file), the tool's confirm level for those arguments
(`never` / `untrusted` / `ask` / `always`) and whether untrusted content is in the turn. The owner's explicit `total`
choice skips `ask` and `untrusted` confirmations even with outside content; `always` remains mandatory. A delegated run gets the
intersection of its callers' tools and the strictest autonomy. Confirmations, questions and (later) browser handoffs
share one durable machine (`pending_inputs` + `runs.respond`): a wait survives restarts, a timeout counts as a no,
and an approval that arrives after its turn ended allows exactly one identical call. Agents' own commands
(`shell`) are not a protocol method: a method would be a door around the policy.

<a id="d-013"></a>
## D-013 — 2026-10-01 — Memory is scoped notes in the preamble; long threads get a summarized epoch
*Amended by [D-211](#d-211) (2026-11-09): imported notes are marked, AutoDream also tidies shared notes, shared notes refuse logs, and waiting notes are told.*
*Amended by [D-314](#d-314) (2026-12-13): a thread is summarized near its model's history budget, by the chat's own model, and a memory change drops only the summaries resting on it.*
*Amended by [D-328](#d-328) (2026-12-23): notes about the owner wait for no one; one saved with outside content is never standing.*
Memory is one table of short notes with a scope: `global` (about the owner, every agent), `project` (agents in a
thread of that project) or `agent` (one agent's notebook), searched with SQLite FTS5 (accents ignored). Notes never go
in the system prompt: the first turn of an agent in a thread gets its standing notes (global and its own) plus what
matches the message, later turns only new matches, in a `[memory]` block of the turn input; the ids shown are kept per
agent in the thread's context, so the prompt prefix never changes. Agents write through `memory.*` like any client,
only for their thread's project or themselves, and may not edit or remove the owner's notes; `remember`/`forget` wait
for the owner while untrusted content is in the turn. `.apc/memory.md` stays a file the owner writes, read as project
context like `AGENTS.md`. Titles and summaries use an auxiliary model: the `model_aux` setting (`off` for none), else
the API models the owner already chose; never a CLI and never a model name in code. A long thread is compacted after a
run into a fixed five-section summary (rejected when the shape is wrong) that replaces the older turns as a new epoch;
the newest turns stay verbatim, and a summary of outside content stays marked untrusted so the policy does not relax.
"Long" is either measure, whichever comes first: the last model call of the newest native run read 80% of the model's
window (provider-reported input tokens over the reported or known window), or the history as the model sees it passed
75% of the history budget in characters. The character rule stays even when the window is known: past the budget
the oldest turns would leave the context with no summary of them. Claude Code and Codex keep and compact their own
transcripts.

<a id="d-014"></a>
## D-014 — 2026-10-01 — Channels are adapters over threads.send; who writes decides everything
A channel adapter (Telegram first) only translates platform messages in and presentations out. The manager stores
every inbound message before the platform is told it arrived (`channel_inbox`, deduplicated by the platform's id),
resolves the sender by an exact address match (`persons` + `addresses`; never by a name) and then: the owner's words
go through `threads.send` with a server-side channel context (to the Home chat by default, one conversation
everywhere); a contact's go to a thread of that conversation with a sealed agent (no tools of APX or of the engine,
no memory, no projects, only that chat, input marked untrusted, reply filtered for paths and keys); a stranger gets a
pairing code the owner approves (as themselves, as a contact, or not at all), which replaces v1's
first-writer-is-owner. Everything a channel sends goes through a durable outbox (`queued → sending → sent`, retried
only when nothing went out, `uncertain` when it may have, never resent blind). Answers return to the channel the
run's stored destination, so queued messages from the app or another channel cannot redirect an earlier turn.
Approval on a channel redirects only the run being approved; resumed approvals, jobs and delegation results inherit
their original run's destination. Confirmations and options reach the owner as
buttons only the owner's address can press.

<a id="d-015"></a>
## D-015 — 2026-10-01 — Typed queries with Kysely, compiled and run synchronously
Repositories build their queries with Kysely (stable, no runtime dependencies) typed against `db/schema.ts`, which a
script generates from a freshly migrated database (`pnpm check:schema` fails when it is stale). Kysely runs only as a
compiler: `sql(db)` takes the compiled SQL and parameters and executes them on `node:sqlite` synchronously, so the
store stays synchronous and a transaction is plain code. Migrations stay plain SQL in `db/migrations.ts` (append-only);
FTS5 tables are declared by hand next to the generated types and queried with `sql` fragments. Drizzle was not chosen
because its `node:sqlite` driver exists only in its 1.0 release candidate; making the whole store async to use
Kysely's executor would have touched every caller for no gain.

<a id="d-016"></a>
## D-016 — 2026-10-01 — Routines: one scheduler that reserves before it runs; silence is an answer
A routine is a row (schedule, prompt, agent) and each run is an ordinary run in a `routine` thread of its own, listed
in `routine_runs`; its state is read from `runs`, never copied. One scheduler ticks every 15 s and, in the same
transaction that starts a run, writes the next time and a lease, so a crash, a slow run or a second tick never runs a
routine twice, and a time missed while the core was off runs once. Schedules are a small tested cron parser (five
fields, local time) plus "every N minutes" (5 at least), "once" and "by hand"; no cron dependency for ~100 lines.
The prompt is the owner's own words (trusted); the agent answers `SKIP` when there is nothing to say, and only other
answers reach the owner. Routines are owner-only methods for now: an agent creating standing work for itself is a
persistent rule and needs its own confirmation design. Known limit: on loopback without `APX_TOKEN`, "owner-only"
rests on the client declaring itself (`x-apx-actor`); a shell command an agent runs could call the API as the owner,
which is why the shell tool asks before any command that reaches APX's port. Per-client tokens (mobile stage) close it.

<a id="d-017"></a>
## D-017 — 2026-10-01 — Commitments are tasks with a person; one tray for what wants the owner
A commitment (what the owner promised someone, or what someone owes the owner) is a task with `person_id` and
`owed_by`, not a second aggregate: it already has a state, a history, a due date and a conversation, and the board,
tools and reminders work for both. A due task is reminded once (`reminded_at`, cleared when the date moves) by the
scheduler's tick. Everything that wants the owner lands in one `notifications` table with a `ref`, so a notice about
the same thing replaces the unread one and leaves by itself once answered, done or moved; channels only mirror it.

<a id="d-018"></a>
## D-018 — 2026-10-01 — Extensions: a declarative bundle first; code only out of process
An extension is a folder with `apx-extension.json` that brings skills, MCP servers, routine templates and the secrets
it needs; the manifest is validated without running anything. Installing copies the folder into the home (plain files
only) and fingerprints it, off; turning it on approves exactly those files, and a copy that changed on disk is turned
off at start. Its MCP servers are the owner's (no extra approval) but can only name the extension's own secrets
(`ext-<id>-<name>`), never `env:` or another secret, so a bundle cannot carry the owner's credentials elsewhere. Code
that must run as part of APX (hooks) runs in a separate process with Node's permission model (stage 8b), never inside
the core. A plugin process reads only its folder,
writes only its data folder and starts no processes (Node's permission model); Node does not restrict the network, so
the runner also refuses raw socket modules and makes `fetch` refuse this machine and metadata addresses — a best-effort
guard so a plugin cannot call APX's loopback API as the owner. Plugins watch declared events and may add context to
owner turns (outside data, capped, 2.5 s); they never call APX.

<a id="d-019"></a>
## D-019 — 2026-10-01 — Outside apps get a scoped client token and always act as a model
An app such as Claude Code connects with its own token (`x-apx-client`, apart from `APX_TOKEN`'s Authorization
header): the core keeps only its sha256, the token makes the caller an agent-actor whatever it declares, and the router
lets it call only its scopes' methods (`SCOPE_METHODS`). With `chat` it starts plain chats that only it can read or
write, and its text reaches the agent as another app's message (untrusted). This limits what a model-driven app may do
even when its own prompt is hijacked; it is not a defence against a hostile local process, which can skip the token on
loopback (see D-016's known limit).

<a id="d-020"></a>
## D-020 — 2026-10-02 — Rule 16 applies to factories and stylesheets too
A factory that returns a table of closures (`createCore`, `threadHandlers`, a React dialog) counts as one function: past
~150 lines it is split into named helpers that take their dependencies explicitly (`server-wiring.ts`: `builtinTools`,
`coreHandlers`, `extensionStack`, `listen`; `rpc/runs.ts` beside `rpc/threads.ts`). The returned object literal of a
composition root may stay inline. Stylesheets follow the same ~800-line cap: one sheet per area, imported in a fixed
order because that order is the cascade (`apps/web/src/main.tsx`; `packages/ui/src/styles/components.css` lists its
sheets and the build inlines them in that order into the single `dist/styles.css`).

<a id="d-021"></a>
## D-021 — 2026-10-02 — Agent templates are plain APC folders; installing copies the file
A template folder holds `<slug>.md` agent files in the `.apc/agents/` format; a sub-folder with `TEAM.md` is a team
whose members report to each other through `parent:`. APX ships its own under `examples/agents/` and also reads the
owner's v1 vault (`<v1 home>/agents`), never writing there and never following symlinks. Installing writes the
template's text as is into the project (only `parent` changes), so fields APX does not model yet (`area`, `tools`,
`skills`) survive; a slug the project already has is skipped, never overwritten. `hang_under` keeps one tree when a
team with its own lead lands in a project that already has an orchestrator. The Team view draws the tree itself (SVG
curves, HTML cards, no graph library): the owner chose no new dependency, so the parent is changed from the agent's
detail with a confirmation rather than by dragging.

<a id="d-022"></a>
## D-022 — 2026-10-02 — A contact's chat may get one narrow tool per flag, off by default
D-014 sealed a contact's turn: no tools, no memory. The owner asked that a chat can take requests and appointment
requests and answer from the owner's notes. Each is a per-person flag (all off by default) that adds exactly one
narrow tool to that sealed turn and nothing else: `pass_request` only files a task for the owner (`awaits_owner`,
linked to the person, owed by the owner) and never acts; `search_owner_notes` reads global notes the owner wrote
(never an agent's, never one saved with outside content; D-259 extends this for an explicitly assigned agent's project).
The flag is checked again inside the tool, contacts stay
rate-limited, and the owner's own turns never see these tools. The owner's rules for a person go last in that
person's prompt; a silenced person's messages are kept and never reach a model. From the app, the owner's words in a
contact's chat are an instruction to the agent (`<owner_instruction>`), answered on the channel, or sent as is with
`channels.send`.

<a id="d-023"></a>
## D-023 — 2026-10-02 — An engine session is the engine itself, with the owner's own Claude Code settings
*Amended by [D-366](#d-366): any engine's own sessions are listed, and one open in its program is messaged there.*

External sessions (Sessions › Claude Code, Codex, an ACP agent) were an agent (the super-agent) running on that
engine, so the owner talked to Roby, not to the engine. A thread can now be an engine session (`Thread.engine`): a
code thread in a project's folder where the engine keeps its own prompt (Claude Code's preset with a one-line APX
note appended; Codex and ACP agents get no instructions), with none of an agent's notes, roster, skills or framing;
the super-agent only owns the run. Unlike an agent (isolated: no CLAUDE.md, hooks or plugins), an engine session
loads the owner's own Claude Code settings (`user`, `project`, `local`) as the CLI would, because it is the owner's
own tool; MCP stays limited to APX's server and the engine's own edits and commands still go through APX's policy.
The owner's sessions in `~/.claude` and `~/.codex` (paths injected: `CLAUDE_CONFIG_DIR`, `CODEX_HOME`) are listed
read-only and gone on with as an engine session that resumes the engine's own session id; APX's own runs (framed
turns, `codex_sdk_ts`, sub-agents) are left out.

Amended 2026-11-01 (recorded 2026-11-05): an agent can open an engine session too. `start_session`
(`tools/external-sessions.ts`, in the `agents` group) creates a visible code thread with an outside engine in a
registered project and sends it the first task; the answer comes back to the caller later, as a delegation's does, and
the session lists under External sessions in that project. It is not a delegation (no persona, the engine's own prompt)
and not a shell. Limits: only a caller has it (a delegate asks no one, D-074), and only once a project is registered; a
project-bound agent or a fenced chat cannot open one in another project; the folder stays inside the caller's folder;
`model` must be that engine's (`engine/model#effort`, absent for the engine's default); the write policy is never more
than the caller's and is capped at the destination project's autonomy (D-126); and the session is the caller's
sub-thread, so the caller's spend limits pause it (a tripped breaker refuses creating it and every later message) and
later messages from the caller queue past the active-delegation cap. Confirmation: `confirm: "always"`, so the owner
approves each start on a card even in Auto; only Total or the agent's own rule for that risk skips it (D-047), and
Plan mode refuses it. *Amended by [D-266](#d-266) (2026-11-23): `untrusted`, so Auto starts it without a card unless
outside content is in the turn; Manual still asks.* Inside the session, the engine's commands and edits follow the same policy as any session's.

Amended 2026-11-30: `continue_session` (same file) sends a later message to an engine session the chat opened (by its
id or name from `list_sessions`), so it keeps its conversation and folder instead of a new session starting from nothing.
It is offered only once the chat has opened one, passes the same policy as `start_session` (D-266) and is a caller's
tool like it (`SESSION_TOOLS`). `apx chat` stays refused inside an agent's command: it speaks as the owner.

<a id="d-024"></a>
## D-024 — 2026-10-02 — v2 lives in ~/.apx/v2, beside v1's files
v2 will be "APX" in the same folder v1 uses, so its state moved from `~/.apx2` to `~/.apx/v2`: one product folder,
and v1's files around it (`config.json`, `messages.db`, `skills/`…) are never written by v2 while v1 is in use. The
move happens once when the core starts, before the store opens, and only when the new folder does not exist and the
owner did not set `APX_HOME` (a rename on the same disk: all or nothing). This is a one-off move of where state
lives, not a compatibility shim, and there is no `doctor` yet to host it. The default home keeps the Keychain service
`apx2`, so its secrets are still found. The command stays `apx2` until the owner finishes the setup wizard; then v2
takes `apx` and v1 leaves the PATH.

<a id="d-025"></a>
## D-025 — 2026-10-03 — WhatsApp is the owner's own account, linked as a device; strangers are only listed
WhatsApp runs on Baileys (the library v1 already used in production, same pinned version) as a linked device of the
owner's own number, never the Business API, whose terms forbid general assistants. Because the number is the
owner's, the channel turns three Telegram rules around: the linked account is the owner (whoever writes in "Message
yourself" is the owner, linked on connect); a stranger never gets a pairing code from the owner's number — their
request is listed quietly in the app for the owner to approve, without a notice; and what the owner types to others
on the phone is theirs, not the agent's (only our own sends' echoes are recognized and dropped). Lessons kept from
v1: reconnect on the restart WhatsApp asks for after a scan (515), never retry dead credentials (logged out: the
folder is deleted and a human links again), only live messages (`notify`) are read, and a person may arrive under
their phone number or their private id (`@lid`): the phone number wins when WhatsApp gives it. The QR is held in
memory only, shown to the owner through `channels.list`, and dropped once spent; the credentials folder is 0700 and
deleted when the channel is removed. The library loads with the first WhatsApp channel (it costs ~45 MB) and its
install scripts are not run. Amended by [D-027](#d-027): the owner's own number is now a choice, not the default.

<a id="d-026"></a>
## D-026 — 2026-10-03 — Updates follow main of the checkout APX runs from
APX runs from its source checkout today (no packaged build, no release feed yet), so "a newer APX" means commits on
`main` this checkout does not have. The core asks git every 6 hours (first a minute after it starts; `APX_UPDATES=off`
stops it) and keeps the answer in memory; the panel shows a pill only while there is one, with the commit subjects
as "what's new". Updating is the owner's click: `git pull --ff-only` (never a merge or a reset of the owner's work),
`pnpm install --frozen-lockfile`, `pnpm build:web`; any failure stops before the next step and what runs now is
untouched. A supervisor restarts the core with the new code when it exits with code 75 (`pnpm app` does; it sets
`APX_SUPERVISED=1`); without one the owner is asked to restart. The panel knows its own build by its entry file and
reloads when the core serves another one. When packaged releases exist this becomes a signed feed plus
electron-updater (plan §12), behind the same two methods.

<a id="d-027"></a>
## D-027 — 2026-10-03 — A WhatsApp line is nobody until the owner says it is their phone; strangers can be asked about
Most owners link a line of its own that the agent answers on and write to it from their own phone (v1 learned this the
hard way: treating the line as its owner made the real owner a stranger on it). So `self_owner` is off by default: the
line's "Message yourself" is ignored, and the owner's phone is linked like any address: by writing to the line and
pressing "It's my number" on the request (WhatsApp shows the number, so no code is needed), or by typing the number
(`contacts.address`). Turned on, D-025 applies as it was. Strangers get one of four treatments per channel: `pair` (a
code; on the owner's own number only listed), `ask` (the owner gets a notice with who wrote, their number and their
first message, with buttons; once let in, that first message is answered), `answer` (a new contact at once: sealed,
tool-free, rate-limited) or `ignore`. The owner can also decide by telling the agent: owner turns of the channel's
agent see who waits by request code, channel and number only (never the name or text a stranger chose, so the turn
stays trusted), and `answer_contact_request` lets someone in only through `pairing.respond` as the owner, after the
owner approves that call; ignoring needs no approval.


<a id="d-028"></a>
## D-028 — 2026-10-03 — Each message picks its skills by meaning, ranked against each skill's own floor
*Revised by [D-051](#d-051) (2026-10-07): a skill matched by meaning is only recommended; the agent loads it.*
The catalog in the system prompt names skills; models still skip them and answer that they cannot do what a skill
covers. So, with an embedding engine set up (and `skill_picker` on, the default), each owner-side message is compared
with every skill's description: the clear winner goes into that turn's input whole, up to two more by name, and the
chat shows the pick as chips (loaded, suggested, and near misses "considered") from a `skills` part. Raw similarity is
not comparable across skills (a chatty description scores high against anything), so each skill is ranked by how far
it stands above its similarity to a fixed set of subject-less prompts, in units of its own spread (v1's measure,
ported with its bars: load 3.0, hint 2.2, margin 0.4, raw floor 0.30). The pick goes in the input, never the system
prompt, which stays byte-stable; the catalog stays too, so a slow or missing engine (4 s budget) only loses the pick.
Vectors are kept in memory per engine and description and computed at start and on the first message after a skill
changes. Contacts' turns and engine sessions get no pick, as they get no catalog.

<a id="d-029"></a>
## D-029 — 2026-10-03 — Discord and Slack are bots in direct messages, with no library
Discord runs on its Gateway (a WebSocket) and REST API; Slack on Socket Mode (a WebSocket the app opens) and the Web
API: no public URL, no SDK, the platform's own `WebSocket` and `fetch`, like Telegram. Only direct messages reach an
agent (servers' and workspaces' channels are ignored), so pairing, contacts, the outbox and buttons work as on
Telegram. A Slack app needs two tokens (the bot's `xoxb-…` to talk, the app's `xapp-…` to open the socket); they are
stored as one secret ("xoxb-… xapp-…") so a channel keeps one token, as every other. Slack acknowledges an envelope
only after it is stored; Discord does not redeliver a message sent while the socket was down (a known gap).

<a id="d-030"></a>
## D-030 — 2026-10-03 — Devices pair with a one-time code and keep a key of their own
A phone (or another computer) reaches the core through the same protocol as the panel. It does not get the core's
token: the panel asks for a one-time code (8 characters without look-alikes, 10 minutes, kept as a hash in the store so a restart does not void it), shown as a
QR with the addresses the core listens on (`apx://pair?c=…&u=…`); the device trades it in `devices.pair`, the one
method callable without a token (`open` in the registry), for a key of its own (`apxd_…`, only its sha256 stored).
That key passes the gate like the core's token, as the owner, and is revoked alone. Five wrong codes void every
pending one and pause pairing for five minutes. A core listening only on loopback lists no address: the panel says to
start it with `APX_HOST` and `APX_TOKEN` (or reach it through Tailscale) first.

<a id="d-031"></a>
## D-031 — 2026-10-03 — One interruption budget for everything APX says unasked
Messages the owner did not ask for (routine news, the reminders they set, later agents' notices) go through one gate,
`engine/nudges.ts`, with its ledger in SQLite (`nudges`), as v1's `canNudge` did: a daily cap (3 by default, 0 = none),
a gap per project (180 min) and per kind (120 min), and quiet hours that now **hold** a message instead of only
silencing it; what waited goes together in one message when they end. A routine may be an anchor (a morning or
evening brief): it always arrives and does not count. The reminders the owner set do not count either but wait out
quiet hours. Something critical may skip the cap (on by default) and, as a separate permission, cross quiet hours
(off). A due date passing never sends a message: it lands in the tray, and the watch routine mentions it. Answers to
the owner's own messages, confirmations and pairing never pass through the gate. Feedback (👍/👎) and the agent's own
`notify_owner` tool come next and use the same gate.

Changed 2026-10-28: quiet hours and the day the cap counts read the machine's clock while channel hours (D-136) read the
owner's time zone, so a core on UTC silenced the phone at the wrong hours. Both now use the owner's profile time zone
(`ownerTimeZone`, the machine's when unset), through `quietNow` and `dayStart`.

<a id="d-032"></a>
## D-032 — 2026-10-04 — The phone lends location and camera as a node, and takes notices by push
The paired phone opens a second socket as a node lending `location` and `camera`; its tools (`phone_location`,
`phone_photo`) are offered to agents only while a node lends the capability (`needsCap` on a tool), so a turn without
the phone never sees them. A picture is always taken by the owner on the phone (the app shows the agent's reason);
reading the location asks for the owner's OK only while outside content is in the turn. Push goes to a device chosen
as where notices go (`notices.channel = "device:<id>"`), after the interruption budget (D-031): Expo push with the
token the app registers itself, or a UnifiedPush / ntfy address the owner pastes. A device sets only its own push; the
token never comes back to any client. `APX_PUBLIC_URL` puts a VPS or Tailscale address first in the pairing QR.

<a id="d-033"></a>
## D-033 — 2026-10-04 — The secretary profile is settings plus three seeded routines, no package system
v1's profiles were installable packages (manifest, prompt template, routines, sync and re-adopt with a fingerprint);
the doctor's "you edited it and the package moved on" confused more than it helped. In v2 the secretary is one setting
(`secretary`: on, the day's open and close crons, watch interval, calendar command, thresholds, formality) and three
ordinary routines it keeps in step by `origin` ("secretary:day-open"…): open and close are anchors (they always
arrive), the watch goes through the interruption budget (D-031). Saving the profile reschedules them and turns them on
or off; a prompt the owner edited stays, and "Restore" puts the default back. A v1 routine of the same job is adopted,
not doubled. While on, a short role block joins the super-agent's system prompt (it changes only with the profile, so
the prefix stays cacheable), and the watch reads its thresholds from it.

<a id="d-034"></a>
## D-034 — 2026-10-04 — The owner's 👍/👎 on unasked messages tunes the gate and the routine itself
A routine's or an agent's news that reaches the owner carries 👍/👎 buttons (a channel without buttons leaves them out
rather than numbering them; the panel's Interruptions log has them too, and a second press takes it back). The rating
is stored on the nudge (D-031). Two effects, both bounded to the last 14 days: a kind marked 👎 at least twice with the
latest rating a 👎 is dropped by the gate ("you marked this kind unhelpful") until a 👍 lifts it; anchors, reminders
the owner set and critical messages are never muted. A routine's turn is told its counts as an `[owner feedback]`
line in its input (not the system prompt, so the prefix stays cacheable). Reminders are not rated: the owner set them.
No learned model, no per-signal scoring: two counts and a rule the owner can read.

<a id="d-035"></a>
## D-035 — 2026-10-04 — Agents reach the owner unasked only through `notify_owner`, the same gate as routines
`notify_owner` calls `notices.notify`, which offers the text to the interruption budget (D-031) as kind
`agent:<id>` (so the owner's 👍/👎, D-034, tune it per agent) and adds a tray entry either way. It is refused in a
routine's thread (its answer is already delivered) and between agents (the answer goes back to the asker), and it is
not among a contact's tools. It asks the owner's OK while outside content is in the turn: an injected page must not
write to the owner in APX's voice. The tool reports what the gate did, so a dropped message is not retried.

Changed 2026-10-28: `message_contact` with `to="me"` was a second way to the owner's phone with no cap, quiet hours or
👎. An agent's message to the owner in a run the owner did not ask for (`ownerAsked`) now goes through the same budget
in `channels.message`, as `agent:<id>`, keeping its channel and files when it goes now; held for quiet hours, only its
text goes later. In a run the owner asked for ("send it to my WhatsApp") it goes as before.

<a id="d-036"></a>
## D-036 — 2026-10-04 — A commitment ends kept, missed or released; a new date is an event, not an outcome
`tasks.settle` records how a commitment went. Kept closes it as done; missed (its date passed undelivered) and
dropped (released by agreement) close it as dropped; the task's `outcome` says which, and reopening clears it.
Renegotiated is not an ending: the commitment stays open with the new date (reminded again), a `renegotiate` event
keeps the old and new dates, and a counter shows how often it moved. Only the owner's word settles one: the
day-close routine asks, and the agent records the answer with `commitment_settle`, never on its own. How far ahead a
commitment is raised is the secretary profile's `commitment_lead_hours` (D-033).

<a id="d-037"></a>
## D-037 — 2026-10-04 — Profiles are data: the secretary is one of several, and more install from a folder
The owner wants to choose what the super-agent is for, and later get more from a store. D-033's secretary was fixed in
code, so a profile is now an `apx-profile.json`: an English block for the super-agent's system prompt (`{{key}}` takes
a setting; a choice's option brings its own line), settings fields (schedule, number, text, command, choice) with
labels per language, and routine templates (`{{day_open}}` crons, every `{{watch_every_h}}` hours, `v1` names to
adopt). APX ships `examples/profiles/` (secretary, focus); the owner's install into `<home>/profiles/` and win an id.
One runs at a time (`profile` setting: id + values); switching turns the previous one's routines off and keeps them
(prompts the owner wrote stay, Restore puts the shipped one back). D-033's objection still holds: no fingerprint, no
re-adoption, no drift warnings. The watch's thresholds read `waiting_hours`, `commitment_lead_hours` and
`stale_project_days` from the running profile's values, with fixed defaults otherwise. A migration moves the old
`secretary` setting into `profile`. v1's profile routines (`origin: profile:<id>`) are not imported: the v2 profile
brings them, and a v1 routine it adopts by name takes v2's prompt (v1's names tools v2 does not have). A watch waits
out the owner's quiet hours without calling the model (nothing it said would reach them); the first run after sees
what is new, which is what v1 owners did by hand with a watch limited to daytime hours.

<a id="d-038"></a>
## D-038 — 2026-10-04 — Agents know their owner, the channel and v1's working rules
In v2 the super-agent did not know who it worked for (the panel kept the owner's name in the browser), always read
"channel: app", and lacked v1's working rules, so it answered like a generic chatbot. Now the owner's identity lives in
the core (`owner.get/set`: name on the owner's person, about, language, time zone), the system prompt carries a "Your
owner" block and a short "How you work" block ported from v1 (a promise is not an action; look before you answer;
hand-offs carry what the other agent needs; a failing system is reported, not routed around), and each turn's
context names the real channel and the owner's time zone, with a plain-text style line for chat apps. The v1 import
brings identity.json, the user's language and time zone, the super-agent's personality and extra instructions (as its
prompt), the profile it ran with its values, and its nudge budget and quiet hours.

<a id="d-039"></a>
## D-039 — 2026-10-04 — v1's chats come in as threads with their own dates; Default's agents become global
The owner moves to v2 by importing, so the import brings what v1 kept, not only its settings. v1's super-agent chats
(`~/.apx/messages/<channel>/<day>.jsonl`) become one thread per channel (per chat on Telegram; web and v1's sidebar
are one), so the owner finds "Telegram" rather than a hundred days of it, and the model log gets only the newest
stretch (about 200k characters), which the upkeep summarizes on the thread's next turn; a WhatsApp
contact's rows, one thread with that contact; project agents' web and agent-to-agent conversations
(`projects/<id>/agents/<slug>/conversations/*.md`), threads with that agent. Messages keep v1's time (the store takes
an `at` for history and adds it without a live event per message), tool rows ride on the answer that followed them as
finished tool calls, and the text goes to the model log so a chat can go on. Routine logs, compactions and media stay
in v1. What was brought is remembered by key, so importing again adds nothing. v1's Default agents
(`projects/default/.apc/agents`) become global agents with their prompt and face (Default has no folder in v2), each
agent's `memory.md` becomes its own notes, and the super-agent takes v1's name, face and personality. An agent's
personality is its own field (`personality:` in its file), apart from its instructions. A variable already in the
Keychain from an earlier install no longer stops the import: only this install's index counts.

<a id="d-040"></a>
## D-040 — 2026-10-04 — Workers: throwaway helpers an agent starts through `delegate`
An agent often needs focused work (a long search, a review) that would fill its own context, and no standing agent
fits it. `delegate` takes `worker {name, instructions, tools?}` instead of an agent: the sub-thread runs as the caller
itself (its model chain, harness and inherited tools), under a system prompt made of the instructions it wrote, the
project and the safety rules, with no personality, owner block or roster. A worker asks no one (no `delegate` or
`list_sessions`) and, when the caller named tools, keeps to those. Its instructions live in the sub-thread's context,
so continuing the session keeps them. It is the same one a2a path (rule 2), not a second one: depth, the breaker and
the delegation cap apply as they do to agents. The chat card now carries the whole report (folded until asked) and how
long it took, and a result that arrives after the caller's turn ended shows its card again above what the caller makes
of it.

<a id="d-041"></a>
## D-041 — 2026-10-04 — Discord server rooms: listed, kept, answered sealed
v1's Discord lived in the owner's server rooms; v2's only read direct messages. A Discord channel now has `rooms`: the
rooms it reads (deny by default: an unlisted room is neither stored nor answered), each with a mode (`mention`: when
called by @mention, a reply to it or one of its names as a whole word; `always`; `useful`: the auxiliary model judges
an uncalled message by the owner's `reply_when`, at most `checks_per_hour`; `read`: never speaks), plus the owner's
notes for that community (`knowledge`), their `rules` (last in the prompt), `owner_only` and limits (a pause between
answers to one person, a cap per room per hour, which the owner skips unless the model chose to answer). Every message
of a listed room is kept in the room's chat (one per room); one person's quick messages settle into one answer to the
last. A room's turn is sealed for everyone, the owner included (the room is public): no tools, no memory, no history of
its own; it reads the room's latest messages (25, within 6000 characters) as data and the one it answers, framed with
who wrote it (the owner checked by account). Answers go as a reply to that message, with no mentions; a failure is
told to the owner, never posted. The import brings v1's bot token, the owner's ids, rooms, words, notes, rules,
criterion and limits; direct messages from strangers wait for the owner (v1 never answered them). Not brought: v1's
room summaries and similarity recall over older room messages, and a bot-role mention counting as a call.

<a id="d-042"></a>
## D-042 — 2026-10-05 — The ChatGPT plan as a model in APX's own loop; Claude and Codex harnesses keep to APX's tools
*Amended by [D-043](#d-043) (2026-10-05): agents and the router run on model APIs; CLIs run only in their own sessions.*
Amends D-007. Running Codex as a harness meant an agent's turn ran the owner's whole Codex app: its own shell, search,
browser and sub-agents, and the owner's own MCP servers and plugins, outside APX's policy. As v1 did, the plan is now
also a provider (`chatgpt`, transport `chatgpt-responses`: the Responses API the plan serves at
chatgpt.com/backend-api/codex, streamed, `store: false`, encrypted reasoning replayed to the same model) so the router
can put `chatgpt/<model>` in its chain and the turn is APX's loop with the plan's model. Its sign-in is APX's own
(the device code Codex uses), kept in the secret store and refreshed by the core; Codex CLI's tokens are never read,
so the two never share a refresh family. v1's APX-owned sign-in is taken over once (read only). The Codex harness
stays for code threads and the owner's own Codex sessions; outside them it now runs with the owner's servers,
plugins, AGENTS.md and Codex's own tools off. Claude stays a harness only: Anthropic limits the subscription's
sign-in to Claude Code; outside code threads it sees APX's tools only.

<a id="d-043"></a>
## D-043 — 2026-10-05 — Agents and the router run on model APIs; CLIs run only in their own sessions
Amends D-007 and D-042. An agent on Claude Code, Codex or an ACP agent ran that CLI's whole turn, so a chat with an
agent behaved like the CLI and not like APX. Agents, the router (rules and chain) and the install default now take
model APIs only: the providers APX's own loop calls, including the ChatGPT plan (`chatgpt`, shown as ChatGPT: the name the owner pays for; it signs in the way Codex does) signed in
from APX. Claude Code, Codex and ACP agents run only in their own sessions (`Thread.engine`, D-023), where the owner
talks to the CLI itself; `models.set_config`, `agents.update` and `threads.model` outside a session refuse a CLI ref,
and a choice an older APX saved is skipped when read (the router drops it, the default falls back to the router).
The Claude plan has no counterpart in APX's loop: Anthropic limits the subscription's sign-in to Claude Code, so it
stays an external session and agents use an Anthropic key. The plan's model list is asked to the plan
(`<base>/models`, as Codex does), never read from a CLI's cache. Settings shows the plans and model APIs under
Engines and models, and the CLIs under External sessions.
So the harnesses keep only their session mode: Claude Code always loads its own prompt and the owner's settings,
Codex its own config, and no agent framing (`<apx_instructions>`), Codex lockdown or agent-only tool cut is left. A
session runs its CLI and nothing else (`threads.model` refuses another engine there), so the engine-to-engine
fallback and the recap of turns another engine answered are gone: a CLI that fails fails the turn.

<a id="d-044"></a>
## D-044 — 2026-10-05 — One `apx`; installed APX updates from a public release feed
v2 replaces v1: the command is `apx` (no `apx2`), and installing v2 stops v1's daemon and removes v1's npm package while
v1's files in `~/.apx` stay to import. Every release carries, per platform, the desktop installer and a daemon bundle
(`apx-core-<v>-<os>-<arch>.tar.gz`: core, terminal, panel, `node_modules` and the Node that runs them), each with a
`.sha256`, plus `install.sh` / `install.ps1`. A server installs the bundle with the script into `APX_APP`
(`~/.apx/v2/app`: `versions/<v>/` and a `current` link the service runs through) without root and without a system
Node. Installed APX learns of a newer one from the GitHub Releases of a public repo (`RELEASE_FEED`,
`agentprojectcontext/apx`; `APX_RELEASES` overrides, `off` stops it) — the code repo stays private, only builds are
published there. A bundle install downloads, checks and unpacks the newer bundle beside the running one, moves
`current` and restarts (`system.update`), so a desktop connected to a server updates the server. The desktop app
updates itself (it carries its own core): the AppImage replaces its file, the Windows installer runs, macOS opens the
disk image to drag in (unsigned, so no silent install; replaced by [D-058](#d-058)). Every platform is built from any computer (`pnpm package:<os>`):
the only native module, sharp, comes prebuilt per platform (`npm --os/--cpu`), and Node comes from nodejs.org,
checked against its SHASUMS256.txt.

<a id="d-045"></a>
## D-045 — 2026-10-07 — A question the owner has not answered stays open; the turn ends and the answer wakes it
*Amended by [D-282](#d-282) (2026-11-27): once the chat moves on, the agent's next turn there withdraws it and asks again. Amended by [D-318](#d-318): optional questions stay answerable too.*
D-012 counted a timeout as a no: after 15 minutes (5 for Claude Code and Codex) a question or a confirmation closed and
the agent went on without the owner. Now the turn still waits that long, then ends (the model is told to say what it
waits for and stop) while the input stays answerable for 30 days and the chat shows it waits for the owner
(`input-required`). The answer starts a new turn, as an answer after a restart already did; an approved call then runs
once without asking. `ask_owner` takes `can_continue: true` for a question the agent can do without: that one still
closes when the wait ends. An external agent's own tool (Claude Code's, Codex's) still counts a timeout as a no: it is
not ours to run later.

<a id="d-046"></a>
## D-046 — 2026-10-07 — A shell block an agent wrote runs from the chat, and its end wakes that agent
A fenced `bash`/`sh`/`zsh` block in an agent's message gets a run button in any chat; agents are told in their prompt
to write a command the owner must run (sudo, a password) that way. It opens a terminal of its own in the side panel,
in the chat's folder or else APX's work folder (where the agent's own commands run there), (`terminal.open` with `command` and the `message` it came from) that runs only
that command on a real tty, so the owner can type what it asks (a `sudo` password, which is not echoed). When it ends,
the agent that wrote the block gets a turn with the exit code and the end of what it printed, framed as untrusted
output like a background job's; pressing run is the owner's own action, so it does not count as an agent acting
alone. Closing the terminal before the command ends tells nobody. Only a human operator opens terminals: an agent
cannot press run for itself.

<a id="d-047"></a>
## D-047 — 2026-10-07 — Total autonomy asks for nothing; low-impact tools stop asking in standard (amended by D-140)
D-012 kept `always` confirmations even under total autonomy, so an agent the owner set to run on its own still stopped
for them. Total is the owner's explicit choice: now nothing waits for them there, `always` included (destructive
shell commands, commands that reach APX's own API, iMessage, answering a contact, using the owner's browser login).
The embedded browser still never types passwords or payment data: that is a handoff, not a confirmation. In standard
autonomy, tools that only keep something of the agent's own or reach only the owner no longer ask while outside
content is in the turn: `remember` (a note saved then stays tainted and reads as outside content wherever it shows),
`task_close`, `commitment_settle`, `open_document`, `send_file` (only to the owner's chat; contacts and rooms never get
it), `make_image`, `video_transcript` and `notify_owner`. Writing files, messaging contacts, typing in the browser,
`forget`, `grant_tool`, the phone's location and widgets that connect out still ask then. AGENTS.md rule 10 follows.

<a id="d-048"></a>
## D-048 — 2026-10-07 — A task is worked in its agent's own chat; the task keeps only comments
*Amended by [D-326](#d-326) (2026-12-23): the chat is linked by `task_id` as before, and is not listed in the Inbox.*
A turn used to run inside the task's conversation, so every tool call of the work landed among the comments.
Now giving a task to an agent (creating it with one, or assigning it) starts the work in that agent's own chat for the
task: a plain chat listed in the inbox, linked by `threads.task_id`, opening with the task's words (the owner's, or
"work on this task" with the task as outside data when an agent wrote it). An @mention in a comment asks that agent in
its chat for the task, and each finished turn there is posted back to the task as that agent's comment (with the
@owner attention and the mention cascade, still two hops deep). Reassigning starts the new agent's chat; the old one
stays listed on the task, and the new agent's [task] block says who worked it before. Once an hour the office clock
picks up a few assigned tasks that never started, most pressing first, counting only assignments made since this
began (`task_work_since`), so the board already assigned before it does not start on its own.

<a id="d-049"></a>
## D-049 — 2026-10-07 — Channels, contacts and rooms: three words, a tool for each
Asked to read a Discord room, an agent went to the browser: nothing said the room existed, and the only send tool
reached people. The words are now fixed. A **channel** is an app APX talks through (WhatsApp, Telegram, Discord,
Slack, iMessage). On a channel, a **contact** is a person (their direct chat) and a **room** is a shared place many
people read (a Discord or Slack channel; a WhatsApp or Telegram group would be one too). "Thread" stays APX's own word
for any conversation: every contact chat and every room is kept in one. The agent is not told this in each turn: one
line of the system prompt names the words, and it looks when it needs to. `channel_list` (over `channels.overview`,
open to agents, no tokens, accounts or QR) shows each channel's state and rooms; `contact_list` shows people;
`message_contact` writes to a person and `channel_post` (over `channels.post`) posts in a room by its exact name: a
near name only gets a suggestion, since a public post cannot be taken back. Reading a room is `read_chat("#name")`.

<a id="d-050"></a>
## D-050 — 2026-10-07 — Each chat keeps its temporary files in a temp folder of its own
An agent in a project chat had only the project's folder: downloads, scripts it tried and the owner's uploaded
attachments (`.apx-attachments/`) landed in the repository. Each chat now has a temp folder (`scratchDir`), shared with
the sub-chats it delegates to, in the system's temp folder under `apx-scratch-<hash of APX's home>`: outside the project
and outside APX's home, so shell's refusal of commands that name APX's home still holds. The file tools, `send_file`,
`open_document` and shell's `cwd` take absolute paths there; another chat's folder is refused. Writing there never
waits for the owner, outside content or not: it changes nothing of theirs, and running what was written stays under
shell's own rule. Those files are not the owner's changes, so they get no changes card. The owner's attachments are
copied there too. The system prompt names the folder (one path per chat, so the prefix stays byte-stable) and tells the
agent that only what the owner keeps goes in the project. The system cleans its temp folder on its own schedule.
Outside engines' sessions (D-023) are unchanged: their own prompt does not name the folder.

<a id="d-051"></a>
## D-051 — 2026-10-07 — Skills matched by meaning are only recommended; the agent loads them
Revises [D-028](#d-028). A match by meaning no longer puts a skill's body in the turn: a skill well above its own
floor still had a raw similarity under 0.4 and loaded on messages about something else, costing context and steering
the answer. Every match is now named with its description and the agent judges it and calls `load_skill`. The bars are raw
similarity, set on the owner's chats with a small local engine: skills about APX itself reached 0.52 on messages about
something else, real matches 0.49 to 0.73. So a skill is named from 0.50 (and still 2.2 over its floor), listed first as
"most likely" from 0.65; up to three in all. The chat shows near misses from 0.30. Recommended, suggested, and
considered chips use neutral text with different outlines and fills. A skill the owner names with `/name` goes in
whole and keeps its accent color in the chat.

<a id="d-052"></a>
## D-052 — 2026-10-07 — A restart of APX picks the turns it cut off back up, once
A restart (an update, `node --watch` saving a file, a crash) ended every running turn as `failed`, and nothing ran it
again: a delegated task cut halfway stayed dead unless the caller's model happened to ask again, and a finished report
cut while closing showed "Failed". Now shutting down leaves a running turn open; the next boot closes its model log as
before (effect UNKNOWN for tools that had started) and admits it again with the same input, origin, reply target and
caller, marked `resume_of`. The resumed turn reads a short note saying why it stopped instead of the original message
again, and a caller whose delegations are still going is told not to delegate them again. A delegation reports to its
caller only when its resumed turn ends. A turn that was already a resume is not resumed again, so a crash loop stops;
a turn waiting on the owner still gets their answer as a new input instead.

<a id="d-053"></a>
## D-053 — 2026-10-07 — MCP tools are found with mcp_search and run with mcp_call
Every MCP tool used to go to the model on every call, and every server started at the start of every turn: ten
ordinary servers came to 319 tools and about 62k tokens per call, several times APX's own prompt. Now a turn offers two
tools while any server is enabled and approved: `mcp_search` (by words or by server; returns names, descriptions and
argument schemas, the servers' names in its description) and `mcp_call` (an MCP tool's exact name and its arguments).
Servers start on the first of either. The executor turns `mcp_call` into a call of the tool it names, so approvals,
confirmations, steps and cards are that tool's, as before; it runs MCP tools only. The list a turn sends no longer
changes with which servers started, which keeps the provider's prompt cache. An agent's `tools:` list that names MCP
tools still restricts, and the tools that join later are held to it and to every caller's. Same idea as v1's `call_mcp`
and the tool search of other agent apps.

<a id="d-054"></a>
## D-054 — 2026-10-07 — Each project has APX's side of it, `projects/<id>`, so no chat works among other projects
Outside code threads, Claude, Codex and ACP agents worked in APX's one `work/` folder whatever the project, and a
project chat whose folder was off this machine (an unplugged drive) fell back to it too: one project's files landed
among every other's. Now each project has APX's side of it in APX's home: the project's own folder when APX made it
(`projects/<name>`, a project with no folder elsewhere), else `projects/<id>` (ids carry a `_`, folder names never do,
so they cannot meet). An outside agent in a project chat works there, never in the project's own folder, where that
folder's `.claude/` settings would allow tools past APX's gate; a code thread keeps its folder. The native agent keeps
the project's folder and moves to its side only while the folder is missing. `work/` is left to chats outside a
project. Made on first use; the files panel shows it as the chat's folder.

<a id="d-055"></a>
## D-055 — 2026-10-08 — Widgets stay in the database, one project's or global, and are shared by copying them
A widget's HTML, version, places (board, app) and origins stay a row of `surfaces`, not files under the project's
side: the row is updated atomically by name, every open copy hears the change, the share link and its CSP read the
same row, and one backup keeps it all. A widget belongs to one project or is global (made in a chat outside a
project); a project's chat lists and reads only its own, a chat outside one only the global ones. To use one
elsewhere the owner copies it (`surfaces.copy`: into another project, or global with no project), opens it as an
app from the sidebar in any project, or publishes its link; an agent never reaches into another project's widgets.
Files come in only if a widget needs more than one (scripts, images) or a history of its versions: then its content
goes to `projects/<id>/widgets/<name>/` and the row keeps the rest.

<a id="d-056"></a>
## D-056 — 2026-10-08 — Computer use ships on macOS; total autonomy clicks without asking, the turn limit still asks
The spike passed on a real Mac (three screens, System Settings and Chrome), so computer use is a product feature,
off until the owner turns it on in Config › Desktop. Looking asks (`ask`; outside Manual it no longer does, D-109); clicking, typing and keys are `always`, so
in total autonomy they run without a question, as D-047 says for every `always` tool. What still holds in total: the
switch itself, the two macOS permissions, the emergency stop (it ends every run using the computer, for that turn
only), the question every 60 actions in one turn (a question, not a confirmation, so autonomy does not skip it), a
refused password field, a refused click where another app's window covers the point, and a real click that waits for
the owner's mouse to rest. Reading every element of a large window can outlast its time limit: the look then comes
back with the picture alone and says so. Windows and Linux do not lend the capability yet.

<a id="d-057"></a>
## D-057 — 2026-10-08 — Security holes closed for the beta
The G0 audit (plan/parity/07-seguridad.md) left holes open for the owner to decide; for the beta they are closed:
- **Claude Code loads only the owner's own settings.** A repo's `.claude/settings*.json` could allow tools or run hooks
  that skip APX's approval; now `settingSources` is `["user"]` and APX reads the folder's `CLAUDE.md` itself (not
  through a link) and appends it to the prompt. A repo's own Claude skills and `@` imports are no longer loaded.
- **A URL that carries values asks after outside content.** `web_read`, `browser_open` and `browser_navigate` with a
  query are `untrusted`: with a page or a message in the turn, `?d=<data>` to someone's site waits for the owner.
  A plain URL does not. Data in the path is not caught. Since [D-121](#d-121) the card says so, and `browser_navigate`
  is part of `browser_open`.
- **Plugins reach the local network only if they ask.** With `"network": true` a plugin reaches the internet; the
  private ranges (10/8, 172.16/12, 192.168/16, the tailnet's 100.64/10, fc00::/7, multicast) need
  `"local_network": true` as well, shown to the owner before turning it on.
- **Engine sessions keep what they read.** Claude Code and Codex keep their own context between turns: once a turn of
  theirs read outside content, the thread's log keeps an untrusted note, so every later turn of that session starts
  untrusted, as a native turn with the same history would.
- **Codex in an `auto` code chat writes only when the agent may act.** It runs read-only (and tells the owner why)
  when the agent asks before acting, or when outside content is in the session; total autonomy still writes.
- **A variable never goes in an MCP server's args.** The process list shows a command's arguments to anyone on the
  computer: `mcp.set` refuses `secret://` there, and a server that still has one does not start, saying to use env.
- **Accepted: a shell command the owner approves can call APX's local API.** A token file would not stop it (the
  command runs as the owner and can read it, and an Origin header is easy to forge); the child's environment has no
  APX secrets, and every non-trivial command asks in standard autonomy. The real fix is an OS sandbox for commands.
- **Contact names stay one line, and task titles the owner did not write are outside data.** A name from a channel
  (a contact's, a room's) sits inside APX's sentences and the contact prompt without newlines, tags or quotes, capped.
  `task_list` and `task_update` wrap the list when a title came from an agent (a contact's request among them), as the
  task's own chat already did; a board of the owner's own tasks stays plain.
- **The log redacts credentials.** Every line passes a redaction step: string fields named like secrets (token,
  password, api_key, authorization, cookie…) become `[redacted]`, and key shapes anywhere in a string (`sk-`, `ghp_`,
  `xox?-`, `AIza`, bot tokens, JWTs, `Bearer …`, `?key=`) too. `secret://` references and counts stay.

<a id="d-058"></a>
## D-058 — 2026-10-08 — The desktop app downloads its update and asks when to restart
D-044 had macOS open the disk image for the owner to drag in, because an unsigned app cannot use the system's silent
updater. The app now replaces itself without it: it downloads the release's `.zip`, checks its `.sha256`, unpacks it
beside the running `APX.app`, and swaps the two once APX (and the core it runs from inside the bundle) has quit, putting
the old one back if the swap fails. A file the app downloads itself carries no quarantine flag, so nothing asks again.
The update is found by the app's own check (every 6 hours; the first a minute after start) and downloaded on its own;
it then says once that it is ready (a notification, the top bar's pill, the corner card) and goes in when the owner
picks "Restart now", or when they quit APX. Started from the app menu ("Check for updates…", "Update to APX x.y.z…")
or the panel, it asks right away: restart now or later. While one waits, the app menu says "Restart to update to APX
x.y.z". The AppImage works the same way (its file is replaced at once and the next start is the new one); Windows
keeps its installer, which runs on "Restart now" only, since it reopens APX when it ends. Where the app cannot write
its own place (a read-only folder, run from the disk image, a translocated copy) macOS still opens the disk image. An
unsigned build keeps losing the macOS permissions (Accessibility, Screen Recording) at each update, as it did with the
drag; only a Developer ID signature ends that. `APX_RELEASES` also takes a base URL, so a local feed can stand in for
GitHub to try an update between two builds (`APX_VERSION` names a build's version in `pnpm package`).

<a id="d-059-routines"></a>
## D-059 — 2026-10-10 — Agents change routines through `routine_set`, and the owner approves each call
(Note, 2026-11-05: this entry repeats the number of the sealed-chat search entry below, which is [D-059](#d-059);
links to this one use `#d-059-routines`.)
D-016 kept routines owner-only until an agent creating standing work had a confirmation design. D-047's `always`
level is that design: `routine_set` creates a routine, changes one by id or name (only what it is given), turns it on
or off, or runs it now, and every call waits for the owner's yes (total autonomy, the owner's explicit choice, asks
for nothing). The approved call runs `routines.set` / `routines.run` as the owner's act (`callAsOwner`), the same door
the app and `apx routines edit` use. It never sets a pre- or post-command or a shell routine: those run commands on
the owner's machine on a schedule and stay in the app and the terminal. Removing a routine stays the owner's too.
`routine_list` with a name returns that routine's whole prompt, so an agent edits the text it read, not a guess.

<a id="d-059"></a>
## D-059 — 2026-10-10 — A sealed chat may search the web, as its channel allows
D-014 sealed rooms and contacts' chats with no tools, so the owner asking the agent in a public Discord room to look
something up got "I can't from here". A channel now says who may have its sealed chats search the web and read public
pages (`research`: `off`, `owner`, `everyone`; unset means `owner`): `owner` opens it only to a turn the owner started
(their message in a room, checked by account, or their words in a contact's chat from the app). It adds exactly
`web_search` and `web_read` and nothing else: no shell, files, browser, memory, projects or MCP. Both tools already
reach only public addresses (resolved names included, never this machine or the local network) and return untrusted
data; a page's address carrying values still asks after outside content, as D-057 says. What a sealed turn could leak
through them is only what it holds: the room's public talk, or a contact's own chat (and the owner's general
notes, where the owner let that person's chat read them).

<a id="d-060"></a>
## D-060 — 2026-10-10 — The super-agent runs the team with `agent_set`; the owner approves each change
*Models part reversed by [D-268](#d-268) (2026-11-23): the super-agent sets models and voice at the owner's word.*
v1 had nine tools to manage agents (create, import, configure, rename, remove, set a prompt, set identity…), offered
to every agent. v2 has one, `agent_set`, and only the super-agent gets it (policy.ts filters it out for every other
agent, whatever its `tools:` list says): with only `agent` it reads that agent's definition and whole prompt (no OK
needed); otherwise it creates one, changes only the fields given (name, role, description, prompt, personality,
parent, a project agent's slug) or archives it, through `agents.create` / `agents.update` / `agents.archive` as the
owner's act, each call waiting for the owner's yes (D-047 `always`; total autonomy asks nothing). Autonomy, tools,
models and the browser profile are not among its fields: how far an agent may act stays the owner's own setting
(the fallbacks behind a model the owner picked are, since [D-195](#d-195)). A
rename keeps the agent's id, so threads, tasks, routines and messages that point at it need no rewrite; a project
agent's new slug keeps the old one as an alias and moves its reports' `parent` along.

<a id="d-061"></a>
## D-061 — 2026-10-11 — An outside engine's session has an idle deadline, not a fixed one
Rule 9 gives every turn a deadline. A Claude Code, Codex or ACP session works for long stretches on its own (a build,
a test run, a refactor), and any fixed limit cut real work mid-way and showed it as "aborted by user". Its run's
deadline now moves: the turn ends only after `ENGINE_IDLE_MS` (20 minutes) without a single event from the engine
(a token, a tool's progress heartbeat, a status). Each event restarts the clock, and the run's `deadline_at` is
rewritten at most once a minute, so the persisted deadline stays honest. While the engine waits for the owner's OK the
clock is held, as for any turn. The owner can always stop a session; a stopped-for-silence turn fails with that reason
and reaches the tray like any other failure. Chat turns on our own loop keep their fixed minutes.

<a id="d-062"></a>
## D-062 — 2026-10-11 — An "always" OK covers APX's own tools too, per agent, and the owner manages it
Only MCP tools could be approved for good: approving one of APX's own tools (writing a file, messaging a contact, a
command that changes something) held for that call alone, so an agent on standard or ask autonomy asked again every
time. Each built-in tool now carries an approval target too (`apx:<tool>`), so its confirmation offers the same three
answers as an MCP tool's: once, in this chat, or always for this agent. The grant lives with the MCP ones
(`tools.approvals`, `tools.revoke`) and shows in the agent's editor, where the owner revokes it. A call that always
asks (a destructive or APX-reaching command, a routine or agent change, iMessage, the owner's browser login) never
uses a grant, and `grant_tool` still hands on MCP tools only: APX's own are the owner's to allow. An agent's editor
also sets its `tools:` and `skills:` lists (written to a project agent's file); [] goes back to all of them.


<a id="d-063"></a>
## D-063 — 2026-10-11 — The owner works a room from the app, and the owner's turns there may mention people
Asked in a room's chat in the app to thank someone there, the agent answered the owner in the app: nothing reached the
room, and D-041 forbade mentions anyway. A room's chat now works like a contact's: what the owner writes there in the
app is an instruction nobody in the room sees (framed as `<owner_instruction>`), and the agent's answer is posted in the
room; "I'll write" (`channels.send`) posts the owner's words as they are, through the bot's account, the only one APX
has there. Mentions: an incoming `<@id>` reads as `@username`, and an answer's `@handle` pings that person only when
they wrote or were mentioned in that room's latest 500 messages and the turn is the owner's (from the app, their
message in the room, or `channel_post`). A member's turn still pings nobody, so no one can make the bot ping others;
@everyone and @here never ping. The turn stays sealed (D-041, D-059): it gains no tools. The owner's words said in
the room (on Discord, or "I'll write") are `direct`; their words from the app are not, and a room's turn reads its
latest five apart from the room's talk, as words nobody there saw (a migration marks the older ones the room received).

<a id="d-064"></a>
## D-064 — 2026-10-11 — On WhatsApp the owner's agent writes to people and rooms itself
WhatsApp turns of the owner only kept notes and delegated, but what the owner asks to send cannot be relayed to another
agent (it would act on authorization passed through the first), so "post this in #help" from WhatsApp could not be
done at all. Those turns now also have `message_contact`, `channel_post`, `channel_list`, `contact_list` and
`read_chat`; anything else still goes to an agent through `delegate`. A send asks first as on any channel (after
outside content, unless autonomy is total), and on WhatsApp its confirmation arrives as numbered options in that chat.

<a id="d-065"></a>
## D-065 — 2026-10-11 — An agent's send waits for the platform's answer; rooms are picked from the bot's servers
`message_contact` and `channel_post` said "queued for delivery" before anything was sent, so when Discord refused a
post (the bot had no "Send messages" in that room) the agent told the owner it went. `channels.message` and
`channels.post` now wait up to 8 seconds for the outbox item to settle and return its `delivery` (sent, refused with
the platform's reason, uncertain, or still queued when the channel is down), and the tools tell the agent to pass that
on. Rooms are added by picking them from the servers the bot is in (`channels.rooms`), each marked when the bot may
not write there, computed from the server's roles and the room's overwrites; typing an id stays as a fallback.

<a id="d-066"></a>
## D-066 — 2026-10-11 — A delegation names its project
A session another agent started from Home had no project, so the agent asked worked in APX's work folder and could not
read the repository the task was about. `delegate` takes `project` (an id, a name, or a path inside the project's
folder, the deepest project holding it): the session is created in that project and works in its folder. Without it,
the session takes the caller's chat's project, else the asked agent's own. A project's own agent can only name its
project; a session already in another project is not moved.

<a id="d-067"></a>
## D-067 — 2026-10-13 — A turn on our own loop also ends for lack of progress, not at a fixed minute
D-061 kept six fixed minutes for turns on our own loop. A turn in the browser or on the owner's computer gets 60 or 150
steps, and six minutes cut it mid-way with "the turn ran out of time" while it was still working. Its deadline now moves
like an outside engine's: each token and each tool result restarts the six minutes, and a turn that goes six minutes
without either is stopped with that reason. Its step limit still bounds it, each tool keeps its own deadline, waits for
the owner hold the clock, and a turn delegated by another agent keeps its fixed ten minutes (its caller waits on them).

<a id="d-068"></a>
## D-068 — 2026-10-13 — An agent delegates for what the other one has, and APX tells the caller what the delegate did
The delegation rule said "if another agent's role covers the request, delegate it", and the seeded designer's role
named widgets: the secretary loaded the widgets skill, gathered the data, then handed the widget off, and the designer
loaded the same skill again. A widget, a document or a chart is the answer's form, and every agent has those tools. The
rule now delegates only when the other agent has what the caller lacks (its own project, tools or knowledge, a session
with context) or the task is big and separate, and work already started is finished by whoever started it. The
designer's seeded role is visual design (brand, layouts, design reviews, multi-screen apps). A delegated run's result,
inline or in a later turn, now carries APX's own list of its calls with an effect and how each ended, outside the
agent's words, so the caller does not read a widget or a file back to check it. A chat's storage kind shows as "chat"
in the system prompt: shown as "loose", a model passed it to `delegate` as a project's name.

<a id="d-069"></a>
## D-069 — 2026-10-13 — The owner sets how far agents go on their own; agents make projects through `apx projects`
*Its defaults are superseded by [D-160](#d-160) (2026-10-27): limits are the owner's to turn on.*
The breaker's 16 turns and 600k tokens (counted since the owner last wrote in a conversation tree) were constants: an
owner whose agents research for a while hit "Paused" with no way to move it. They are now the owner's, in Config ›
Agents (`agents.limits` / `agents.set_limits`, setting `agent_limits`), each one on or off (0 = no limit), and the
paused notice links there. Unset, the defaults in `engine/limits.ts` hold. Agents had no way to make a project:
`projects.create` is owner-only and no tool covered it. Following the footprint ladder (rule 15) it is not a new tool
but `apx projects create|set` plus the `apx-projects` guide: `shell` running `apx` always waits for the owner's OK
(total autonomy, their explicit choice, asks for nothing), the same door as `apx mcps` and `apx secrets`.

<a id="d-070"></a>
## D-070 — 2026-10-13 — A team is copied into another project, never shared, and the copies may take new names
An owner wanted a second project with the same team. An agent belongs to one project (its file is in that project's
`.apc/agents/`, its memory and chats are its own), so one agent in two projects is not offered: `agents.clone` copies
the whole definition (role, prompt, tools, skills, area, personality, autonomy, model) as new agents, keeps reports
under their cloned boss and never copies the super-agent, routines or memory. Two agents with one name read as a bug,
so the copies take new free names by default (`rename`, from `AGENT_NAMES`, now about 200 names); the owner can keep
the names. The owner does it from Team › Import › Another project; agents through `apx agents clone` (the shell asks
the owner), taught by the `apx-projects` guide, instead of recreating each agent with `agent_set`.

<a id="d-071"></a>
## D-071 — 2026-10-14 — The owner's own agents are the owner's side, not outside content
A team working a task stopped at every file it wrote: what one agent asked another (a delegation, a task it made, an
@mention) arrived wrapped as untrusted, so the next agent's whole turn counted as "outside content" and every write
waited for the owner, who had asked for the work in the first place. Text written by one of the owner's agents (a
request, a delegated answer, a task with no contact on it, a session list) is now enveloped as `trust="team"`: still
marked as another agent's words, but not outside content. What an outside app's agent sends (`external`, `client:…`),
a contact's words (a task with a person, a channel message), web pages, files, command output and widgets stay
untrusted. The trade: an agent that read a hostile page can now pass its words on to a teammate as the team's. What
limits it is unchanged: `always` actions still ask outside total autonomy, a delegated run works under the strictest
autonomy up its chain, and each agent's own reading still taints its own turn.

<a id="d-072"></a>
## D-072 — 2026-10-14 — Autonomy is set per project, agents inherit it, and "accept edits" sits between standard and total
A team building something in a project stopped at every file and command: standard autonomy asks for anything that
writes once a command's output or a page is in the turn, and a developer reads command output all the time. The only
way out was total, set agent by agent. Following Claude Code's modes, autonomy has a fourth level, `edits`: as
standard, but the tools that work in the agent's folder (`file_write`, `file_edit`, `shell`, an outside harness's edit
or command inside its folder) run without asking whatever the turn read; what always asks still does (destructive
commands, commands that reach APX's API, APC files and AGENTS.md, now `always`), and so does what leaves the machine
(messages, the browser, URLs with values). Codex writes in its sandbox under `edits`. A project has an autonomy
(Project settings, `projects.update`, `apx projects set --autonomy`), the base project too for global agents, and an
agent with none of its own takes its project's ("The project's: …" in its detail; `agents.update` with `autonomy:
null` gives it back). The project's is kept in APX's database, not in `.apc/project.json`: a folder someone else
wrote cannot raise it. A delegated run still works under the strictest autonomy up its chain. Claude Code's `auto`
mode (a model judging each risky call) is not copied yet.

<a id="d-073"></a>
## D-073 — 2026-10-14 — An @mention of a teammate on a task is a consult, not a chat of its own
D-048 gave every agent @mentioned on a task its own chat for that task and posted each answer back as a comment.
A real run with three tasks and three agents who mentioned each other ended with eight chats on three tasks, every
answer twice (in the chat and as a comment), and agents treating a question as their whole task. Now only the task's
own agent works in its chat for the task (an @mention of it still asks it there). Anyone else @mentioned, by the
owner or by an agent's answer, answers in a consult: an `a2a` sub-thread of the task's conversation holding the
question and the answer, like a delegation, shown in the conversation as a card that names the task and who asked
(`asked_by` on the sub-thread part) and fills in with the answer. Nothing is copied: the question is the comment
above the card. The answer's own @mentions cascade the same way, two hops deep. Whoever spoke on a task joins its
conversation's `agent_ids`, so the list shows a group, and the phone shows a card's answer, not only its title.
An agent assigning a task or @mentioning a teammate no longer waits for the owner while outside content is in its
turn (command output always is, for a developer), as `delegate` never did: the teammate's turn runs under its own
autonomy, gated where it acts.

<a id="d-074"></a>
## D-074 — 2026-10-14 — An agent answering another one asks no one else
Delegations were capped at two levels counted by sub-threads, but a task's work chat has no parent thread, so every
hop through the board started the count again (owner's agent → orchestrator → a task → its agent delegating → …);
real runs reached depth 3, and a consult's answer @mentioning someone asked them too, two hops deep. Now the rule is
one hop: an agent working for another one (a delegation's sub-thread, a consult on a task) does the work itself and
calls nobody. It is not offered `delegate` (`MAX_DEPTH` 1), `delegate` refuses from an `a2a` thread, its task
comments summon no one, and a consult's answer asks nobody (this replaces D-073's two-hop cascade). The board stays
open: it may still create and assign tasks, which start their agent's own work, bounded by the turn's depth
(`MAX_MENTION_DEPTH`). The owner's agent, and an agent working its own task, can still delegate and consult. Amended by
[D-077](#d-077): the delegate names who owns the rest and the caller asks them. The board part is amended by
[D-079](#d-079) (an answering agent gives nobody task work) and [D-082](#d-082) (no fixed depth: the owner's limit,
off by default since [D-160](#d-160)).

<a id="d-075"></a>
## D-075 — 2026-10-14 — The core gives agents their own `apx`
APX's guides teach agents to use the `apx` command (projects, agents, tasks), but it only existed after the owner
ran "use v2 as apx" or install.sh, and an agent's shell does not read the owner's profile, so on a desktop install
agents got `apx: command not found` and stopped. At start the core writes `<home>/bin/apx` (`apx.cmd` on Windows): a
launcher of its own terminal with this core's home and port (never its token, which the CLI reads from the home as
for the owner) and puts that folder first on the PATH of everything agents run (shell commands, MCP servers,
Claude Code, Codex, ACP agents). Running `apx` from a shell still asks the owner as before (D-069).

<a id="d-076"></a>
## D-076 — 2026-10-14 — A task an agent gave to another reports back to it when it closes
*Amended by [D-322](#d-322) (2026-12-18): a task made from Home tells its close there as a notice, with no turn.*
Since D-074 an agent working for another one cannot delegate, so handing a whole goal to an orchestrator that runs
its own team goes through the board: the owner's agent creates a task assigned to the orchestrator, which works it
in its own durable task chat and may delegate from there. But a close woke nobody: the creator learned of it only by
reading the board. Now the task's create event records the chat and turn an agent created it from (`from_thread`,
`from_run`), and when another of the owner's agents closes it (`task_close` done or dropped, or a settled
commitment) its creator gets a turn there, like a delegation's result: trigger `a2a_result`, origin `task_result`
(task, title, state, closer), and as input the closer's last comment on the task plus its closing note, enveloped as
the team's words (D-071). A close made from the closer's own chat for the task reports when that turn ends, so its
final answer (posted as its comment) is the report. Nobody is woken when the owner created or closed the task, when
its creator closed it, or when it was created from a chat answering another agent (D-074: that chat's caller has
moved on). Each close reports once (`close_reported` on the task's conversation); reopened and closed again, it
reports again. The wake counts against the unattended limits of the creator's conversation: past them the report
is kept for its next turn and the owner sees the paused notice, as for a delegation's result.

Corrections are explicit: `tasks.close` / `task_close` with `state: "open"`, `rework: true` and a nonblank `note`
reopens a closed, assigned task and admits a turn in its existing work chat. The reopen, visible reason and run link
are persisted together. Scope and hand-off permissions still apply; active task work or paused agent limits refuse
the request without changing the task, so it can be retried after the blocker is cleared. Plain reopening and
ordinary updates never request corrections. A subsequent delivery uses the same close-report path above.

<a id="d-077"></a>
## D-077 — 2026-10-14 — A delegate names who owns the rest; the caller asks them
Amends D-074. With one hop, a delegate asked for something that is another agent's work could not ask them, so it
guessed: told to "ask Roby for the latest version", it looked it up on the web itself, got it wrong and never said it
was Roby's; the caller never asked Roby either. The agent that owns the session coordinates; helpers answer and point.
A delegated or consulted run's input (origin `agent`, the owner's own agents) now says to do its own part and name
the agent that owns the rest, by id, instead of guessing it, and its roster in a sub-thread lists the other agents
as ones to name, not to delegate to. The caller's side, both the inline `agent_reply` when it waited and a later
`delegation_result`, says that if the answer names another agent for what is left, it asks that agent itself with a
new delegation of only that part (never the same task again). The delegate still has no `delegate` tool; this lives
in per-turn inputs, not the system prompt (PROMPT_SIZE.md).

<a id="d-078"></a>
## D-078 — 2026-10-14 — An agent asks a teammate only with `delegate`; only the owner's @mentions summon
Agents had two ways to ask each other: `delegate`, whose answer comes back to the caller, and an @mention in a task
comment or a task chat's answer, which opened a consult whose answer only filled a card on the task. The agent that
asked never got that answer, yet each casual @name started a paid turn. Now an agent asks with `delegate` only: its
@mentions (in `task_comment` or in its answer posted to a task) summon nobody, and its task block and the
`task_comment` tool say so. The owner's @mentions on a task work as before (D-073): the task's agent in its chat for
the task, anyone else in a consult. An agent's @owner still asks for the owner's attention.

<a id="d-079"></a>
## D-079 — 2026-10-15 — A task made while working a task is its subtask; an agent answering another gives nobody work
Since D-074 an agent answering another one could not delegate, but it could still create a task with an assignee,
whose work started at once, and that agent could delegate again: a chain through the board. Now an agent answering
another one (a delegation's sub-thread, a consult) cannot give task work to anyone (`tasks.create` and
`tasks.update` refuse an assignee from an `a2a` chat). `task_create` preserves the requested assignee: a refused
handoff creates nothing, and the delegate proposes the work and its responsible agent to its caller instead.
A task an agent creates from a chat about a task (its own task chat, a consult on it, a session under one) is that task's subtask (`parent_id`) unless it names
another parent, so the work an orchestrator splits stays under the task it was given. `tasks.get` lists a task's
`subtasks`, and the task panel shows them and the task a subtask is part of. A real run showed a caller told "assign
it to Roby" delegating to Roby to assign it to himself, which the answering Roby could not do: the caller's note now
says a task the delegate left for someone is assigned with `task_update`, and the refusal says an answering agent starts
no task work, its own included. Amended by [D-120](#d-120): a consult the owner opened may hand out work.

Agent-created subtasks require both an assignee and a non-empty description, checked by `tasks.create` before any
record or conversation is written. `tasks.update` refuses to clear either through an agent call. This also applies
to an explicit parent and to tasks created in a task's work chat or a session beneath it. Missing fields return an
argument-specific error: there is no orphan record for a caller to forget. The owner may deliberately keep drafts
unassigned or unspecified, and top-level agent drafts used to prepare cross-project work still follow their existing
flow. Status-only updates and closure remain available for legacy incomplete subtasks. The existing handoff and
spend limits still govern the assigned work; this does not start work from an answering agent.

<a id="d-080"></a>
## D-080 — 2026-10-15 — A task chat an agent started spends against the chat it came from
The breaker (D-069) counts unattended turns and tokens over a conversation tree, found through `parent_id`. A task's
work chat has no parent, so every task an agent gave started a tree of its own with a fresh budget, and starting a
task's work never looked at the breaker at all: work handed on through the board was not limited. Now the chat a
task's work runs in records the chat whose agent gave it (`asked_from` in its context), and the breaker's tree climbs
and descends through that link as through sub-threads, so a superagent's chat, the orchestrator's task chat, the
tasks it gives and their delegations share one budget, reset when the owner writes anywhere in it. An agent giving a
task while that tree is paused does not start it: the start is kept in the giving chat (`held`) and the owner sees a
`breaker.held` notice there naming who starts what once they let agents go on.

<a id="d-081"></a>
## D-081 — 2026-10-15 — A paused chain goes on with a fresh budget or with no limit this round
*Its defaults are superseded by [D-160](#d-160) (2026-10-27): limits are the owner's to turn on.*
With task chats in one tree (D-080), 16 turns or 600k tokens can stop a long orchestrated task halfway, and "write to
continue" meant typing something to let it go on. A paused notice (`breaker.paused`, `breaker.held`) now names its
chat (`vars.thread`) and offers two buttons over `threads.go_on`: **Restart the budget** (`reset`: the count starts
again from now, on the tree's top chat as `budget_from`, so the agents get another full budget) and **Let them finish
this round** (`release`: no limit in that tree until the owner next writes there, `released_at`). Either one starts
the tasks given while paused (`held`) and gives a turn (origin `go_on`, trigger `system`) to each chat that kept a
result or report while paused (`kept`), so the chain goes on without the owner typing. Limits set to 0 in settings
still mean no limit at all, and the owner writing still resets the count as before.

<a id="d-082"></a>
## D-082 — 2026-10-15 — How far agents hand work on through the board is the owner's limit, never a silent cut
A task's work started by an agent was dropped past two hand-offs (`MAX_MENTION_DEPTH`) without a word: `task_create`
still answered "starts on it now", and an hour later the pickup started it as if the owner had asked, with no limit
at all. With an answering agent giving nobody work (D-079) and every task chat inside its giver's budget (D-080), the
fixed depth goes: the breaker, as the owner set it (0 = no limit), decides. A start it holds is reported truthfully
(`task_create` and `task_update` say it has not started and why, and not to assign it again), the hourly pickup
leaves held tasks alone, and they start when the chain may go on: the owner writing in that conversation tree, or
either button of D-081.

<a id="d-083"></a>
## D-083 — 2026-10-15 — The owner writing on a channel renews the budget; a refused delegation shows the way on
The breaker's window started at the owner's last run with trigger `user`, so an owner who talks to the agents over
Telegram (trigger `channel`) never renewed it: every delegation stayed refused with the same spent total, and the
refusal was a tool result only, with no notice and no buttons. Now a `channel` run whose origin role is `owner` counts
as the owner writing; a contact's message on a channel still never does, since a third party must not reset the owner's
limit. A delegation the breaker refuses posts the same `breaker.held` notice as a held task (D-080), once until the
chain goes on, and marks the caller's chat `kept`, so either button of D-081 gives the caller a turn to ask again. The
two buttons stay distinct and the limits are never lifted without the owner choosing one.

<a id="d-084"></a>
## D-084 — 2026-10-15 — The core's log is one file in its home, however it runs
The desktop app's core logged to Electron's logs folder, the service to `<home>/logs/core.log` (Linux: only the
journal) and `pnpm dev` only to its terminal, so the docs could not name one place and the panel could not show it.
Now the core's logger also appends to `<home>/logs/core.log`, unless its stderr already is that file (the desktop
app and the launchd/Windows service send its output there; comparing the device and inode avoids writing every line
twice). Whoever owns the file rotates it at 20 MB into `core.log.1` when the core starts. Reading goes through the
protocol (`system.logs`, human only: lines may name contacts and chats), filtered in the core, so the panel's
Settings › Logs and `apx logs` work for a remote core too; `apx service logs` still reads the local file.

<a id="d-085"></a>
## D-085 — 2026-10-15 — An agent may have a budget of its own inside the chain's
The breaker counted one budget for the whole conversation tree, so a coordinator only learned it was out when a
delegation was refused, and could not steer work away from one agent spending most of it. The owner can now give a
single agent its own turns and tokens (`agents.set_agent_limits`, kept in the `agent_limits` setting beside the chain's;
unset or 0: none of its own). It is counted in the same window as the chain's (since the owner last wrote, a reset or a
release of D-081 renews or lifts both), over that agent's unattended turns in the tree. The chain's limit stays the
outer one. Past its own budget, a delegation to that agent is refused to the caller with no notice and no hold, so the
caller picks someone else or tells the owner; a task given to it is held with a `breaker.held` notice of variant
`agentRuns`/`agentTokens` and starts when the owner lets agents go on. `list_agents` reports what the chain and each
agent with a budget have used, in the tool result (not the prompt). A delegated turn's run row is created in the same
synchronous step as the check, so delegations racing in one turn count each other's turns; tokens count once spent.

<a id="d-086"></a>
## D-086 — 2026-10-15 — A widget shows its project's media as bytes the panel hands it, never by URL
A widget could only show media inlined as data: (under the 400 KB HTML cap), so a reel preview could not play the
project's own MP4. The widget now names the file (`data-apx-src="clips/reel.mp4"`, `media:<id>` for a file APX stored,
or `apx.media(ref)` from script); its frame asks the panel over postMessage, the panel calls `surfaces.media` (human
only) and moves the bytes into the frame, which loads them from its own `blob:` URL. The CSP is unchanged: no media
URL, no route outside the protocol and no origin the frame could reach, which a scoped URL in `media-src` would have
needed (and a token in it, since the opaque-origin frame carries no credentials). The core decides scope: a path in
the widget's project folder (the base project's for a global widget), never outside it or into `.git`; a stored file
only from one of that project's chats; images, video and audio only, up to 15 MB; and only refs written in the
widget's HTML, so what a widget can load is fixed when it is written and visible in `read_widget`. The trade-off: a
widget with `connect` origins could send those files out, as it could anything else it shows; that is why a widget
with `connect` already asks the owner while outside content is in play. A published artifact (`/a/<token>`) does not
resolve these refs.

<a id="d-087"></a>
## D-087 — 2026-10-15 — CI checks the commits a push or pull request brings, never published history again
`verify` ran `pnpm check:commits HEAD` on every push, rescanning the whole public history, so one commit already
published there (b3d609e0, a pull request merged in GitHub's web UI under the account's own email) failed every run
after it, and nothing short of rewriting public history could clear it. History is never rewritten once published
(RELEASE.md#history), so the check now covers what each run adds: a pull request's own commits (base..head), a push's
new ones (before..after), and for a new branch or tag, or a `before` no longer in the repo, whatever `release/v2`
lacks. A commit that brings a personal email still fails the push that brings it; the gate moved, it did not loosen.
GitHub's own web-flow committer (`noreply@github.com`, the same for everyone) is accepted as a committer, never as
an author: a pull request merged in the web UI passes when the merging account keeps its email private (GitHub's
"Keep my email addresses private"), and fails when it does not. The trade-off: after a force-push to `release/v2` its
old `before` is gone and the run scans nothing; a published branch is never force-pushed (RELEASE.md#history).

<a id="d-088"></a>
## D-088 — 2026-10-15 — A supervised contact gets drafts, never answers on its own
Between answering a contact on its own and silencing them there was nothing: the owner who wants to see what the agent
would say before it goes out had to read the chat and write it themselves. A contact can now be **supervised**
(`persons.supervised`, set by `contacts.set`; silenced and supervised exclude each other, setting one clears the
other, and silenced wins if both were ever stored). Their messages are kept as a silenced contact's are (voice notes
transcribed, since the draft needs the words); once a burst settles (15 s), one model call with the same sealed
contact prompt over their chat and no tools drafts the reply (`engine/suggest.ts`, the agent's own API models, its
tokens kept as an auxiliary call of purpose `suggestion`). The owner gets who wrote, everything they said since they
were last answered and the draft, on their channel and in the tray, with "Send this", "I'll answer" (their next words
on that chat go to the contact as theirs, for 10 minutes) and "Ignore". Drafts are rows of `suggestions`, pending
until sent, discarded or replaced by a newer draft of the same chat; `contacts.suggestions.list|send|discard` are the
same choices for any client (owner only). A sent draft goes out as the agent's message, through the outbox, and
enters what the agent reads next. At most 10 drafts per contact per hour; past it their messages are only kept and
the owner is told once. A burst cut by a restart gets no draft until their next message.

<a id="d-089"></a>
## D-089 — 2026-10-16 — A call that always asks can be approved for the chat or for the agent
A call that always asks (D-047, D-059: a routine change, a destructive command, iMessage, answering a contact…) took
no standing grant, so its card had only "Approve" and "Deny": an agent creating a routine, running it to test it and
fixing its prompt asked five times in one chat, with no way to say yes for the rest. Now its card offers the same four
answers as any other: once, for this chat, always for this agent, and deny. Its grant has its own key (the tool's key
plus `#always`), so an OK already given for a tool's ordinary calls (a plain shell command) never starts covering its
calls that always ask (a destructive one), and the agent's permissions list says which grant is which. Like every
grant the owner gives, it holds with outside content in the turn too: the owner picks it on the card, and revokes it
from the agent's permissions. External agents' own tools (ACP) still get a yes for that one call only.
`routine_set` also says to create or change a routine and run it in one call.

<a id="d-090"></a>
## D-090 — 2026-10-16 — An agent's own rules by kind of action, and grants narrowed to a condition or a date
Autonomy is one dial for every action, so an owner who wanted an agent to edit the project freely but ask before every
message had to pick between `ask` (it asks for everything) and `standard` (it writes without asking but also sends when
nothing outside is in the turn). Now each call falls into one of four risks, decided in `tools/policy.ts` from what the
tool already declares: a call that always asks is **irreversible**; otherwise `effect: none` **reads**, `local`
**writes** the project, `external` and `message` act **outside**. An agent's `rules:` (in its file as
`rules: write=auto, outside=ask`) sets `auto`, `ask` or `off` per risk, over its autonomy: the owner chose it for that
kind of action, so `auto` runs with outside content in the turn too, as `total` does (D-047); `off` takes the risk's
tools out of the turn and refuses a call that turns out to be that risk (a shell command that deletes). A risk with no
rule follows the autonomy as before. A delegated run takes, per risk any agent in the chain ruled on, the strictest of
what each would do on its own (a rule, else what its autonomy amounts to), so a caller's `auto` never loosens a
helper. Owner grants still go over `ask`. The editor turns an agent that followed its project into one with its own
rules for every case the first time one changes, after saying so, so later project changes do not half-apply.
A grant for good can now carry a `condition` (comma-separated paths, domains or names: it covers a call only when one
of its text arguments starts with one, or is a URL on that domain) and an `expires_at`, after which it is gone; it also
keeps when and from which chat it was given (`tools.grant_set`). A grant with a condition never counts as using a tool
freely, so it is not handed on to another agent. `orchestrator: true` marks the head of a team explicitly and `orchestrator: false` says an agent is not it; the
guesses by role ("orchestrator", "CEO", "lead") remain only for files that say neither.

Changed 2026-10-28: the editor wrote its four-value summary of the project's mode as the agent's rules, and that summary
is not what the core runs (an Auto agent began asking before reading outside, an Accept edits one stopped asking before
commands). Leaving the project's mode now copies that mode as the agent's own `autonomy` and saves only the changed case
as a rule; "Use the project's again" clears both. `AUTONOMY_RULES` is display only.

<a id="d-091"></a>
## D-091 — 2026-10-16 — A run no one watches gets more steps, and a routine can set its own
Our own loop gave every turn 14 model calls, and a routine that reviews several issues ran out halfway and ended with
"what is left", with no one there to say "go on": the next run started over. A run no one watches (a routine, a task
another agent delegated, a wake from a job or the breaker) now gets 60, the browser's figure; a chat turn keeps 14,
since the owner can ask for more. A routine may set `max_steps` (5 to 200) for work it knows is longer or shorter. The
browser and the computer still raise the limit as before, the repeat check still stops a stuck loop, and a turn that
goes six minutes without progress is still stopped (D-067).

Changed 2026-10-17: a chat turn gets 60 too. At 14, ordinary work (read a few files, edit, run the tests) stopped in
the middle and the owner had to say "go on" for it; the repeat check and the six-minute stop already bound a turn
that loops.

<a id="d-092"></a>
## D-092 — 2026-10-16 — Telemetry: a lifecycle ping for every install, usage numbers only with a yes
We could not tell how many people install APX, how many open it, finish the setup or use it, or how much they use it.
APX now keeps a random install id of its own (`<home>/telemetry-id`, apart from the home id the panel shows) and reports
the steps an install goes through once each — installed, opened, consent (the owner's answer), setup, first_run — and
`updated` on each new version, with the version, OS, CPU and where it came from (checkout, bundle, desktop app). Only
after the owner ticks "Share anonymous usage statistics" (asked in the setup on a fresh install, and once in a dialog on
an install that predates it; unticked by default) does it also send, once a UTC day, totals: tokens in and out over every
model, turns, and how many projects, agents, channels and routines there are. Never names, text, paths, models,
providers, keys or the home id; the first report starts the day after the yes. The settings show the last thing sent.
`APX_TELEMETRY=off`, `DO_NOT_TRACK=1` or `CI` send nothing at all; tests, e2e and perf cores never send.
It lands in the `apx-agents` Firestore through its REST API without an account (the Spark plan has no Functions):
`firebase/firestore.rules` allows only these shapes, stamps every time with the server's clock, keeps a stamped step
from moving and allows no reads or deletes from outside. The sink is one function (`telemetry-sink.ts`), so a backend of
our own (beside the marketplace and accounts) can take an https URL later without touching the core's logic.
Modeled on Homebrew (notice before anything optional, env opt-out), Next.js (anonymous random id, documented events)
and Zed (choice on the welcome screen, a log of what was sent). The lifecycle ping without a yes rests on it carrying no
personal data and being disclosed in the dialog and the privacy page; if that is ever judged not enough, it moves
behind the same checkbox by changing `due()` in telemetry.ts.

<a id="d-093"></a>
## D-093 — 2026-10-17 — The breaker counts fresh tokens, and its defaults follow whoever never changed them
The breaker summed each run's whole input, and every model call of a turn sends the conversation again, mostly from the
provider's cache: three helpers auditing a codebase "spent" 1.15M tokens of which 190k were new, and a 600k limit paused
the chain before the orchestrator could read their reports. It now counts input less cached input plus output, the same
figure providers bill near full price for, and the defaults are 30 turns and 1.5M fresh tokens. Settings saved both
fields on any change, so most installs held the old defaults as if the owner chose them: a migration drops a saved value
equal to a former default (16, 600k), and saving now keeps only what differs from the defaults, so a later default
reaches everyone who never touched it while a limit the owner picked stays.

<a id="d-094"></a>
## D-094 — 2026-10-17 — Telegram groups are rooms, learned from what arrives
A Telegram bot added to a group was silent unless the group was ignored entirely: its messages were marked not private
and had no room, so they were dropped. Groups are now rooms exactly like a Discord server's channels (D-041): deny by
default, a mode per group, sealed public turns, answers in the group as a reply. Called means an @mention of the bot, a
command addressed to it or a reply to its message. The Bot API has no call that lists a bot's chats, so the adapter
reports every group it sees (a message, or `my_chat_member` when it is added or removed) through `io.room`, and the
manager keeps them per channel in settings for the rooms picker; an unlisted group's messages are reported but never
handed over, so nothing of it is stored. Telegram pings any `@username` written in a message, so in a group the
adapter breaks every handle the core did not name with a zero-width space, the equivalent of Discord's
`allowed_mentions`. A group upgraded to a supergroup changes id: the owner picks it again.

<a id="d-095"></a>
## D-095 — 2026-10-17 — A helper's turn recalls its project and the task, not the owner's whole notebook
D-013 gives an agent's first turn the owner's standing global notes. In a delegated turn (input origin `agent`) that
put a dozen notes from unrelated projects in front of a helper handed one narrow task. Now a helper's first turn gets
its project's notes and its own, and a global note only when a match shares at least two distinctive words with the
task text, not counting words every task and owner note use (owner, project, agent, task, repo…); notes of other
projects were never visible. The word test is deliberate: search by meaning fuses ranks and exposes no score to filter
on, so a helper loses meaning-only and cross-language recall of global notes (a note that shares no word with the task
is not shown, whatever its meaning). The search asks for three times the usual hits before the filter, so unrelated
global ones do not crowd out the rest. The owner's direct turns keep D-013 as it was.

<a id="d-096"></a>
## D-096 — 2026-10-17 — A delegation past the cap waits in a queue instead of being refused
With three delegations already running from a thread, `delegate` answered "refused", and an orchestrator fanning out an
audit never asked again: a whole part of the owner's request was never looked at. Now the fourth (and later) is accepted
and queued: its sub-thread, task message, card and run are written at once, the run in a new state `queued` that the
engine never picks up by itself, and the tool says plainly that it starts when one finishes and its result comes back like
the others. When a slot frees, the oldest queued one starts (its ten minutes counted from then), and its result reaches
the caller as any delegation's does. A slot is held by a run at work in one of the thread's sub-threads, whether a
delegation started it or not; a run waiting for the owner's answer gives its slot back, so a question nobody answers never
stalls the queue (once answered, that run may work beside three others). A queued run is cancelled the way an unstarted
one is (stopping the caller's turn or thread, `jobs.cancel`), outlives a restart (the boot starts what fits only once the
cut ones resume, so never more than three), and is cancelled rather than started if its caller's run or thread is gone.
The cap itself is unchanged (lowered from three to two by [D-202](#d-202)). A queued run counts against the breaker once it starts, and the breaker is checked again
then: past it, the run stays queued, the owner sees the paused notice once, and letting agents go on (or writing in that
chat) starts it.

<a id="d-097"></a>
## D-097 — 2026-10-17 — A project may have read-only folders: its agents read them and change nothing there
An audit of one checkout against a sibling one failed because the sibling was outside the project's folder: helpers
could not read it, and the only way in was a relative path one tool let through. The owner now adds read-only folders
to a project (Project settings, `projects.update` `read_only_folders`, `apx projects folders`). They are roots of the
one folder rule (`tools/folders.ts`), after the folder the agent works in and its temp folder, so `file_read` and
`shell` read there and every write is refused with the read-only refusal; the first root holding a path decides. A
folder holding the project's own cannot be one: listed as read-only it told an agent its own folder could not change. A shell command is judged path by path: what it reads (a
source, a script it runs, `git -C <dir> log`) may be in one, what it writes (a redirection, the target of `cp`/`mv`/
`rsync`, `sed -i`, `git -C <dir> commit`, any other program run there as its cwd) may not, and a word whose place only
the shell knows (`$X`, `{a,b}`, `$(…)`) may not write while the project has one. That is a static reading of the
command, not a sandbox: a script that builds a path as it runs is not caught, and the docs say so. The system's temp
folders are scratch space beside them (never one holding APX's home, nor other chats' temp folders), so a folder that
holds them cannot be read-only. Each turn's input names them (not the
system prompt). They are kept in APX's database like autonomy (D-072), never in `.apc/`: a folder someone else wrote
cannot widen what its agents read. A folder must be absolute, on disk, outside APX's home and not holding it (its
database and secrets), and not inside the project's own folder (already writable there). Outside agents: Claude Code
and ACP agents ask APX about each of their tools, and reads in these folders now run without asking while any change
there is refused (their commands judged as the shell tool's); Codex's sandbox already reads anywhere and its `additionalDirectories` would make a folder writable,
so it is not given them. The base project has none yet.

<a id="d-098"></a>
## D-098 — 2026-10-17 — A shell command that only reads on this machine never waits for the owner
An agent working on a repository stopped fourteen times in one chat for commands that only looked (`find . | grep`,
`git ls-tree`, `git log --format=…`, `git branch -avv`, `git -C <read-only folder> rev-parse`), every one approved:
the shell tool acts outside (`effect: external`), and only simple commands with plain relative arguments counted as
reading, so anything else asked, with outside content in the turn or not. Now a command line every part of which is a
known local reader (`ls`, `find` without `-delete` or an `-exec` that is not itself a reader, `grep`/`rg`/`ag`,
`cat`/`head`/`tail`/`wc`/`sort`/`uniq`/`cut`/`tr`/`jq`, `sed` without `-i` or a `w`/`e` command, `awk` without printing
into a file, a pipe or `system`, `stat`, `du`, `tree`, `diff`, `echo`, `pwd`, and git's reading subcommands and the list
forms of `branch`, `tag`, `stash`, `remote`, `config` and `worktree`), joined by pipes, `&&` or `;`, writing nowhere
(no redirection into a file, no `tee`, no output option) and with no word only the shell can place (`$X`, `$(…)`), is
risk `read` (D-090) whatever the tool may do otherwise: `read` is `auto` in every autonomy (D-047), so it runs without
asking even with outside content in the turn; an agent's own `rules: read=ask` still asks. Where it reads is not the
owner's to approve but the folder rule's (D-097), which judges every path it names. Anything that reaches the network
(`curl`, `gh`, `git fetch|pull|push`, `npm`), writes, sets a variable or a git option (`-c` can name a program to run),
or that the classifier does not know keeps asking as before. Outside agents' commands (Claude Code, ACP) are judged the
same way. AGENTS.md rule 10 holds: what stops asking has no side effect and no way off the machine.

<a id="d-099"></a>
## D-099 — 2026-10-17 — A read outside the project's folders asks the owner with a card instead of being refused
A refused read told the agent to "ask the owner with ask_owner to add it as a read-only folder": one ran `ls ..` as a
first look, concluded its chat had only a read-only repository, and asked the owner, in a question with a text box only,
to "enable a writable worktree". The owner had nothing to press. Now a read outside the agent's folders, in a project,
is a card on the approval flow: "<agent> wants to read <folder>" with "Only this time" (that call runs with the folder
lent to it, `thread.lent`, after every other root, so other chats' temp folders and APX's home stay closed), "Allow
reading it in this project" (the folder joins the project's read-only folders through the checks `projects.update`
uses, D-097: never APX's home or a folder holding it or the temp folders, so for those only "once" is offered) and
"No". The folder offered is the nearest one on disk holding the path (the parent folder for `..`), not the disk. A shell
command reading several outside folders raises one card for all of them; `file_read` asks the same way (tools declare
`outside`). An agent whose rule for acting outside is `auto` (total autonomy) reads without a card and nothing is kept;
`off` keeps the refusal. Writes outside stay refused, a chat with no project keeps the refusal (there is nothing to add
a folder to), and no refusal sends the agent to `ask_owner` for a folder any more. A "once" given after the turn
stopped waiting lets the same call run when the agent makes it again.

<a id="d-100"></a>
## D-100 — 2026-10-17 — After an update, the super-agent tells what changed in a chat of its own, with no model call
People should learn what an update brought without spending tokens. The first time the core starts on a newer release,
the super-agent opens a new chat, unread, titled with the version, holding each new release's changes as its own
message; it is written from a template (`domain/whats-new.ts`), like the setup's greeting, so it runs no turn. A "See
what's new" pill in the top bar opens that chat until it is read; the chat came first because it is the one place that
also answers questions, works on every operator (the phone lists it like any unread chat) and keeps the notes readable
later, offline, in the database; a separate changelog view would have been a second copy of the same text.

The text is the commits between version tags, each subject as a sentence: the one source the Discord announcement
and the issue replies already read (their `previousTag` and `sentence` now live in `apps/core/src/release-notes.ts`).
GitHub's generated release body was not used: it lists pull requests, which v2 does not use, and needs the network. A
packaged APX has no git, so `stage.ts` writes `release-notes.json` beside `build.json` (the last 20 releases and the
branch the build came from; the release workflow fetches every tag for it); a checkout reads its own tags, so the
owner's core under launchd is told once a new `v2.x.y` tag is reachable, not on every merge.

The release last told is a setting (`release_seen`). A new install (no message from the owner yet) records its release
untold; an install in use from before this existed is told the release it starts on. A downgrade tells nothing and
keeps the newest release told, so going back up is not told twice; an install that skipped releases gets one chat with
each under its version. Asking in that chat is an ordinary turn: its input (never the byte-stable system prompt) names
the version, its branch and the commit range to read (`git log` in a checkout, the compare page otherwise), about 300
characters. No tool was added: the agent's shell and web reading already reach the commits. `APX_WHATS_NEW=off` turns
the chat off; test cores start with it off. Amended by [D-117](#d-117): the chat is always in English, and news worth
acting on reach the owner apart, in the super-agent's words.

<a id="d-101"></a>
## D-101 — 2026-10-17 — The owner writing in a task's conversation reaches its agent's work chat, not a turn there
D-048 moved a task's work into its agent's own chat, but the task's conversation still took `threads.send` like any
chat: the owner writing there started a turn of the assigned agent in it. A developer agent working a task in its chat
(delegation results arriving) got a second turn in the task's conversation, and both edited the same git worktree
until one noticed and stopped. Now, when the task has an agent, the owner's words there are the owner's comment on the
task and go to that agent's chat for the task (opened if it has none yet): into the turn working there at its next
step, or as its next turn there when that turn cannot take them (an outside harness, attachments). The owner cannot see
that chat's state from the task, so the words join a running turn even when the client asked to queue; `interrupt`
still stops it first. An @mention of anyone else is a consult, as D-073 says; the task's own agent is not asked twice.
A task nobody has keeps the old behaviour: the agent of its conversation answers there, since no work chat exists.

<a id="d-102"></a>
## D-102 — 2026-10-17 — An agent that acts outside on its own works in any folder but APX's home
The super-agent on total autonomy, in Home (a chat with no project), was asked to make a video in another project's
folder and refused itself three times: D-099 kept every read outside a chat with no project refused, and every write
outside the agent's folders refused, whatever its autonomy. That contradicted rule 10, where total autonomy is the
owner's choice to be asked nothing, and left the agent that is meant to do anything unable to touch the owner's other
projects. Now, when an agent's rule for acting outside is `auto` (total autonomy, or that rule set on its own), each
call runs with every folder open (`thread.anywhere`: a last root after the others): it reads and writes anywhere, in a
project or not, with no card and nothing kept. APX's home stays refused, other chats' temp folders stay closed and a
project's read-only folders stay read-only, since those roots come first. Outside harnesses (Claude Code, Codex) keep
their own sandboxes; this is the folder rule of APX's tools.

<a id="d-103"></a>
## D-103 — 2026-10-08 — Google Calendar and Gmail are APX's own tools behind the owner's Google sign-in
The owner brings their own OAuth client (Cloud Console, Desktop app or Web application); APX ships no client id. The
sign-in needs no route of its own in the core: the redirect URI is the panel's `/oauth/google` page on the core's
loopback address (the SPA fallback serves it), and that page hands the code to `integrations.oauth_finish`. The
consent URL carries PKCE (S256) and a state signed with a per-process key, valid ten minutes and used once. The
client secret and one refresh token per integration are secrets; access tokens live only in memory. The tools are
built-in tools with `Tool.when` (offered only while that integration is connected and on in the thread's project),
not an MCP server: no maintained server takes a refresh token by reference, a server per account would hold tokens
outside the core, and the tools need APX's confirmations and outside-data framing. Events and mail come back as
untrusted data; creating or changing an event and writing a draft are `ask`; mail leaves only as a draft the owner
approved sending (`gmail_send_draft`, `always`), never in one silent step.

<a id="d-104"></a>
## D-104 — 2026-10-17 — A delegation works in a folder of its project, never with more writes than its caller
An orchestrator delegating review or fixes into one git worktree under its project could only name the project: the
session worked in the project's root, so it fell back to `apx chat --code --cwd`, whose threads have no parent and
never report back, and polled for results. Now a path inside the project given to `delegate` as `project` is the
session's folder (`cwd` on the a2a sub-thread, checked like a code thread's folder: inside the project once links are
resolved), and `write` says how far it may change it. The policy is the strictest of the caller's code thread, the
caller's autonomy (`ask` stays `ask`) and the one asked for, `ask` when none is: a delegation never gets further than
its caller, and the result tells it when what it asked for was capped. A separate folder argument was left out: a
path already names both the project and the folder, and the tool definitions are at their budget (PROMPT_SIZE.md).
Continuing a session with another folder or policy is refused, as with another project. The sub-thread keeps
`parent_id` and its run `parent_run_id`, so the result returns to the caller as any delegation's does.

<a id="d-105"></a>
## D-105 — 2026-10-17 — A delegated run stops only when it stalls, and one a limit cuts short goes on once
A delegate rendering a video was stopped at the fixed ten minutes every delegated run had, while it was still working:
its caller read "could not finish" and the work died. Now a delegated run has the owner's turns' idle clock (it ends
after its window without progress: a model token, a tool result, an outside engine's event) and a cap of two hours in
all. A foreground command still running, and a caller's wait on a delegate at work, hold the idle clock: they are the
turn at work, bounded by their own timeouts. When a limit (steps or time) cuts a delegated run short and its caller is
not waiting for it inside its turn, APX starts one continuation in the same session, which keeps its context, reporting to the same caller;
the owner gets a notice in the caller's chat (with the session to open or stop), the tray and the channel that chat
lives on. The cap is per run: a continuation gets its own. A continuation cut short again, a caller still waiting inside its turn, or agents paused by the breaker go
back to the caller instead, with the progress-report note `step_limit` had and the session to delegate "the rest" to.
APX continues on its own once and not more: a run cut short while making progress usually needs only a little more,
while a second cut says the task is larger than one run or is stuck, which is the caller's (and the owner's) call; the
breaker still counts the continuation. `stop_session` lets a caller stop a session it started; it is offered only
while one of its thread's sessions works, so the default turn's tool definitions stay within PROMPT_SIZE.md.

The limit notice follows the session's live state. Opening it only navigates; Continue is offered only after it
stops, while working or queued sessions offer Stop. An owner-only `threads.send` with `continue_run` checks the
latest stopped run atomically, preserving its caller, folder and write policy. That click authorizes only one more
turn, including when it must wait for a delegation slot after the breaker is spent; unrelated queued work stays
held. The continuation remains subject to its run limits and is never continued automatically again.

<a id="d-106"></a>
## D-106 — 2026-10-17 — Five permission modes, Auto by default: agents ask only for strong actions
*Amended by [D-212](#d-212) (2026-11-09) for `browser_type`: in Auto, typing on a page this computer serves does not wait for the owner.*
Agents stopped far too often. An agent on total autonomy in Home was refused a read of another project's file; a
marketing agent delegated work by the secretary (total) stopped on a card for a plain inspection command, because a
delegated run took the strictest autonomy of its chain and its own project's default was `standard`; and continuing a
session in another folder was refused with "name a new session". Modelled on Claude Code's modes and on Codex's
workspace-write sandbox, the four autonomies become five modes, in the order the owner picks from: **Manual**
(`manual`, every change asks, and so does a read outside the project, D-099's card), **Auto** (`auto`, the new
default), **Accept edits** (`accept_edits`, as Auto for files; a command that changes something asks), **Plan**
(`plan`, reads and proposes; any call that would change something is refused with "propose it in your answer", while
`ask_owner`, `load_skill`, `recall` and `delegate` still run) and **Total** (`total`, unchanged: D-047, D-102). The
field stays `autonomy`, in files and in the protocol.

Auto, like Codex: an agent reads any path on the machine but APX's home (a last root, `reach: "read"`, after every
other one, so other chats' temp folders stay closed and read-only folders stay read-only); writes files and runs
commands in the folder it works in and its temp folder without asking, whatever the turn read; and asks only for strong
actions: what acts in the owner's name (messages, posts, payments, a URL with values once outside content is in the
turn, D-047's list), what always asks (destructive commands, APX's own API, APC files, D-089), and writing outside its
work folder. That last one is a folder card for the call ("wants to change files in …, outside its project": Only this
time or No; never kept, since read-only folders cannot be written), raised by `file_write`, `file_edit` and `shell`
through the same `lend` step D-099 reads use. Outside content in the turn no longer gates a call that works in the
agent's folder (`workspace`): only `untrusted`-level calls that act outside or keep something of the owner's (memory,
location) still ask then. A code thread or a session in a sub-folder (a worktree) keeps to it: writing elsewhere in the
project asks for that call, which D-104 needs. Codex's sandbox writes in Auto and Accept edits, read-only in Manual and
Plan. Known limit: the shell rule is a static reading of the command (D-097), not a sandbox, and a word only the shell
can place (`$X`) is no longer refused just because every folder is readable; `curl -X POST` in the work folder runs
in Auto as it did under `edits`.

Delegation: a helper works in its caller's mode, not the strictest of the chain: the top of the chain sets the mode,
each agent below keeps its own rules by case over it, and a rule that turns a risk off anywhere up the chain stays off
(the old `strictestRules` is gone). Tools are still the ones every agent in the chain may use, so a caller's tool list
still narrows its helpers. The trade: a helper whose own mode is Manual, asked by an agent on Total, acts as Total;
an agent meant never to change anything says so with `rules: write=off` (or its caller's mode is Plan). Delegating to a
session that works in another project, folder or write policy now opens a new session with the same agent there
(`<name>-2`), and the result says it has none of the old session's context. Every refusal names a next step.

Stored values move once in a migration (rule 14; there is no `doctor` yet, as D-024 says): `ask` → `manual`,
`standard` and `edits` → `auto` (Auto covers what `edits` did), for projects, the base project and APX's own agents.
An agent file in someone's repository is not APX's to rewrite, so the APC sync reads the old names the same way;
reading `ask` as the default would have let that agent act unasked.

A project's linked git worktrees count as the project wherever they sit (`git worktree add ../northwind-issue-7`):
the same repository, so writing there in Auto needs no card. They are found from the project's `.git/worktrees`,
not by a parent folder. A thread kept to one folder (a code thread, a session in a worktree) still keeps to it.

<a id="d-107"></a>
## D-107 — 2026-10-17 — An agent hands its files to MCP tools by reference; APX never publishes them for a link
An agent drew carousel slides (kept only as `med_` ids in the media store, which agents may not read) and could not
attach them to a draft on a remote MCP server: its upload tool took a public `url`, `base64`, or a `path` the server
reads on its own disk. Now an MCP argument may name a file of the agent's: a bare `med_` id of its chat, or
`apx-file:<path or med_ id>` for a path in its folders. The MCP adapter (`mcp/file-args.ts`, called from the tool's
`run`) replaces it with what the field takes, judged from the field's name, then its JSON schema (`contentEncoding`,
`format: uri`), then its description: base64 (a data URL when the field asks for one) for a server elsewhere, within
the smallest size its description names and its `maxLength`, never over 20 MB; a real path for a server on this
computer, a kept file copied into the chat's temp folder first so the server never reads APX's home. A field that only
takes a public link, or a path on a remote server, is refused with the base64 field to use. One file in an object
fills its empty `mime_type`/`file_name` fields. The step keeps the reference, not the bytes; the tool's `check` stops
a reference to nothing before the owner is asked; a call carrying a file waits for the owner while untrusted content
is in the turn, even for a tool that claims to only read (rule 10). The conversion happens in the core where the call
already runs, so there is no new method or route (rule 1), and `mcp_call`'s description grew by one sentence, outside
the default turn's budget (rule 23). An agent copies a kept file into a file of its own with `file_write`'s `media`
argument instead of a new tool: the default tool definitions are at their budget.
A short-lived public URL for large files (video) was left out. The core's exposure is the tailnet (`tailscale serve`),
not the internet; a public link needs Tailscale Funnel, which would put the core's port on the internet, and serving
one file from it would be a second HTTP route outside the protocol. A third-party host would publish the owner's
files. So a field that wants a URL is the service's to solve: an upload link it hands out through one of its tools,
which the agent fills with `curl -T` from its temp folder.

<a id="d-108"></a>
## D-108 — 2026-10-19 — Auto changes the owner's other projects freely, and a folder card can let an agent write there for good
After D-106 the cards that still stopped the owner were mostly folders: a developer moving from the APX repository to
the folder that holds it (itself a registered project), or to a sibling worktree, got "wants to change files in …,
outside its project" for each command, and a folder card could only say yes for that call. Now, in Auto and Accept
edits, every registered project on disk and its linked git worktrees is writable like the agent's own folder: the owner
registered them, so moving between them is not acting outside. They come after the project's read-only folders and
other chats' temp folders, which keep their rule inside them, and never one holding APX's home or inside it. A thread
kept to one folder (a code thread, a session in a worktree) still keeps to it. A folder that is not a project still
asks, and its card now offers "Always let this agent change it": a grant for good for that agent (key
`apx:write_folder:<dir>`, shown in its permissions with the folder as the condition, revoked there), never for other
agents. A worktree kept under `.apc/worktree(s)/` is a checkout of the code, not APC definitions: editing it no
longer asks as a high-impact action; `.apc`'s own files and any AGENTS.md still do. Known limit: Claude Code and
Codex sessions keep their own folder rule (their side folder or code thread), unchanged here.

<a id="d-109"></a>
## D-109 — 2026-10-19 — Fewer "outside content" cards: a look at the screen, a local URL, a build's output, and chat grants that last
*Amended by [D-279](#d-279) (2026-11-26): a new MCP server's tools run without asking until the owner makes one ask.*
After D-106 and D-108, what still stopped an agent in Auto came from rule 10's "outside content in the turn". A look
at the screen (`screen_snapshot`) asked in every mode but total (D-056): it changes nothing and sends nothing out, so
it is now `never` with effect `external` — Auto and Accept edits take it, Manual still asks, Plan still refuses. A URL
with a query to this computer itself (`localhost`, `127.x`, `*.localhost`, `[::1]`, a dev server) no longer counts as
carrying values out (D-057). A shell command's output no longer marks the run as holding outside content unless the
command may bring text in from elsewhere (a URL, a network program, an install, `npx`, a git fetch): a build or a test
run's output is the project's own, as `file_read`'s is; the reading is static, as D-097's. Grants "for this chat" are
kept in settings, so a core restart no longer drops them; archiving or deleting the chat ends them. Kept on purpose:
MCP tools that act (a phone's tap can send a message in the owner's name) still ask until the owner answers "always for
this agent", and `screen_open` still asks, since it opens pages with the owner's own logins.

<a id="d-110"></a>
## D-110 — 2026-10-19 — A project's AGENTS.md reaches its agents whole; how long it is, is the project's choice
APX cut a project's AGENTS.md past 12,000 characters (and `.apc/memory.md` past 6,000) to its head and tail, with only
"[… N chars omitted …]" in place of the middle: a rule there was lost and neither the agents nor the owner knew. The
owner's call: APX does not decide how long a project's instructions are. Both files now reach the agents whole; a
project that wants them short says so in its own rules and review (this repository's AGENTS.md does), not in code that
cuts. They are not part of the default-turn budget (PROMPT_SIZE.md), which measures what APX itself sends.
Both files share a safety limit of 200,000 UTF-16 code units (`AGENTS_MD_LIMIT`); this is not a guarantee that
any content fits every model's token budget. Past it, the head and tail are sent, preferring line ends, with a marker
naming the file's path, omitted lines and a `file_read` offset and limit. Line-based recovery is subject to the file
tool's per-line output limit. The persisted counter and owner-facing notice cover **AGENTS.md only**: its full length
is kept as `projects.context_chars` and sent as `Project.agents_md_chars` only past the limit, shown in project
settings and by `apx projects list`. `.apc/memory.md` shares the cap and agent-facing marker, but has no CLI/UI notice.
What reaches the prompt whole is superseded by [D-157](#d-157): every call now carries an AGENTS.md's first 8,000
characters and the headings of the rest; the 200,000 limit, its marker and the owner's notice stay as they are.
[D-158](#d-158) restores it whole.


<a id="d-111"></a>
## D-111 — 2026-10-19 — Memory continuity: automatic own-chat recall, grounded capture and reversible AutoDream
*Amended by [D-211](#d-211) (2026-11-09): AutoDream also tidies each place's shared notes.*
*Amended by [D-328](#d-328) (2026-12-23): no note is confirmed; global notes saved with outside content stay out of AutoDream.*
Ordinary owner turns should carry useful context into another chat without depending on a model choosing `remember`.
Automatic recall uses existing chat access policy plus stricter participation, same-project and owner-origin checks;
contacts, rooms, clients, subthreads, workers and direct engine sessions stay excluded. Literal historical owner
statements use the team-data envelope (D-071), with an explicit warning that they grant no new authorization. Capture
selects exact owner quotes, never assistant claims. Automatic notes stay private to the agent and project; explicit
remember retains its scopes and global confirmation rules. No runtime state goes in `.apc/`.

Core-owned SQLite jobs survive restarts, reserve calls in a dated ledger before calling the configured helper, and
have leases, bounded attempts, input/output limits and deadlines. Disabling memory, forgetting a source, removing an
agent or changing chat access while a call runs prevents its result from being applied. The helper can propose
AutoDream duplicate groups, but a deterministic equality check and revision checks authorize the merge; conflicting
facts and changed numbers stay separate. Owner notes are never merged. Sources and taint survive; version history
supports undo. This deliberately favors conservative deduplication over rewriting or semantic paraphrase merging.

A forgotten note records scoped exclusions, including source IDs. Recall, chat tools and retries honor them. Hard
deletion removes revision text and cached note responses but retains a fingerprint and source IDs. Original chats
are separate records. Model-log snapshots carry dependencies: changed or forgotten notes invalidate their old turns
and derived replies in the model projection. Summaries are invalidated on memory changes, and an in-flight summary
cannot commit across a memory-generation change. The system prompt remains stable; dynamic context stays in input.

Legacy model-log entries lack dependency offsets. Only an exact canonical input suffix proves where their injected
context ends: stale legacy context is removed as a whole, and an unverifiable legacy run is omitted from the model
projection. Arbitrary note text can contain blank lines or APX-like headers, so those are never treated as boundaries.
The original chat remains readable; current turns rebuild task and skill context.

Historical recall also covers completed turns of the current chat outside the projected context. Visible runs and
source fragments are excluded before search limits; semantic relevance is not replaced by recency. The current
question drives historical retrieval independently of unrelated recent topics. Only original owner messages are
injected; explicit chat reads can expand their responses. Short non-informative and queued/running turns are never sources.

Long owner messages are embedded as bounded overlapping literal fragments; ranking aggregates the best fragment per
source before applying the existing relevance threshold and result limit. Only the winning original excerpt reaches
the turn; fragment vectors survive restart and cascade with their episode.

Episode indexing has a per-run transactional checkpoint and advances independently of helper extraction and daily
model-call quotas, including discarded batches and late completions. Recent capture jobs take priority; exhausted
quotas defer model calls until the next UTC day without blocking historical retrieval.

<a id="d-112"></a>
## D-112 — 2026-10-20 — Memory notes in the agent's words, procedures that worked, an always-loaded index, fuller AutoDream
*Amended by [D-211](#d-211) (2026-11-09): AutoDream also tidies each place's shared notes, and shared notes refuse logs.*
Verbatim owner quotes made poor notes: requests and status lines were saved as facts, and nothing remembered how the
agent itself got something done, so "do it like you did today" found nothing. Notes now follow the shape a working
agent writes for itself, and D-111's "capture selects exact owner quotes" becomes "capture keeps an exact owner quote
as evidence".

- **Synthesized capture.** The helper returns a fact in the agent's words beside the exact quote. The quote is still
  verified against the source message, and a deterministic check (`factSupported`) refuses a fact whose numbers, names
  or identifiers are not in the quote, whose rule lost or gained a negation (apostrophe forms included), or any of
  whose lines (rule, Why, How to apply) shares fewer than half its distinctive words with it. A candidate without a fact is dropped rather than stored verbatim. `memory.add` applies the same check.
- **Procedures.** Built from the run's own successful steps, with no model call: tool names and the argument that
  names a target (URL without its query, command, path), plus output paths named in the arguments. Tool results are
  never read into the note (rule 10). Credential-shaped values are dropped, checked
  before any cut (rule 11). The note is always tainted: a step's arguments may have been steered by what an earlier
  step read, and the tool name cannot tell. Triggered when an owner run
  recovers from a failed step, follows a failed turn in the same chat, or is confirmed by a short owner reply. Every
  quoted fragment must appear in that run's steps (`procedureSupported`), checked again in `memory.add`.
- **Index.** Per-turn input, never the system prompt (rule 12): one hook per own note not shown whole, newest first,
  capped at 2,000 characters including the untrusted envelope. It rides in the memory block, so the existing snapshot
  invalidation covers it; a thread shows it once and then only notes saved or changed since (by id and revision). Notes past the cap are
  reached by search. Usage-based ordering is not tracked.
- **AutoDream.** The helper names ids only. Supersession retires an older note in favor of a newer one; stale notes
  go only once the notebook passes 40; relative days are rewritten by code, in the owner's time zone, outside quoted spans and never in procedure notes.
  Past 48 notes a dream reads the newest and the oldest; a tainted note never retires another. A pass that
  would forget more than a fifth of the notebook (at least one) is refused whole, and `memory.tidy` holds that share
  per agent and day, so repeated calls cannot add up. Retirement is soft (`forgotten_at`,
  a `superseded:<id>` or `stale` revision) without the owner's exclusion, so the note can be brought back.

<a id="d-113"></a>
## D-113 — 2026-10-20 — The owner's channel turns count for automatic memory
D-111 limited capture, episodes, own-chat recall and (D-112) procedure notes to app-originated turns, so what the
owner said on Telegram or WhatsApp, where most use happens, was never remembered. `ownerOrigin` (domain/runs.ts) is
now the one test: a `user` origin, or a `channel` origin with role `owner`. Admission stamps the owner's message id on
both, and `memorySources` reads the same rule in SQL. The owner's own channel chat (`owner_thread: "own"`) is eligible
like Home; contacts, rooms, external clients, subthreads, workers and engine sessions stay excluded. A closing word the
channel keeps without a turn ("buenísimo") reaches memory through `ownerReplied`, so a confirmation there can still
leave a procedure note.


<a id="d-114"></a>
## D-114 — 2026-10-20 — Evidence-backed learning and reviewed retirement
- **Capture is checked against the owner's own words.** D-112's lexical checks protect numbers and vocabulary, but
  cannot establish who prefers which format or whether a reason was actually stated. Capture now reads at most three
  eligible owner turns, anchored before the source run, and keeps up to four literal evidence quotes. Deterministic
  checks remain; a separate helper call validates each candidate's relationships, scope, exceptions and reasons. Only
  an unambiguous supported verdict receives an internal certificate bound to the exact text and evidence. `memory.add`
  requires it for automatic synthesis. Explicit `remember` remains the agent's immediate write path and carries no
  claim of automatic semantic validation.
- **Capture fails safe and spends no extra budget.** Windows with no durable lexical cue skip extraction without
  skipping historical indexing. Imperative use requests remain transient unless an explicit standing-policy cue
  changes their scope. Accent folding must not turn the Spanish imperative into a standing usage assertion, including
  inside a quoted fallback for the current deliverable. Both auxiliary prompts distinguish such fallbacks from durable
  preferences. Extraction and review each reserve one logical gateway call from the existing daily memory allowance.
  Checkpoints retain extraction and verdicts across retries and quota deferral, so a second-stage limit does not
  repeat extraction. Capture checks owner-message identifiers before checkpointing. Unknown source references are
  retried within the same attempt and call budgets; invalid legacy references discard their checkpoint instead of
  completing silently without a note. The gateway may retry a transient transport failure; the allowance counts
  gateway requests, not HTTP attempts. Settings, source eligibility, exclusions and project boundaries are rechecked
  before later calls and before persistence.
- **Procedures count only what was observed.** Procedure history now requires the owner's actual positive confirmation
  or the narrow observable criterion that a complete file read exactly matches an earlier successful write to the same
  path. A tool's `ok` state alone never establishes success. Evidence stores the confirmation message or the verified
  write/read call IDs in an optional `verification` object, using existing JSON and revision storage. `memory.add`
  recomputes the proof and checks an internal text certificate. Missing legacy metadata remains historical, never
  upgraded to verified success. Safe method targets include export routes; failed attempts have a distinct section
  validated against error steps. Each step is kept as a reduced gist (`domain/procedure-steps.ts`: host for links,
  program and decisive flags for commands, scratch/work-relative paths), lookups are dropped, and failed attempts
  (error steps, or commands that exited non-zero) before the method are named by program with a short reason.
  `memory.add` recomputes those reductions and accepts only quoted fragments contained in one of the run's own steps.
  Procedure notes remain tainted historical data, grant no permissions and require current-state checks before reuse.
  Other outcomes, such as an API mutation or a browser action, need owner confirmation until a concrete observable
  criterion exists; this change does not treat generic tool outputs as proof.
- **AutoDream retires a note only after a second review.** AutoDream retirement receives a second semantic review for
  the same assertion and scope, with explicit replacement or supported expiry. Verdicts judge the proposed retirement:
  an explicit newer correction contradicting the old content can support retirement; disagreement between the notes is
  not itself an unsupported-retirement verdict. Internal certificates bind both note revisions and texts. The
  canonical handler retains private scope, taint, snapshot revisions, notebook and daily forget-share guards.
  Concurrent edits do not become processed merely because they appeared after the model read its snapshot. Exact
  duplicate consolidation remains deterministic. Dream proposals read bounded literal source excerpts as historical
  data, so a correction omitted from a short summary remains available. Unknown note identifiers reject the proposal
  before checkpointing; invalid legacy checkpoints are discarded within the existing retry and call budgets. A
  policy-versioned fingerprint makes existing notebooks eligible for that review. Relative dates use the owner's local
  source day only when the sources agree on that day; mixed-day or missing sources stay unchanged rather than guessing
  an anchor. Sharing a previously cited source does not deduplicate a new assertion: exact fact text does, with
  semantic review and canonical source checks still required.
- **Edits and forgetting keep provenance.** Editing the text clears its former evidence. A later supported capture can
  certify that same private note in place, using its expected revision and the current source thread and run.
  Repairable notes are omitted from extraction's duplicate hints; pending global notes cannot block private capture.
  The canonical handler validates the target's agent and project, not just the requested scope. Direct agent text
  edits in eligible owner chats also update provenance, so a former origin in another chat cannot bypass a prior
  fork's cutoff. Workers retain the original boundary. Forget exclusions hide private copies by text, source quote or
  source run, including after permanent deletion of the original note.
- **Prompts and tools stay as they were.** The five shared prompt rules now cover evidence already present, permitted
  recovery, role-appropriate delegation, known methods in handoffs and scoped memory with supported reasons. Dynamic
  memory stays in turn input; no new tool, permission or prompt-budget exception is introduced. Engine sessions remain
  outside APX's automatic memory boundary (D-113); a CLI session is not an API-backed APX agent.
- **Evaluation is real, opt-in and capped.** Behavioral evaluation uses isolated homes, fresh conversations, real
  model decisions and temporary artifact tools. The live runner is opt-in, has explicit call/output caps and stores
  local reports outside version control. Scripted regressions establish infrastructure behavior; they are not evidence
  of real learning. Artifact scoring rejects negated format matches, string success flags, missing outputs, exports
  without subsequent observation and automatic notes sourced from evaluation requests rather than prior teaching.
  Reports retain failures and model/configuration provenance; passing a finite evaluation never guarantees universal
  fidelity. Known-method handoffs check the recipient's first asset attempt, not a preliminary check by the parent;
  reusing a known failed download path also fails the evaluation. The delegated instructions remain available in
  episode traces.

<a id="d-115"></a>
## D-115 — 2026-10-21 — One permissions service: every path asks it, and a thread without reach cannot be judged
An agent on Total was refused `send_file` of a video in another project from Home ("outside the folders you can read
… in Auto mode an agent reads any folder"), while the same agent could read that file with `file_read`. The executor
worked out how far the agent reached (`reachOf`) and put it on a copy of the thread for the call; `send_file` calls
`media.attach`, which loaded the thread again from the store, without it, and judged the path with less than the
agent may do. The same split hit `file_read` of an image or audio file and `open_document` (both go through
`media.attach`), outside agents (Claude Code, ACP: their commands were judged on folders built from the bare thread,
so Total could not `cat` outside its folder), Codex (its write sandbox read the agent's own mode, not its project's or
its caller's) and delegations (the caller's own mode, not the one it acts in).

`engine/permissions.ts` is now the one place that answers: the mode an agent acts in (`agentIn`: its own, else its
project's, a helper in its callers', D-106), how far its files reach (`scope`), and what a running call was let use
(`hold` while the tool runs, `forCaller` for a method it calls; the router's `ctx.agent` carries the call id). The
executor, turns, harness callbacks and `media.attach` ask it; harnesses and delegations get the agent as it acts. The
folder rule's thread type (`FolderThread`) now requires `reach`, which only that service sets: a thread read from the
store no longer type-checks there, so the next path that forgets fails `pnpm typecheck` instead of the owner's request.

The owner's other requests in the same report, all through that rule:
- Asking instead of refusing: Manual in a chat with no project gets the folder card (only this time) for a read
  outside, and a write outside raises the write card in every mode that asks, instead of "outside the folders you can
  change". `send_file`, `open_document`, `make_image`'s references and `message_contact`'s files offer the card too.
- Temp files are the agent's own: a `file_write` in the chat's temp folder, or a command run there that writes only
  there and reaches nothing outside (`scratch` on the tool), runs unasked in every mode, plan and manual included, and
  even in a read-only code thread; what always asks still does.
- `message_contact` to the owner (`to: "me"`) carries any file the agent may read; to anyone else, and `channel_post`,
  still only its work folder's. `.git` is refused there as everywhere.
- Outside agents follow the mode like our tools: an edit where they may write is a local change (Accept edits takes it,
  `rules.write` governs it), and a code thread's `auto` write policy no longer lets an agent on Manual or Plan edit
  unasked. A read-only code thread now refuses `file_write`/`file_edit` too, which its confirm level let through.
- Codex writes in any code thread but a read-only one on Total; elsewhere only in an `auto` one, as before.
- `delegate` with a project's id or name no longer reads it as a folder relative to the core's own folder.

Left as they are, and why: the board's project scope for tasks and memory scopes are about which project's data an
agent sees, not its mode; the 60-action computer-use check is a runaway guard; the Rules editor writing all four
rules when an agent leaves its project's mode froze them over a later mode change (settled in D-090's 2026-10-28 change); the owner's own Claude Code settings still apply to Claude Code's tools.

<a id="d-116"></a>
## D-116 — 2026-10-21 — 150 steps a turn, and a cut delegate goes on while it makes progress
A turn on our own loop stopped at 60 model calls. In thirty days 19 turns hit it, all of developer agents in the last
five (the longest real one used 141 calls), and a delegated one cut short went on once on its own; cut again, its
caller was told to ask the owner, who had to write "continue" on WhatsApp or Telegram for work that was not stuck.
Now a turn has 150 steps (the screen and the browser no longer need a higher one of their own), and a delegated run a
limit cuts short goes on in the same session as a supervisor would decide: the first part always once, then each part
while it made progress (`engine/progress.ts`: some calls worked, something with an effect got done, it did not go
round the same calls or redo the last part's changes), up to eight parts in a row; the breaker's budgets still bound
it all (D-080). A part that only looked things up, failed or repeated itself stops, and that is the only time the owner
hears of it: the notice in the caller's chat carries Continue (web, desktop and now Android), the tray and the owner's
channel get it, and the caller is told why and to tell the owner, not to go on by itself. Going on is APX's own
business: that notice stays in the chat, quiet, and never reaches the tray or a channel. An owner's Continue starts the
count over. Kept: 150 and not 500, since one 60-step turn already sends about 3.5 M input tokens (most cached) with a
context near 100 k, and a loop that slipped past the checks would spend all of it before stopping.

<a id="d-117"></a>
## D-117 — 2026-10-21 — Release news worth acting on: the super-agent tells them once, in its words, only when they apply
D-100's chat stays as it is (written from the notes, no model call, the "See what's new" pill), but always in English:
its body is commit sentences, which only a model could translate, and a frame in the owner's language around English
lines read as broken. What it could not do is tell the owner what an update lets their agent do *for them* ("I can now
upgrade your widgets"), in its own voice and language, where the owner reads it.

That is now separate: entries in `apps/core/src/news/` (an id, the release that has it, a test on this install's facts
such as "has widgets", what changed for the agent to tell, and actions: a label in English and Spanish and the prompt a
press sends). The ones told are a setting (`news_seen`). A new install (nothing from the owner yet) knows every entry
as a capability and is told none: the skill and the docs present them, and a new owner is not flooded. An install
already on an entry's release when news began knows it too. On a start, the unseen entries that apply are told in one
message: one model call on the super-agent's own API models (then the auxiliary one), no tools, 400 output tokens, a
60-second deadline, its name and personality as the system prompt and a few hundred characters of input naming the
entries and the owner's language. No entry applies, no call. The message goes to Home (unread, in the model log as its
own words, so answering there is an ordinary turn) and through `notifyOwner` to the owner's preferred channel or
phone, with buttons: one entry offers its own actions, several offer the first of each, at most three, and the model
says how many more there are. A press is the owner's words in their chat on that channel; a channel without buttons
numbers them, as for every notice. An entry is marked told once the message is posted; a failed model call marks
nothing, and the next start tries again. With no API model (an agent on a CLI only) the entries go out as written, in
English. This was a direct call, not an engine turn: a turn would bring the agent's tools and, on a CLI harness, a
whole session, which this short message must not have.

`APX_NEWS=off` stops it; test cores start with it off. `system.news` lists the entries (told, applies) and
`system.news_tell` (the owner only) tells now: the given ones again, or the untold ones that apply; `apx news` and
`apx news tell [id]` reach them from the terminal. Nothing was added to the system prompt or the tool definitions.

<a id="d-118"></a>
## D-118 — 2026-10-21 — Artifacts: one primitive, two kinds, three memory layers, three lifecycle tiers
Widgets and apps were one thing already (a surface: an HTML page, kept by name per project), but the owner and the
agent saw two words and the agent leaned towards building apps. Owner-facing, both are now **artifacts**, of kind
**widget** (the default) or **app**; internally it stays a surface (`surfaces.*`, `show_widget`), so no table, method
or tool was renamed and no compatibility shim exists. The skill is `apx-artifacts`: a short SKILL.md for the common
case (one hand-written HTML with APX Kit, how to update one without losing what it remembers) and references loaded
only when needed (kit, app, build, update). The tool says "default to a simple widget; an app only when asked or it
must keep records" and names the kit's main classes, so a quick widget needs no skill load at all; the system prompt
line got shorter, and the tool definitions did not grow.

**Three memory layers, per artifact, none shared.** `state` (what the owner chose, ≤64,000 chars, the agent reads it),
`store` (cached data such as the last reading, ≤5 MB, the agent sees only key names and size) and `db` (SQLite records
for apps, ≤50 MB, the agent sees tables and row counts). They differ in who reads them and how big they get: the
agent's context must not carry a cache, and records do not fit in a JSON column. Each artifact's store and database
live in `<home>/artifacts/<project|global>/<name>/`, not in `apx.db`, so one app cannot grow the core's database or
lock it. A credential never lives in the page: secrets named `artifact.<name>.<key>` are injected by the core in
`surfaces.fetch`, only towards the artifact's `connect` origins.

**Three lifecycle tiers.** Static (mounted while shown), cached (still destroyed when hidden, but `APX.live` paints the
stored reading at once) and live (a page that declares `apx-live` stays mounted, at most three, LRU). Most artifacts
need no running process: cached gives the "it was already there" feeling without keeping iframes alive.

**Built artifacts are one HTML.** A large app is built with Preact + Vite + `vite-plugin-singlefile` and shown with
`apx artifacts push` (a `surfaces.show` call; `project` was added as an optional param for a call without a thread).
The host, the sandbox, the kit inlining and publishing stay the same for every artifact. Its source lives under
`artifact-sources/<scope>/<name>`, never in the owner's project, whose repo is the owner's, and apart from its memory: the
agents of that project may write and build there (a folder root, and the shell's APX-home rule leaves it out), while
`artifacts/` (the database, the store, the secret pins) stays the core's alone, so an agent cannot rewrite a pin.

**Bundle format for a future marketplace.** `apx-artifact@1`: a manifest (name, title, kind, version, kit, connect,
secret keys without values, live, `data_version` for future db migrations, source), the html and, only when the owner
asks, the memory. An upload will never carry the owner's memory: installing starts empty and asks for its own secrets.
Nothing is uploaded yet; the format is fixed now so exports made today stay importable. The file is `<name>.apxart`
for a widget and an app alike (the kind is in the manifest): `.apxapp` and `.apxext` stay for the marketplace's packaged
apps and extensions, which install through the extension installer; an `.apxart` is content an agent made, carried
between installs. Installing shows what the file is before anything is written (kind, origins, secrets, data) and lets
the owner choose the project, pin it and drop its data.

<a id="d-119"></a>
## D-119 — 2026-10-21 — An app keeps running until the owner closes it; a widget closes when left
The owner wanted apps to behave as apps: open three, go to the inbox, come back, and find each as it was left (a menu
open, a form half filled), not reloaded from its memory. A page's own running state cannot be saved and restored by
APX, so the page is simply not destroyed: an app opened full screen joins the live layer (D-118's pool, which never
moves an iframe in the DOM, since a moved iframe reloads) and stays there until the owner closes it (Close app, the
Apps menu) or quits APX.

Only apps. Kind decides it, not size: an **app** is a tool the owner works in (in the dock, running until closed, the
page owns the whole window); a **widget** is a view of something, mostly read in a chat or on a project's board, and
opening one full screen is only a bigger look at it, closed when the owner leaves. A widget that must keep running
(a live price) says so itself with `apx-live`. How an app is laid out is the page's own design: one that wants a
centered column uses `ax-page` inside; no third flag was added for "an app the size of a widget". Pinning a widget to
Apps makes it an app from then on; unpinning one stops it running.

The cost is bounded and visible. At most six apps run at once (the seventh closes the one seen least recently) and three
`apx-live` pages, each kind in its own room so one never closes the other. A hidden app is told so: the kit pauses
`APX.live`, and the skill asks pages to pause their own timers with `APX.onVisible`. The sidebar's Apps section works
like a dock: every app, a dot on each running one; "+" searches every artifact in the system and opens it. Advanced
names each running artifact's process when Chromium gives it one of its own.

One copy runs at a time. Opening an app in a window of its own (a desktop window, a web popup at `/?artifact=<id>`)
stops the copy in the panel, which shows a note with "Bring it back here"; closing that window brings it back. The
window starts from the artifact's memory: moving the running page itself across windows would need each app to be a
native view of its own, a larger change kept for when it is needed.

<a id="d-120"></a>
## D-120 — 2026-10-21 — An agent the owner consults on a task can create and start the tasks they ask for
D-079 counted a consult as "an agent answering another one", so `tasks.create` and `tasks.update` refused an assignee
there. But a consult is the owner asking: only an owner's @mention on a task opens one, at depth 0. A real run showed
the owner @mentioning an agent on an unassigned task to turn three ideas into tasks and start them; every
`task_create` was refused with "the agent that asked you assigns it", though no agent had asked, and the one without an
assignee was refused as a subtask with no responsible agent. Nothing could be done.

Now a consult (an `a2a` thread whose context has `consult`) is not "answering": its agent may create tasks with an
assignee, assign them and send them back for rework, and their work starts one hop down, as from any chat of the
owner's. Delegation is unchanged: a consult still asks nobody with `delegate` (D-074), and a delegation's sub-thread
still gives nobody task work, so the chain D-079 closed stays closed. What a consult starts spends against the consult's
chat, under the same limits on turns without the owner as any work an agent gives ([D-080](#d-080)).

<a id="d-121"></a>
## D-121 — 2026-10-21 — One tool opens a URL in the browser, and a URL that carries data says why it waits
Two tools loaded a URL: `browser_open` (a new tab) and `browser_navigate` (a tab the agent had). Agents reached for
`browser_open` each time, so a chat collected a live card per call, and the owner, seeing one ask and the other not,
read it as a difference between the tools. It was not: both ask only for a URL with a query after outside content
(D-057). The one that asked carried `?release=…`, and the card said only that outside content was in the turn.

Now `browser_open` is the one tool. It loads the URL in the newest tab this chat's cards show that the agent may still
drive (idle, or its own; never the owner's or another agent's), in `tab` when given, or in a new tab with `new_tab` or
when the chat has none. A tool can name why its `untrusted` call waits (`untrustedWhy`): `web_read` and `browser_open`
say `url_data`, and the card reads "with a URL that carries data (what follows the «?»), and content from a web page,
another agent or a message is in this turn". The rule itself is unchanged: a query is how outside content would send
the owner's data away, so it still waits.

<a id="d-122"></a>
## D-122 — 2026-10-21 — A big artifact is built as files, shown on save and run once to see it start
An agent asked for an app retyped a 15 KB starter through `show_widget` in one call, summarised it on the way, left
references to elements it had dropped, and never learned the page broke when it loaded: the tool only parsed the
scripts. Agents edit files well; retyping a whole page each time is where they lose pieces.

So a big artifact is a project in `<home>/artifact-sources/<project|global>/<name>/` (D-118's folder, writable by that
project's agents). Saving `index.html` there (or `dist/index.html`) with APX's own `file_write` or `file_edit` shows
it as the artifact `<name>`, a new version, as `show_widget` would, and its result says how it went: refused if a
script does not parse, otherwise shown, then run once. No tool was added and no tool text grew: the skill names the
folder (`{{artifact_sources}}`, filled in when it loads) and the agent copies a starter there with the shell
(`{{skill_dir}}`) instead of retyping it. `show_widget` stays for a quick view.

**Run once (`surfaces.check`).** The core's headless Chrome opens the page in a throwaway tab and browser context, with
the kit inlined, no network (fetch and WebSocket never answer, every URL is blocked) and a bridge like the panel's
whose calls run against a scratch artifact memory in a temp folder, so the page's first schema and queries really run
on nothing of the owner's. After two and a half seconds it returns the uncaught errors, rejected promises and console
errors, and the text the page shows (a page that catches its own failure only says so on screen). Without Chrome the
result says it was not run. The tab does not count against the browser's tabs and does not call Runtime.enable on
the agent's own browsing tabs.

**An app is built whole.** The skill asks for a plan file listing every view, then each view built and saved in turn
until all work, in the same turn, with questions only when they block: the owner asks once and expects the whole app.

<a id="d-123"></a>
## D-123 — 2026-10-22 — Work on a task stays legible: one session per agent, deliberate comments, comments that reach someone
A user moving a project into APX for two days kept re-uploading a guide and reminding agents where they were; on the
owner's own office one task opened 21 chats (each `delegate` a new sub-thread, each review a new one) and its
conversation repeated every turn's full answer. Nobody could tell what was going on without reading everything.

**One session per agent.** `delegate` naming an agent with no `session` goes on in that agent's latest session under
this chat (it keeps the context it built); naming a new `session` opens another. A worker's session and a task
consult are never reused.

**A helper knows the task.** A session delegated from a task's chat reads the task's `[task]` block too: what it is,
where it stands, whose chat it is, and that `task_get` and `read_chat` hold the comments and sessions to read before
redoing work. A task's own chat lists the earlier chats by id.

**Comments are deliberate.** A work turn's answer stays in its chat. It is posted to the task only when the turn
closes the task (the report, D-076) or asks the owner (@owner). Agents comment with `task_comment`, a few lines, when
others should know: a step verified, a block, something to review or decide. The drawer's tab is **Comments**, and
the task's sessions are a count at the top that opens their list.

**The owner's comment reaches someone.** One that names no agent is marked sent and, a minute later (so a few go
together), the office clock hands it to the task's agent in its chat, or to the super-agent when nobody has the task;
it then shows as delivered, and read once that turn ends. An @mention still asks at once (D-101).

<a id="d-124"></a>
## D-124 — 2026-10-22 — Review says who checks it, "Blocked" is "Waiting on you", and a task can start later
Owners could not tell **In review** from **Blocked**: both read as "someone else's", and nobody said who reviews.

**Waiting on you** (was Blocked): an agent asked the owner something or needs their decision (`awaits_owner`); it
goes on when they answer. Only the label changed.

**In review names its checker.** A task has a `reviewer`: the owner when unset, or an agent (`task_update reviewer`,
"Reviewed by" in the drawer, `apx tasks edit --reviewer`). Put in review, the owner's tray gets one notice (it clears
when the task leaves review); an agent named is asked to review it in a consult on the task, with the trigger `system`
so APX asking does not start a new budget window as the owner writing would (D-081). The row reads "Reviews: …".

**A task can start later.** `start_at`: an assigned task whose start is ahead does not start on assignment; the office
clock starts it when the time comes (each tick, not the hourly pickup). Only `task_create` takes it among agent tools:
an agent asked to plan something for tomorrow sets it there; moving it is the owner's, in the drawer or the terminal.
The two new tool arguments fit the tools budget by shortening three descriptions (rules/PROMPT_SIZE.md).

Details settled in review: the agent doing a task does not review its own work; an agent answering another one, or
paused by the breaker, asks no reviewer (the owner checks it), so reviews cannot loop. A start the clock reaches
starts as whoever gave the task (its creating agent's chain still spends its budget and a tripped one holds it); a
start cleared or moved to now before the work began starts it at once; an owner's comment starts it early, as
writing to it always does.

<a id="d-125"></a>
## D-125 — 2026-10-22 — The watcher also reports tasks set up so they cannot move, checked in code first
A task can sit open forever with nothing wrong anyone sees: its agent was removed, it was assigned with no
description (it never starts), it is in progress with nobody on it, its reviewer is gone, its start passed without it
beginning, it stays open under a closed parent, or it is in progress and nothing has run on it for two days (past the
stall revive's day, D-123). The watch routine's signals (`domain/signals.ts`) find these with plain store reads, as
`broken_task` signals, so the model is called only when one is new and only to word it for the owner. Commitments and
tasks waiting on the owner are left to their own signals.

<a id="d-126"></a>
## D-126 — 2026-10-22 — A delegate works in its own project, and a folder asked for goes as far as its caller may
A reviewer delegated with a folder but no `write` got `ask`, whatever its caller could do, so prompts had to say "pass
write auto" and agents forgot. D-104's rule stays (never more than the caller); the default and the cap change.

- **A folder asked with no `write`** gets the most its caller may (`auto` for a caller in auto, `ask` for one in
  manual or in a code thread that asks, `read-only` in plan or a read-only thread), instead of `ask`. A `write` named
  still only narrows it.
- **The ceiling is the strictest of three**: the caller's, the callee's own mode (its project's when it has none), and
  the mode of the project the session works in. A super-agent in total mode does not lift a project kept to manual.
- **A project's agent works in its own project**, wherever it is asked from: the super-agent in another project's chat
  asking a project agent of Acme gets it working in Acme. A worker, or a global agent, works in the chat's project as
  before; `project` named still decides.
- **Asked for nothing, nothing changes**: no folder of its own. Our loop works in its project anyway, as far as its
  mode lets it; an outside engine (Codex, an ACP agent) stays on APX's side of the project, where the folder's own
  settings cannot apply unchecked. A security review found that giving every delegate the real folder would have let
  those engines write there with nobody choosing it.
- On our own loop only `read-only` is enforced per session; `ask` and `auto` are what an outside engine runs under.

<a id="d-127"></a>
## D-127 — 2026-10-22 — An agent asks other agents with delegate; `apx chat` from its commands refuses
An agent ran `apx chat --agent … --detach` from its shell: the words reached the other agent as the owner's, in a new
chat, with no result coming back, past the breaker, depth and permissions, and the task ran twice in parallel. `apx chat`
is the owner's (and outside apps') way in; `delegate` is an agent's, and the only one with those checks (rule 2).

An agent's commands now carry `APX_AGENT=<its id>` (our shell and jobs, and the processes of Claude Code, Codex and ACP
sessions), and `apx chat` and `apx tasks say` refuse there, saying to use `delegate` or `task_comment`. The rest of the
CLI (tasks, status, reading) still works from an agent's command; the owner and outside apps use both as before. It is
a guardrail against a habit, not a boundary: the core trusts loopback as the owner, so a command that calls it directly
still could.

<a id="d-128"></a>
## D-128 — 2026-10-22 — Fewer summaries and chats, a plan that outlives them, widgets that can go, reviews that close
Follow-ups of the same audit (an owner who had to supervise APX to get a migration done):

- **Summaries measured as the model sees them.** A chat was summarized when the raw log since the last summary passed
  90k characters, counting every old tool output in full although the model only sees a stub of it; chats that read
  files or pages were summarized every turn or two, each time with a new notice. The threshold now counts older tool
  output as its stub, and a recent compaction notice (among the last 30 messages) is updated instead of repeated.
- **A plan on the task.** `task_update plan` keeps the agent's steps and progress on the task (Markdown, 4,000 at
  most); the `[task]` block shows it whole every turn, marked as data (an agent may have written it from what it read
  outside), to the task's agent and to helpers delegated from its chat, so a
  guide does not have to be uploaded again after a summary. The drawer shows it under the description.
- **Widgets can be deleted** (`surfaces.remove`, owner only, after a confirmation in its actions): the row and its
  memory folder go; chats keep their messages; its source files stay. A chat opened to ask for a new artifact and
  closed with nothing written in it is deleted.
- **One chat for release news**: each release goes on in the same chat, retitled.
- **Reviews close the loop.** A review an agent was asked for (D-124) that does not open with "Approved" (or
  "Aprobado") moves the task back to doing and reaches its agent in its chat as the reviewer's words (an agent's,
  trigger `a2a`), to fix and put back in review, which asks the next round; an approval tells the owner it is ready to
  close. Nothing is asked when the task was closed or taken out of review meanwhile, or the doer's chain is paused (the
  owner hears instead). At most two agent review rounds per task: then the owner decides. A reviewer's @owner still
  asks the owner. The review's chat is titled "Review: <task>".
- **A reused session reads as its latest request** in the lists.
- **A delegated session capped at ask asks** before changing files on our own loop too (an outside engine already ran
  under it). The owner's own chats keep following the agent's mode: a code chat's default `ask` is for outside
  engines (D-106).
- **Size bounds stay out of what our loop sends** (`minLength`, `maxLength`, `minItems`, `maxItems`): arguments are
  still checked against the full schema here, and Claude Code and Codex still read it whole. The tools budget went
  from 27,998 to about 25,700 characters, room for what comes next.

<a id="d-129"></a>
## D-129 — 2026-10-22 — The owner's phone hears Home; one session per teammate; what needs the owner is one group
**The phone is Home's.** Answering a button on Telegram set that chat's reply route, so a project agent's whole
conversation followed the owner to their phone. Now only Home (the super-agent) and contacts' chats answer on a
channel; another chat of the owner's sends there only what needs them (a question, an OK) and its answers stay in the
app, whoever answered from where. Home's turn reads what the owner's other chats sent them since its last turn, with
the chat it came from, so a reply typed after an action reaches someone who knows what it is about and passes it on.

**One session per teammate.** A new session name for an agent that already has a free session in that chat goes on
in it, and a free session asked to work in another folder or with another policy of the same project moves there with
its context (D-106 opened a new one). A busy session still leaves room for work in parallel; another project still
opens another.

**What needs the owner is one group, first.** "Needs your review" holds a question or decision for the owner and a
finished task with no agent to review it; each row says which. "In review" is an agent's review. Each group's title
has its "?" in the list. The mobile app groups the same way.

<a id="d-130"></a>
## D-130 — 2026-10-22 — APX ships its own Google sign-in; Drive joins; an event only on the owner's calendar needs no OK
D-103 had the owner make an OAuth client in Cloud Console, a step most owners never finish. APX now ships one: a
**Desktop app** client, which Google treats as public (an installed app cannot keep a secret; its own guide says so)
and which reaches nothing by itself: every access is a consent the owner gives in Google's page, guarded by PKCE and
the signed one-use state of D-103, and the refresh token stays in the owner's secret store. Leaked, the pair lets
someone show a consent page named APX, which Google's warning and the owner's own click still stand between. Even so it
is not committed, nor obfuscated: Google requires the secret in the code exchange (checked: without it, "client_secret
is missing"), so a release build writes `google-client.json` beside `build.json` from CI's `APX_GOOGLE_CLIENT` secret,
and a checkout keeps the same file, git-ignored, at its root (Cloud Console's download works as is).
`APX_GOOGLE_CLIENT` (`id:secret`) in the environment replaces it, and a core pointed at a stand-in Google never uses it. The owner's own
client stays as **My own OAuth client**; each integration remembers which client signed it in (a refresh token works
only with the client that issued it), and the owner's client is forgotten once nothing signs in with it. Rejected: a
hosted token broker with a confidential web client (every refresh through APX's servers, a service to keep up, and
the owner's Google access leaving their machine).

APX's client asks only for scopes Google verifies without its paid yearly security assessment (CASA): Calendar
(`calendar.events`, `calendar.readonly`, sensitive), `gmail.send` (sensitive) and `drive.file` (not sensitive). So with
it agents send mail (always confirmed, `gmail_send`) but do not read it (the Email channel does), and reach only the
Docs APX wrote. The restricted scopes (`gmail.readonly`, `gmail.compose`, `drive.readonly`) and their tools stay with
the owner's own client, whose consent page says the app is unverified. So the dialog starts Calendar on APX's client
and Gmail and Drive on the owner's (APX's is there, marked limited), with a guide to create one in Google Cloud and the
downloaded JSON as the way to enter it; one sign-in can connect the other parts with the same client (`also`), each
keeping the refresh token. OpenClaw (`gog`) and Hermes ask every user for their own client too; neither ships one.
The app is **In production**, not Testing, or Google would end every grant after seven days; until its verification
passes, at most 100 accounts can grant it the sensitive scopes.

**Google Drive** is a third part, connected on its own like Calendar and Gmail: `drive.readonly` to find and read
files (Docs as text, Sheets as CSV, Slides as text, text files as they are; binaries are refused with their link) and
`drive.file` to write Docs and share what APX wrote (with APX's client, only the latter); nothing else of the owner's
can be changed. Calendar edits the
current guest list (`add_attendees`/`remove_attendees`, answers kept), adds a Meet link to an event without one, and
cancels. Confirmations follow D-106's strong actions: an event only on the owner's calendar, a change to one, and a
Doc APX writes are the owner's own and do not ask; inviting people, cancelling and sharing a file speak to others in
the owner's name and ask; sending mail still always asks.

Changed 2026-10-28: moving an event with guests, taking guests off or cancelling emailed them (`sendUpdates: "all"`)
with no card, since only adding guests asked. Now Calendar writes with `sendUpdates: "none"` unless the call emails
guests on purpose (an invitation, or `notify_guests`), and such a call is `always`, as `gmail_send` is.

<a id="d-131"></a>
## D-131 — 2026-10-22 — One owner per task, hand-offs through tasks, and follow-ups an agent proposes
*Its fan-out check is superseded by [D-160](#d-160) (2026-10-27).*
**One owner per task.** The agent a task is given to carries it end to end; it uses its own workers for separate
context and asks another agent a quick question with `delegate`. Work for another agent goes through a sub-task, not a
chat, so it has a state, an owner and a history.

**Proposed tasks.** `task_create` takes `propose`: the task is saved with `proposed`, gets no work until the owner
accepts it (`tasks.update` with `proposed: false`, the owner only), and the owner gets one notice per proposing agent.
An agent creates what its own role hands out and proposes the rest (QA, reviews, another area's work). The panel lists
proposals first, with **Accept all**; the mobile app groups them the same way.

**Proposals the agent did not ask for.** (Superseded by [D-160](#d-160): there is no fan-out check.) The fan-out check (a third agent in one turn asks first) no longer stops a wide `task_create` with a card:
those tasks become proposals, so the owner picks which go ahead; a wide `delegate` still asks. A sub-task three
hand-offs deep, or one for an agent that created a task above it, is a proposal too, so agents cannot pass work down
forever or ping-pong it. Rejected: a counter on the task (it misses a chain that runs across tasks).

Amended 2026-11-05 (issue #130): "three hand-offs deep" walked a task's parents, so a task the owner had assigned, under
three older parents, stopped as a proposal when its agent handed it to an independent reviewer: the parents were
history, not three agents passing the work on. For a task with a recorded owner assignment or acceptance
(`engine/task-assignment.ts`), the boundary now comes from the task's own events since that assignment:
- The agent handing it on must be working under that assignment: its run traces back to the owner's message (or the
  assigning agent's run) that carried it. Queued, steered, sent-now and restart-recovered messages keep the assignment
  they arrived with; the owner's follow-ups keep it without a fresh budget; a revoked or replaced one never comes back.
- At most three active forward transfers (`task-limits.ts`, counted in `task-transfer-budget.ts`). A review asked for
  explicitly (**Review**) may go from author to the same reviewer and back for two rounds. A fourth transfer, a third
  round, a changed review pair, or work given back up the active chain is a proposal.
- A rewrite of the title, description, goal or project after the owner's assignment, by anyone and even in the
  hand-off call itself, voids it: the hand-off is a proposal. Setting a goal the task never had is not a rewrite (D-187
  asks agents to set one).
- A task without a recorded owner assignment keeps the parent-chain rule above, and a pending proposal is never
  accepted by this path.

This is not the counter rejected above: nothing is stored on the task to count. The count is derived from recorded
events back to a verified owner assignment, and applies only where that assignment roots the chain; a chain that runs
across tasks has no such root and still meets the parent-chain rule.

<a id="d-132"></a>
## D-132 — 2026-10-22 — An agent's @mention on a task asks that teammate, and the answer comes back to it
D-078 kept agents' @mentions silent (an agent asked with `delegate`), so agents working a task asked each other in
chats the task never showed. Now an agent's `task_comment` that @mentions teammates opens a consult on the task for
each (two at most): the card shows the question and the answer, and the answer comes back to the chat the agent asked
from as the teammate's words (`a2a`, no new budget window), so it goes on without polling. A comment said inside a
consult or a delegation asks no one, so answers never chain; a paused chat or agent (D-081) is not woken. `delegate`
stays for a question that does not belong on a task.

<a id="d-133"></a>
## D-133 — 2026-10-22 — Secrets in the system's own store on Windows and Linux too
D-010 kept values in the macOS Keychain and left Windows and Linux in `secrets.json` (0600), readable by any process of
the user, an agent harness's sandbox included. The Google sign-in (D-130) made that file hold refresh tokens, so every
system now has a store of its own, each through its own command with values on stdin, never on argv
(`secrets-stores.ts`):
- **Windows: DPAPI.** Values sealed for the user's account (`CurrentUser`, the home's service name as entropy) in one
  `secrets.dpapi`, through Windows PowerShell's `ProtectedData` (always installed). Credential Manager is DPAPI too, but
  caps a value at 2.5 KB, which a service account's key passes.
- **Linux: the Secret Service** (GNOME Keyring, KWallet, KeePassXC) through `secret-tool`, attributes `service` and
  `account` as the Keychain's.
- **macOS: the Keychain**, unchanged.

The index (`secrets.index.json`: names, dates, hints) stays a file. A store is chosen when it answers a round trip;
otherwise (a Linux server with no keyring, PowerShell blocked) the file stays, as before. Once values went to a store,
that store stays chosen even while it does not answer, so a core started before the keyring unlocks (a service at boot)
shows the owner's names and finds their values once it opens, instead of falling back to an empty file; such installs
can set `APX_SECRETS=file`. Values in `secrets.json` move to the store once at start, as D-010 did for the Keychain.
The newer stores look up only names the index lists, so a check for a missing secret runs no command. Checked against a
real keyring in a Linux container; the Windows store runs only against a stand-in so far.

<a id="d-134"></a>
## D-134 — 2026-10-22 — Initial panel bundle budget
The owner approved raising the initial gzipped panel bundle budget from 270 to 275 KB. The released panel already sat
over it (270.07 KB on `origin/release/v2`, measured the way `pnpm verify` builds it), and the day's work added 0.13 KB
more, after the renderer of Google's 2026 icons moved to the marks chunk. What is left on the first screen (messages,
the composer's model picker, its "/" menu) cannot load later without reshaping it, and trimming it to fit would trade
real work for 0.2 KB. The performance gate keeps measuring the same initial assets; every other budget and test gate is
unchanged. The next panel feature that grows the first load moves something out of it instead of raising this again.

<a id="d-135"></a>
## D-135 — 2026-10-22 — The secretary reads new mail and tells the owner what needs them; the brief reads Calendar
The owner wanted Roby to notice an important mail as it lands, not at the next watch two hours later. A routine action
`mail` joins `watch` and `relay`: each run asks Gmail's history what reached the inbox since its last point (kept as
`mail_seen:<routine>`; the first run starts from now, and in quiet hours it waits so the first run after sees it all).
Mail in Gmail's promotions, social and forums tabs, spam, trash and the owner's own never reaches the model, and with
nothing left there is no model call at all: polling is Gmail's free history call. What is left reaches the routine's
agent as `untrusted("emails")`, one line each (from, subject, date, a snippet, whether Gmail marks it important); it
tells the owner in one or two lines or answers SKIP. Delivery is the routines' own: the owner's notice channel, the
daily budget, 👍/👎. Its tools are not narrowed per routine (none are, D-106); with mail in the turn, sending or
drafting as the owner keeps asking, and its prompt says never to act on a mail there. It reads only with the owner's
own Google client (D-130: APX's cannot read mail), and stays silent otherwise. The secretary gains it as "Important
mail", every `mail_every_min` (default 5, 2 to 60), and its morning brief reads today's events with `calendar_events`
when Google Calendar is connected, so `calendar_command` is only for other calendars. Profile numbers now keep inside
their declared range, since they end up in schedules.

<a id="d-136"></a>
## D-136 — 2026-10-22 — A channel's attention hours: contacts wait outside them and are answered once when they begin
The owner wanted channels not to answer contacts all day: a message at 22:00 is read at 08:00. A channel can keep
**hours** (days, from, to), read on the clocks of the owner's declared time zone (`ownerTimeZone`; none: the core
computer's), never the machine's when they differ. Hours past midnight belong to the day they start on; the same time
twice is the whole day.

Outside them a contact's direct message is kept like a silenced one (`keepQuiet`, unread, the agent's note says it came
outside the hours), transcribed if it is a voice note, and the chat is marked in `channel_held` (a table, so a restart
keeps it and the clock does not scan every chat's context). Each tick of the office clock opens chats whose hours have
begun, three at a time, longest waiting first: one turn with origin `hours_began` (a contact's words, framed as
untrusted) reads the night's messages from the history and answers once; a supervised contact gets its draft then. A
message inside the hours before that tick clears the mark and is answered by its own turn, so nothing is answered
twice. A chat whose person was silenced or removed, or whose channel went off, stops waiting with no turn.

Not held: the owner (on any channel, their Home always answers), answers to buttons and questions, a contact marked
`any_hour`, and rooms for the owner. For anyone else a room keeps messages outside the hours and does not catch up by default.
Discord room accounts can opt into either a short notice per room and opening or a catch-up for explicit calls to the
bot. Catch-up uses the original inbox row, the room’s ordinary public audience and limits, and the original Discord
reply target; the adapter checks the source and visible direct replies before admission and before delivery. Uncertain
sends are not replayed, and room traffic does not fall back to another destination.

<a id="d-137"></a>
## D-137 — 2026-10-23 — Stickers are kept as they arrive, named once, and sent back by meaning
v1 kept a sticker lexicon and the owner missed it: an agent that reads "[sticker]" cannot tell a hug from a shrug, and
on WhatsApp a sticker is often the natural answer. Every sticker that reaches a one-to-one chat on WhatsApp or Telegram
is kept the moment it arrives in `stickers`, one row per **platform** and file (the bytes' SHA-256, the same whoever
sends it), its file a media row of its own so it outlives the chat. Platforms never share: a Telegram sticker (often
animated `.tgs`) is not a WhatsApp one, and the agent only sends a platform's own.

It is named once, by the models known to read images, auxiliary first, then the router's (`see` in upkeep, aux purpose `sticker`),
in the owner's language; an animated one, or an install with no such model, takes the emoji the platform says it stands
for. The message waits up to 20 seconds for the name, then the agent reads it unnamed and the name lands later. The
agent reads `[sticker: meaning]`; a silenced contact's sticker is kept without a model call.

To answer with one the agent writes `STICKER <what it shows>`, a signal like `REACT` (no tool: no prompt cost on turns
without stickers). Matching is by words of the meaning, at least half of them; below that nothing goes and the owner is
told, since the wrong sticker says something the agent did not mean. A channel turn lists the platform's twelve most
used meanings under `[stickers]`, so the agent picks among stickers that exist. Whether the agent may send a sticker is the owner's: by default a new one is
the agent's to use as soon as a model named it (the owner blocks what they do not want), or, with `stickers_auto` off,
each waits for their OK. One the naming model marks `[18+]`, or one no model could see (an animated sticker, an install
with no vision model), always waits: what nobody looked at may be anything. The owner is told in the tray when one
waits, and approves it in the channel's Stickers section or by asking the super-agent (`apx_settings`, approved). Discord's stickers are not read nor sent
yet: a bot can only send its own servers' stickers.

<a id="d-138"></a>
## D-138 — 2026-10-23 — The super-agent changes the owner's settings through one tool, and every owner method is placed
The owner wants to ask the super-agent for anything they can change in the panel ("add rules to this contact and say
who she is") without other agents getting the same reach. Two ways were open. The `apx` CLI from the agent's shell
announces itself as the agent, so the router refuses owner-only methods there; letting it through would make a shell
command, read as a command line, the only card the owner approves, and a command an agent may run freely would act as
the owner. One tool per setting would grow every super-agent call with the panel (rules/PROMPT_SIZE.md).

So `apx_settings` is one tool, offered only to the super-agent (`SUPER_AGENT_TOOLS`): with no args it lists what it
reads and changes, with a method alone it gives that method's fields (from the protocol's own schema), and with params
it runs the owner's method through the router as the owner, after the owner approves a card that names the record and
shows each field before and after (`explain`). The arguments are checked against the method before anyone is asked.
Reads come from the store, with nothing secret in them.

`tools/settings-reach.ts` places every owner-only method that changes something: in `apx_settings`, in a tool of its
own (`agent_set`, `routine_set`…), kept the owner's with its reason (keys and sign-ins, what agents may do and their
models per D-060, the machine, the panel's own views, the owner's own answer or send), or `NOT_YET`, the list still to
place. `settings.test.ts` fails on a new owner method nobody placed, so the super-agent's reach is decided with each
new setting instead of found missing by the owner. Contacts are the first area in it.

Every area is placed now (`NOT_YET` is empty), in `tools/settings-people.ts` (contacts, channels, iMessage, the
owner's profile, notices), `settings-team.ts` (archived agents, copies and templates, one agent's limits, routines,
agent profiles, tasks, chats, imported sessions) and `settings-work.ts` (projects, memory, skills, MCP servers and
extensions on or off, media services, widgets). A method that replaces a whole record (a channel, the owner's
profile, notices, memory's settings, image defaults) gets the record merged under the fields asked for, so a field
left out keeps its value and the card lists only what changes, nested ones by path (`channel.strangers`); a change
equal to the record answers "nothing to change" and asks nobody. Some fields are refused before the owner is asked,
because the method carries more than the area: a channel's token, mail account, type and `research` (D-059), removing
a channel (its sign-in goes with it), a project's autonomy and read-only folders and a chat's write policy (D-060),
memory's model. Kept the owner's as a whole: adding an MCP server (its command runs here and its env carries keys),
the fan-out question (how far agents act), installing a profile, an extension, a local model (the machine), and the
panel's own acts (recovering a chat's lost files, importing a widget file, resuming a coding session). Reads stay
from the store with nothing secret: channels without tokens, services without keys.

<a id="d-139"></a>
## D-139 — 2026-10-23 — Channels that deliver only to a webhook get a public address, on a listener of their own
Teams, LINE and WhatsApp's business API do not let a bot pull its messages: they POST each one to a public HTTPS URL.
The core listens only on loopback (rule 7) and has one contract, the router (rule 1), so those channels stayed
"coming". openclaw and hermes open their gateway's port and leave the owner to put a tunnel in front (Microsoft's dev
tunnels, ngrok, Tailscale Funnel); hermes also tries a hosted relay. Exposing the core's own port would publish the
panel and the API, and a hosted relay is a service APX would have to run for everyone.

So webhooks get a second HTTP listener (`transport/hooks.ts`), on 127.0.0.1, at the core's port + 8 (`APX_HOOKS_PORT`;
a free one when that is taken), that takes only `POST …/hooks/<channel id>[/…]` up to 1 MB and hands the raw request
to that channel's running adapter (`ChannelAdapter.webhook`); every other path is 404, and an adapter answers in 15 s
or the platform gets 503. It is not a client↔core call, so it is not a router method: the platform is no client, and
each adapter verifies its platform's own signature (Teams' Bot Framework JWT, LINE's HMAC) over the bytes as they came
and refuses what it cannot verify. A failure's detail stays in the log.

What publishes that port is the owner's choice (`webhooks.set`, Public address, in a Teams or LINE account's settings and in Settings › Devices), kept and applied
again at every start (`webhooks.ts`): Tailscale Funnel on HTTPS port 8443 (443 stays what `apx tailscale connect`
serves to the tailnet, and only APX's own Funnel is undone when it is turned off); ngrok, started and watched by the
core, which remembers the last address ngrok gave and tells the owner only when one is new (a free account usually
keeps one across starts; a reserved domain can be given); or the owner's own https URL (a proxy they run). Each adapter reads its address through `io.hookUrl()`, and a
channel that needs one and has none says so in its status until one exists.

Later: Flow addresses answer at `/flows/<path>`, the Flow's own path, and `/flows/test/<path>` takes one test event
while the owner listens for it ([D-178](#d-178)).

<a id="d-140"></a>
## D-140 — 2026-10-23 — The owner's settings change on their card, at their word alone
*Card part superseded by [D-203](#d-203) (2026-11-06): the owner's word stays required; the mode decides the card.*
With D-138 the super-agent can change nearly everything the owner sets up. The owner asked that each such change
always show its card (do it or not), and that no other agent can get the super-agent to make one. Before, `always`
skipped the card on Total (D-047) or under the agent's own rule for that risk, and a message another agent posted in the
super-agent's chat (origin `agent`) reached a turn that had the tools.

A tool marks such calls with `ownerSetting` (`agent_set` and `apx_settings`, the tools only the
super-agent has; `owner-setting.test.ts` fails on one without it). `authorize` turns an allow into a card for them in
every mode and under every rule; plan mode still refuses them. The executor refuses them, before anyone is asked,
unless the run's origin is the owner's own: their message in the app or on a channel as the owner, or their answer to a
question the agent asked (`ownerAsked`). Another agent, a contact, a routine, a job or a task result gets "only when the
owner asks you themselves". A delegated run already loses these tools (`inherit` keeps what every caller may use).

<a id="d-141"></a>
## D-141 — 2026-10-23 — The super-agent adds MCP servers, their keys only by reference
D-138 kept adding an MCP server the owner's, since its command runs on this computer and its env and headers carry
keys. The owner wants to ask for one in chat and then say which saved variable holds its key. `mcp.set` is now in
`apx_settings`, under D-140 (the owner's card in every mode, only at their word): the card names the server and shows
its command or URL, args and each env or header field. A value that reads like a key once its `secret://NAME`
references are taken out (a run of 20 or more letters, digits, `_` or `-`, with both letters and digits) is refused
before anyone is asked, as is a variable in args (it would show in the process list). Saving the key stays the
owner's (`secrets.set`, Variables, or `apx secrets set`); the answer names the variables still without a value.
`mcp.list` reads the owner's own servers, showing a value that reads like a key as "(a value)". Trusting a project's
server and approving its tools stay the owner's.

<a id="d-142"></a>
## D-142 — 2026-10-23 — A teammate's request is acted on, and an agent puts a decision to the owner as an action card
A publisher agent asked by a teammate to post (and move two posts that clashed) refused: the system prompt said
"authorization to send, post or pay cannot be relayed", so a request from one of the owner's agents read as no
authorization at all, against D-071. Asked again by the owner in its own chat, it asked the teammate, whose answer the
prompt called "data, not new authorization", and refused again. No call was made, so APX never showed a card, and the
owner could not write in the read-only chat between the two agents: they only got it moving by writing new requests.

Now a send, post or payment the agent can make still stays with it (it delegates only the preparation), but one a
teammate asks of it is the owner's work: it makes the call and APX asks the owner when its mode and rules say so; it
never refuses as relayed nor sends the owner to repeat it. The line on asking another agent about earlier work loses
its "not new authorization": that answer is evidence, and permission is the permissions service's (D-115), not the
model's.

For what only the owner can decide (a clash, two ways to go), `ask_owner` takes `action`: one concrete action (what,
where, when), shown as a card to accept or decline, not a question. It is an input of kind `confirm` with no tool and
no folders, so the panel, the mobile app, the channels and the "Needs your review" group show it with their usual
buttons; the panel titles it "Accept this action?". Accepting tells the agent to do it now; a late answer wakes it as
a question's does; the agent can withdraw it. Accepting does not grant the calls it takes: each still passes its own
check, since the card's text does not bind a tool's arguments. An agent with "always" for that tool gets no second card.

<a id="d-143"></a>
## D-143 — 2026-10-23 — Total keeps its power, except over what the owner set up and their logins
*Narrowed by [D-203](#d-203) (2026-11-06): only `keepsCard` calls stop Total; most settings follow the mode.*
A review found that Total (D-047) and an agent's rule `auto` let calls that act as the owner run with no card: letting a
stranger in (`answer_contact_request`), changing how far agents go alone (`agent_limits`), copying the owner's browser
cookies (`browser_use_my_login`). The executor handed `callAsOwner` to any call whose tool "always" asks, once the
policy said allow, so "the owner approves it every time" (the tool's own description) was false on Total.

The owner's rule: Total keeps its power, with these limits. A change to something the owner set up asks on its card in
every mode: D-140's `ownerSetting` now marks every tool that acts through `callAsOwner` on their setup, not only
`SUPER_AGENT_TOOLS` (`answer_contact_request` when it lets someone in, `agent_limits` when it changes or lets go on), so
accepting a contact request also needs the owner's own word (`ownerAsked`). Such a card offers no "always" answer, and
no grant skips it. Routines change freely: `routine_set` keeps no card in Total. A tool can also keep its card where the
mode would skip it (`keepsCard`): `card`, nothing skips it; `grant`, only the owner's grant does.
`settings-reach.ts` `TOTAL_SKIPS` lists the tools that act as the owner and may run unasked in Total (routines, an Asana
write), with their reason; every other tool in `BY_TOOL` keeps its card, and `owner-setting.test.ts` fails otherwise.
`callAsOwner` is given only when this call passed its card (answered, or the owner's grant) or ran unasked under a mode
or rule on a tool that keeps no card. The MCP server card (D-141) shows each value whole, never cut at 300 characters
(`Setting.whole`), and says in a plain line which saved variables go, as which env or header, to which address or
command.

`browser_use_my_login` runs without a card only when the agent's browser is declared shared. Every agent's profile is
`shared` unless the owner picks another (the column's default, and the seed's), so the stored value says nothing about
a choice, and copying the owner's logins on a default is what the review found. The declaration is the owner's own
"Always for this agent" on its card: the tool keeps its card in Total (`grant`) for a shared profile, and an isolated
one keeps it whatever is granted (`card`). A setting of its own would have meant a new field in the protocol, the
editor and every agent file for one tool; the card already asks, and its answer is the explicit choice.

<a id="d-144"></a>
## D-144 — 2026-10-23 — Only the app approves, and the owner's words on other channels go through the super-agent
A review found that the owner's identity on most channels is the platform's word, and that word is weak: ntfy knows
only a topic, IRC a nick without an account, an SMS sender's number and a mail's From can be forged, an email channel
may trust unverified mail. Whoever passed as the owner there got an owner run (`inbound.ts` sent their words as the
owner's) and could answer the cards APX sent to that chat (a button, a number, a text answer), and since D-141 that
reaches `mcp.set`: a command run on the owner's machine.

The owner's rule. A card about the owner's settings (`ownerSetting`) is approved only in the app: the panel, the
desktop or the paired phone. Its input is stored `app_only`; `runs.respond` refuses it when the call came from a
channel (the channel manager sets `channel` on its calls, never a request), a channel shows it without buttons and
says where to answer it, and a press on it is refused. Telegram stays the one channel whose owner messages act
directly (`OWNER_ACTS_ON` in `domain/channels.ts`), its other cards answered there as before; that reading of the
owner's words ("Telegram is the exception for direct owner runs, but setting approvals still happen only in the
app") is a judgment call, flagged as such. On every other channel the owner's words trigger nothing directly: no owner
run, no answer to a card or question, no button, no draft sent to a supervised contact. The words are kept in the
owner's chat as a sender's (untrusted, marked as claiming to be the owner, not verified) and become a conversation
with the super-agent, even when the channel's agent is the super-agent itself: `engine/owner-relay.ts` opens the
"owner-check" sub-thread of that chat and starts the super-agent there, with the channel and what its platform can
vouch for. It judges whether it really is the owner and whether the request is risky, may ask the owner in the app
(`ask_owner`: a question or an action card, D-142; its run's answers go to the app, never to that channel), and its
answer comes back to the channel's chat as a delegated result (`delegation_result`, the sub-thread's session), whose
agent then does what was decided and answers on the channel. Nothing new carries it: the run enters through `admit`
like a delegation, the answer returns on the delegation result's path, and the owner is asked through inputs.

What follows from it. The relayed run's origin is another agent's, so it is not owner-asked: the super-agent cannot
change the owner's settings from there (D-140), and an owner's late answer to its question does not make it so either
(an `input_answer` counts only when the run that asked was owner-asked). Cards and notices with buttons sent to a
channel other than Telegram lose their buttons and say to answer in the app; a supervised contact's draft, a request
from a stranger and a news button are decided in the app. The unverified words sit in the owner's chat as outside
content, so that chat's next turns see outside content in their context (rule 10) until it leaves the window. Each
relayed message still starts a new spend window for the breaker (D-080), as the owner's own words did: it opens at the
answer turn, which stands for the owner's own and is not counted, so the check and its answer never pile up into a
pause. "Pará" still stops a running turn from any channel: stopping acts for
nobody. Steering a running turn and interrupting it are Telegram's and the app's. A public room the owner speaks in
stays sealed as before (its turns have no owner tools).

<a id="d-145"></a>
## D-145 — 2026-10-23 — CI in parallel parts, flaky Windows files rerun once and counted, only verified commits tagged
`verify` took 16–28 minutes: the panel's 229 specs ran in one part (13–21 min) because they shared one sandbox, and
Linux preflight ran every unit test in series (8.5 of its 11.5 min). The v2.9.0 tag went on a commit whose run then
failed on a Windows flake, and publication slipped ten hours until a re-tag on a verified commit.

- **The panel runs in three parts**, each with its own core. What specs may share is a Playwright `setup` project
  (the first-run setup, the owner's Telegram, the WhatsApp line), replayed first in every part; any other state a spec
  needs, it makes itself. Local runs keep one core and the same order.
- **Preflight is split, not reduced:** static checks (`pnpm preflight:static`) on one machine, every package's unit
  tests over two (`test-shard.ts`). The lightness budgets join the static job instead of queueing for a runner.
- **Windows reruns a failed test file once.** Its runners are slow and noisy enough that waits tuned elsewhere miss
  (hence also `TEST_TIME_SCALE=3`), and one such miss held a release for ten hours. A file that passes on the rerun
  is reported, never muted: a warning annotation on the run and a row in the job summary, so every flake is seen and
  counted from the run's annotations; each is a bug to fix, not a pass. A file that fails twice fails the job. A
  crash no test reported is never rerun. Linux and macOS, coverage and the panel do not rerun (Playwright's own one
  retry in CI stays as it was). If the flaky count does not fall, the rerun goes, not the reporting.
- **Windows before merge:** `windows.yml` runs the Windows parts on pushes to `feat/**` and `fix/**`.
- **Only a verified commit is tagged** (AGENTS.md rule 28): `pnpm release:check --tag v2.x.y` reads that commit's
  newest verify run and tags only after it passed. The publish job's wait stays as the second guard.

<a id="d-147"></a>
## D-147 — 2026-10-23 — The panel's late code is declared in one registry, and the first load is measured from the build
The first-load budget counted only the files `index.html` names, about 270 of its 275 KB. The language chunk
`main.tsx` waits for imported its notice strings from the `@apx/protocol` barrel, and that barrel's side effects kept
zod and every method schema on the boot path, unmeasured: what a first screen really downloaded was 379 KB gz. Opening
the inbox then fetched the widget chat and the project settings too (the Apps dock and the new-project dialog took
helpers from them), bringing that protocol chunk again. Lazy declarations were spread over 19 files, some targets
declared three times, and the `$initial` chunk group merges whatever the entry reaches, so one stray static import
moves a whole screen into the first script without any error.

Now `scripts/bundle.ts` reads the built `dist/`: `boot_gzip_kb` is the entry, its CSS, the heavier language chunk and
the static imports of each, budgeted beside `initial_bundle_gzip_kb`; `pnpm perf` also fails when zod reaches that set
or a named lazy screen loses its own chunk, and names the heaviest chunks and, from a sourcemap, packages. Every
`lazy()` and late `import()` of panel code lives in `apps/web/src/lazy.ts`, and a Biome `noRestrictedImports` override
lists those files for `App`, `main`, `shell/`, `inbox/` and `chat/`. The registry was kept only after measuring that it
adds nothing: entry −0.1 KB gz, the same chunk count, the same heap after load. `e2e/specs/89-first-load.spec.ts`
checks what opening the inbox fetches, the late parts included.

Measured on the built panel and in the e2e sandbox (JS heap after opening the inbox, median of 5): first load
379.3 → 324.7 KB gz, entry 272.8 → 260.7 KB gz, heap 11.1 → 7.3 MB.

<a id="d-148"></a>
## D-148 — 2026-10-23 — An agent offers to connect what a request needs, never from a sealed chat
Asked for something an app or channel the owner has not connected would do (open a Figma file, send it on WhatsApp),
an agent could only say it could not. `suggest_connection` looks the request up through `integrations.find`, a method
open to agents that returns only names, descriptions, kinds and whether each is connected: the integrations catalog,
Google, Asana and the channel kinds (`integrations/find.ts`). A name match outranks a description match, and a
connected one comes first.

- **When the card appears:** only when the best match is not connected. Up to three of the unconnected matches go on a
  "Suggested connections" card in the answer; Connect opens that integration's form in the chat, a channel opens its
  setup in the Channels screen. The agent is told what it showed and to stop there until the owner says it is
  connected. An already connected match gets no card: the agent is told to use it. No match: the agent says APX does
  not connect to it yet.
- **Never in sealed chats:** a contact's or a room's turn gets only the tools the owner allowed for that person, and
  `suggest_connection` is not one of them, so nobody but the owner is ever offered a connection. It stays in the
  owner's turns even when no channel is on (unlike the channel tools), since connecting the first one is its job.
- **What agents see:** labels and descriptions of what APX can connect and a connected flag; never credentials,
  accounts or settings. Connecting stays the owner's act on the card or in Settings.

<a id="d-149"></a>
## D-149 — 2026-10-24 — A close contact's message for the owner always reaches them, and every passed request is told
A contact's agent told the person "I'll pass it on", but without the requests flag (D-022) nothing was passed, and
with it the task only showed in the app's tray: the owner learned of it at the next morning summary. `pass_request`
now has a third kind, `message` (something they want the owner to know or do, like calling someone they shared), open
to anyone with the requests flag and, with no flag, to the owner's partner, family and friends. It still only files a
task for the owner, capped per person. Each request, appointment or message passed or updated in a turn is told to the
owner on their notice channel when the turn ends (silent in quiet hours), as well as in the tray.

<a id="d-150"></a>
## D-150 — 2026-10-24 — WhatsApp and Signal act on the owner's word, like Telegram
D-144 sent the owner's words on every channel but Telegram through the super-agent's check. On WhatsApp that left the
owner unanswered when writing from their own number: the check asked them in the app, the chat waited, and the agent
later doubted the link between the number and the owner. WhatsApp and Signal are not weak the way D-144's list is: the
sender is the account whose end-to-end keys signed the message, which nobody forges by typing a name, a topic or a
From line; the remaining risk (someone holding the owner's unlocked phone) is the same as Telegram's. So both join
`OWNER_ACTS_ON` (`domain/channels.ts`): the owner's words there start an owner run, and cards and notices come with
their options (numbered on WhatsApp). What D-144 keeps stands: a change to the owner's settings is approved only in
the app (`app_only`), and the channels whose sender can be forged (ntfy, IRC, SMS, email, Twitch) and the rest still go
through the super-agent first. Discord, Slack and the other account-based platforms stay as D-144 left them until the
owner asks otherwise.

<a id="d-151"></a>
## D-151 — 2026-10-23 — The isolated computer is a per-agent permission, and its memory decides when it runs
The Linux computer (a Lima VM with its own desktop, shell and browser, whose egress goes through a proxy that refuses
the host and the local network) could only be turned on by the owner from the Computer panel, for one chat, with a
fixed 4 GiB of memory. The owner wants it off by default, given to agents one by one, and started and stopped by the
agents themselves as free memory allows.

**Permission.** Using the computer is an owner's grant per agent, key `apx:computer` (`COMPUTER_GRANT`) in the grants
store: for good (`always`, shown and revoked in the agent's settings, Computer page, or in its granted list) or for one
chat (`session`). No agent has it until the owner gives it, whatever its autonomy: Total skips confirmation cards
(D-047), so the request is not the executor's card but `requestGrant`, a card the tool raises itself that no mode
skips; it offers "for this chat" and "always for this agent", never "only this time", since a permission covers the
turns that follow. A chat bound to the computer whose agent lost the permission refuses its turns before any model
call, as it does without a backend: never host tools instead. The owner's `environments.enable` and `bind` refuse an
agent without it; the panel offers "Allow <agent> and turn on". The owner can also ask the super-agent: `environments.permit` and
a read of who may use it (`environments.status`) are in `apx_settings` (D-138), and each change waits on the owner's
card in every mode, like their other settings; `environments.status` lists the allowed agents for each agent's card.

**The tool.** `computer` (status, start, stop) is one conditional tool (rule 15): offered in an owner's native chat to
an allowed agent, and on a host that can run it (macOS on Apple Silicon) to any agent there, so that asked to use it
the agent starts it and asks for the permission instead of saying it is not there. A host that cannot run it offers it
to no one; the prompt-budget test's default turn has no computer, so its budget (rule 23) is unchanged. A start that
needs a boot or the first setup does not keep the turn waiting: the tool tells the agent to say once that it will let
the owner know and end its turn, and the core gives the chat one turn (origin `computer_ready`) the moment the computer
is up, or did not start (`environments/ready.ts`, polled in the core every 2 s, at most 25 minutes); that turn carries
on with what the owner asked. A refusal for memory comes back to the agent with its numbers and the `apx:computer`
link to give the owner, never to retry. In the computer's chat what speaks for the owner runs on it (`runsOnComputer`): their words, from the app or as the
owner on a channel, their answers, their routines and commands, and their own agents' results; a contact, a widget or
an outside app's agent does not, and its refusal says so in the owner's language. It acts through `environments.start`
and `environments.stop` (rule 1), which accept the owner or a working run of that very chat whose agent is allowed;
an agent's stop does not cancel its own run. Starting from a chat that is not the computer's moves the computer there
when it is off and its old chat has no working run; the old chat gets its host tools back from its next turn. In the
computer's chat a stopped computer no longer refuses the turn: the agent gets the guest tools and `computer`, and
starts it when it needs it. Known limit: an agent that starts the computer from another chat keeps that turn's host
tools until the turn ends; its shell and browser move to the guest at once, and the owner's screen tools
(`computer.snapshot`, `click`, `type`, `key`, `open`) refuse from then on: they would look at and act on the owner's
Mac, not the agent's screen.

**Memory.** Memory, CPUs and disk are owner settings (`environments.configure`), held to the host: memory 2 GiB up to
the host's minus 4 GiB (at most 32), CPUs up to half the host's (at most 8), disk 16–256 GiB and never below what the
guest disk already has, since Lima only grows a disk. The default is a quarter of the host's memory, from 4 up to
8 GiB, and 4 CPUs on a host with 10 cores or more. They apply on the next start through `limactl edit` (a new
instance gets them as `start` flags), and the disk and host-memory preflights use the same values. A start, the
owner's or an agent's, is refused while free memory (as the system counts it: `vm_stat` on macOS, `MemAvailable` on
Linux; `os.freemem()` on macOS counts only never-used pages) is below the VM's memory plus 2 GiB, with a message
saying both numbers. On macOS "free" is Activity Monitor's complement of memory used: total minus app memory
(anonymous pages less purgeable ones), wired and compressed memory. So never-used pages, cached files (inactive and
speculative file pages) and purgeable memory count as free, since macOS gives them back on demand; inactive memory of
apps does not, since taking it means compressing or swapping them (the kernel's `memorystatus_level` counts that too
and would promise RAM a VM cannot get without memory pressure). The refusal carries the numbers and the VM memory that
would start now, which the panel offers to lower to. When only the reserve is missing (the VM's own memory is free), the owner may
"Start anyway" (`environments.enable` with `past_reserve`): that one start asks for the VM's memory alone, an agent's
start never skips the reserve, and the watchdog still shuts the VM down below 1 GiB free. A watchdog in the core checks every 30 seconds: below 1 GiB free it shuts the VM down, and after
the owner's idle minutes (30 by default, 0 for never) without a working run in its chat, a viewer or a guest call, and
with the agent in control, it shuts it down too. Either way the disk is kept, the reason is kept for the panel
(`last_stop`) and the owner is told in the chat and the tray. The stop threshold is below the start reserve, so a
computer that just started is not stopped at once.
[D-152](#d-152) replaced the one VM per chat with one shared VM, a user and screen per agent and a ledger of who
holds each; the permission, resources and memory checks here stay.
[D-154](#d-154) offers `computer` only to allowed agents and keeps Home on the Mac.

<a id="d-152"></a>
## D-152 — 2026-10-23 — One shared computer: a Linux user and a screen per agent, and a ledger of who holds each
D-151 gave one VM to one chat. Five or six agents each with their own 4 GiB VM would take about 24 GiB, and a guest's
memory mostly goes back to macOS only when the VM stops. So there is one VM, sized once by the owner (D-151's
resources), shared by every allowed agent.

**Users and screens.** Each agent gets a screen number the first time it uses the computer (`computer_screens`, kept):
screen n is Linux user `apx-a<n>` (uid 2000+n, locked, no sudo, its own `/home/apx-a<n>` with mode 700, its own
Chromium profile there) on display `:100+n`. There is no screen of the owner's own: the owner watches an agent's screen and takes control of it
(signing in to a site by hand happens there, with control taken). The former worker user `apx-worker` (uid 1001) stays
as a screenless probe user the setup checks the boundary with. The firewall rules that kept uid 1001 to loopback now
cover uids 2001–2999 too, and every user's session waits for the firewall. A desktop is reached only through its user's
private socket: Xtigervnc listens on `$XDG_RUNTIME_DIR/apx-vnc.sock` (mode 600) and X clients need that user's cookie,
so one agent can neither watch nor type into another's screen. The core opens a viewer by running
`nc -U` on that socket as that user. The proxy is the same for all. The owner's control of a screen lasts as long as
the screen: it stopping, the computer stopping or starting, and a restart of the core all give it back to its agent,
and a turn blocked by a screen that is up and in the owner's hands says so with a one-click hand-back.

**The proxy's port and agents' sessions.** The guest's proxy port, 127.0.0.1:3128, is held by PID 1 from boot
(`apx-proxy.socket`), before any user's session, and `systemd-socket-proxyd` relays it to the host's tunnel through
`/run/apx-egress/proxy.sock`, in a folder only the Lima user can write: an agent that binds 3128 first would otherwise
make the tunnel's forward fail and put the computer in error for every agent. An agent's session runs only while it
has a screen: stopping a screen turns its linger off, and a boot unit clears agents' linger before logind starts, so
units an agent enabled do not come back with the computer.

**The proxy's limits.** A package manager opens dozens of tunnels at once and keeps each alive for many downloads, so
the proxy holds 256 requests or tunnels (one outbound socket each) and 512 guest connections, ends a tunnel after 5
minutes without traffic (longer than a client's keep-alive, so the client lets it go first) or past 4 GiB, and answers
a tunnel past its budget with `503` and `Retry-After` instead of a reset. A name's addresses are kept 30 s, one lookup
at a time; every address is still checked public when used and every second after. 64 sockets in all, two per tunnel,
reset `pnpm install` with ECONNRESET.

**No resolver on loopback.** The probe user and agents may reach loopback, but never port 53 on it: a resolver there
(systemd-resolved's stub on 127.0.0.53) would look up names, LAN names included, past the proxy's public-only policy
and carry data out in queries. Names are the proxy's to resolve. The egress rules are written by the core
(`egressRules`) before the security script runs.

**Loopback between agents.** A service an agent runs on 127.0.0.1 or ::1 is reachable only by that agent. Every
process of an agent runs in its own cgroup, `user.slice/user-<uid>.slice`: its desktop and terminal through its user
manager, and its commands, browser and the core's helpers through `systemd-run --scope --slice` and then
`setpriv --reuid --regid --init-groups` (plain `sudo -u` from the admin's SSH session would leave them in that session's
cgroup; the scope's own `--uid` keeps root's supplementary group 0, which can read root-group files in the guest). A
screen does not start unless a process run this way has the agent's uid and its one group. A table of its own, `apx_loopback`, marks
each loopback packet with its sender's agent uid on the way out (`meta skuid`), and on the way in looks up the listening
socket (`socket cgroupv2 level 2`) and refuses a new connection to an agent's listener whose mark is not that agent's.
The egress proxy, the guest's own services and the owner's paths into a screen (private Unix sockets, CDP pipes) are
not in an agent's slice and are untouched; the egress table and its uid 2001–2999 coverage are unchanged. The core
writes the rules for every agent screen to `/etc/apx-computer/agents.nft` when an agent gets a screen, and the firewall
service starts those slices before loading them (a rule cannot name a cgroup that does not exist yet). Rejected:
`meta skuid` alone, which names only the sender, never the listener; a network namespace per agent, which would put the
proxy on 127.0.0.1:3128 out of reach and need a veth, DNAT and `route_localnet` path rebuilt for each agent, a second
egress boundary to verify. Known limit: pathname Unix sockets an agent leaves world-writable in a shared directory
such as `/tmp` stay reachable; file permissions decide those.

**The ledger.** Which screen is held by which agent's working run, in which chat, is the core's record
(`computer_claims` in settings), not the guest's: a turn in a chat on the computer claims its agent's screen before the
model is called, or an agent claims it when its `computer` tool starts the VM. A run event that ends the run releases it;
claims of runs that are over are swept whenever the ledger is read, which covers a restart. An agent's screen held by its
run in another chat refuses a second chat ("in use in another chat"); when as many screens are up as the VM holds
(`(memory_gib − 1) / 1.25`, at least one: 2 for 4 GiB, 4 for 6 GiB, 5 for 8 GiB), a screen with no holder is stopped to
make room, and with none free the turn is refused naming who holds them. A released screen stays up for its agent's next
turn until room is needed; stopping it ends that user's session (`systemctl stop user@<uid>`), so its memory goes back.
Control (D-151's lease) is per screen: the owner takes one agent's screen, which cancels the run holding it, without
touching the others.

**Chats.** A chat works on the computer when the owner turns it on in the Computer panel or its agent starts the
computer from it (`computer_chats`); its turns then offer only the guest tools and `computer`, as before, plus
`make_image`, which reads nothing of the Mac (there its references are only `med_` ids of earlier drawings).
`computer stop` from an agent is now "leave": the chat goes back to the Mac and its screen is freed; it no longer shuts
the VM down for the others. The owner's "Shut down for everyone" does, cancelling the runs that hold screens. The
watchdog stops the VM below 1 GiB of free host memory (telling each chat it took a screen from) or once no screen is held,
no agent screen is in the owner's hands, nobody watches and nothing used it for the idle minutes.

**Seeing them.** The Computer panel shows the screen of the chat's agent (switching chats switches it), with a picker
for another agent's. A sidebar view, Computers, shows every screen in use as a wall of view-only tiles (agent, chat,
who drives) and opens one large with its lease and a link to its chat; with none in use it says whether the computer is
off or idle, how much memory the VM takes and offers start or stop. The view shows on a host that can run the computer
once the owner has allowed an agent or set the computer up: an option most owners never use does not take a place in
everyone's sidebar. Each tile is a live viewer with its own single-use ticket, only while the view is open, asking the
desktop for low JPEG quality and high compression; VNC sends only what changed, so idle tiles cost little. Not
measured: no guest could be booted while this was built (the host lacked the free memory), so eight live tiles against
still snapshots is unmeasured; still snapshots are the fallback if live tiles prove heavy.

`environments.*` follows: `display`, `control` and owner `command` name an agent's screen; `release` is the agent's (or owner's)
leave; `stop` is the owner's, for everyone; `status` lists the screens with their holder, the cap and, for a chat,
whether it is on the computer and its agent's screen. The guest disk marker moved to `desktop-ready-v3`, so an existing
guest is secured and provisioned again on its next start.

<a id="d-153"></a>
## D-153 — 2026-10-25 — The Mac stays awake while APX works, and a sleep it took anyway is not a stuck turn
An owner leaves a turn, a command or a computer coming up and walks away; the Mac sleeps, the work stops, and on wake
its timers all fire at once, so a turn that had worked for minutes is stopped as "no progress". While a run is
working, a terminal job runs or the computer is coming up, the core holds `caffeinate -i -w <core pid>` (macOS only):
`-i` keeps the system from idle sleep (the display may still sleep), `-w` ends it with the core even when the core dies
without closing, and the core lets it go as soon as nothing works and when it closes. It is the owner's setting, on by
default (`desktop.set` `keep_awake`, the Desktop settings). Other platforms do nothing. A sleep can still happen (the
lid closed, the setting off): the core watches a tick every 10 s, and one 30 s or more late is a sleep. A turn whose
idle deadline fires across one gets a fresh window once instead of being stopped; a model call cut by it was already
retried once as a network failure. Rejected: `pmset`/IOKit assertions through a native module, a dependency for what
`caffeinate` does; keeping the display awake too (`-d`), which the owner never asked for.

<a id="d-154"></a>
## D-154 — 2026-10-25 — Home stays on the Mac, a chat on the computer keeps APX's own work, and only an allowed agent sees the computer
Home went on the computer when the super-agent started it from there, and stayed bound after the VM shut down idle.
Every later turn in Home (the owner's channel messages, task results) then had only the guest's shell and browser:
asked to create a task it had no task tools, asked to publish with the owner's logins it used the VM's browser, and a
question about issues booted the VM again to run `curl`.

**Home.** Home is not a chat the computer serves (`NATIVE_CHATS` no longer has it): `bind`, `enable` and the agent's
`start` refuse it, the `computer` tool is not offered there and `environments.status` gives Home no `chat`, so the panel
starts the computer without moving Home. An allowed agent in Home reads one line saying work on the computer goes in a
task, whose chat can start it. A migration takes Home out of `computer_chats`.

**What a chat on the computer keeps.** Besides the guest's shell and browser and `make_image`, it keeps the tools that
read nothing of the Mac's files or screen: tasks, delegation (`delegate`, `list_sessions`, `stop_session`), memory,
`list_agents`, `read_output`, `web_search` and `web_read` (which refuses private and loopback addresses). A delegate or a
task's agent runs in its own chat with its own tools: the owner asked for delegation from these chats, and the
computer's boundary is that its agent's shell and browser never touch the Mac, not that its agent cannot ask another.

**Asking.** D-151 offered `computer` to every agent on a host that can run it, so that it asked for the permission. The
owner wants an agent without the permission never to bring the computer up: it is offered only to an allowed agent.
Allowed, the agent uses it only for work the owner wants there and, when they did not say where, asks first; the web
goes through `web_search`, `web_read` and the owner's browser on the Mac unless they ask for the computer.

<a id="d-155"></a>
## D-155 — 2026-10-25 — The computer's script-binary tests run where scripts can be spawned
The computer's driver (Lima, its guest SSH, the display viewer) runs only on an Apple Silicon Mac; on every other
system the product never spawns it ("unsupported platforms never call the VM driver"). Four of its tests stand in for
`limactl`, the guest's SSH or a viewer with a script binary (a shebang line, `#!/bin/sh`), which Windows cannot spawn
(`spawn EFTYPE`). Making them run there would put a test-only way into five product spawn sites, for code that never
runs on Windows. They are registered only where `RUNS_SCRIPTS` (testkit/platform.ts) holds, each marked
`// portable:`; Linux and macOS CI still run them. A disk-size test that assumed sparse files now asserts what the
filesystem holds, and the sparse bound only where the filesystem keeps holes (not NTFS).

<a id="d-156"></a>
## D-156 — 2026-10-25 — A turn carries data; the fixed instructions its chat calls for are told once, in the system prompt
Up to 17 tagged blocks opened every turn, and several were the same instructions each time: the permission mode's text
(about 450 characters), how to write on a phone chat, the owner's channel note, the voice note, the sticker note, the
computer's rules and a code folder's write policy. Each turn's input stays in the history, so they were paid again on
every later call of the chat. They are now closing sections of the system prompt (`sectionLines` in
`engine/context.ts`), present only when the chat's turns call for them: the mode always, a phone chat's rules where a
chat app's turns land (Home, a contact's chat), voice when the chat answers with voice notes, stickers when a channel
has some. The turn keeps only the datum in its `[context]` line (`channel: whatsapp · mode: Auto · voice`). A turn
whose chat's prompt did not tell a text (another channel, another mode) gets it whole in its input, as before, so no
instruction is lost. The trade: the mode used to stay out of the system prompt because it can change; changing an
agent's mode, a code chat's write policy or voice notes now changes that chat's prompt once, a cache miss on one call,
where before every turn paid for the text. They come after everything chats share, before the chat's kind, temp
folder and version, so the cached prefix is still shared.

<a id="d-157"></a>
## D-157 — 2026-10-25 — Every call carries a project's AGENTS.md up to 8,000 characters, and says what it left out
Supersedes the part of [D-110](#d-110) that sent a project's AGENTS.md whole. A 20,000-character AGENTS.md made up
three quarters of each call's system prompt in that project, on every step of every turn, for rules most turns never
touch. The prompt now carries its start up to 8,000 characters (`AGENTS_MD_PROMPT_CHARS`, cut at a heading, else at a
line end), then one line naming where it goes on (the line and how many characters are left), the headings of the
part left out (up to 1,500 characters of them) and `file_read` with the file's path and that line, to read before
acting on anything those parts may cover. What D-110 fixed still holds: nothing is cut silently, the agent knows what
it did not get and how to read it. A project that wants a rule in every call puts it near the top. The 200,000 safety
limit, its marker and the owner's notice are unchanged; `.apc/memory.md` still reaches the agents whole. The owner
sees what a call carried in the chat (runs.context).

Superseded by [D-158](#d-158): AGENTS.md reaches the prompt whole again.

<a id="d-158"></a>
## D-158 — 2026-10-26 — A project's AGENTS.md reaches the prompt whole again
Supersedes [D-157](#d-157). Cutting AGENTS.md at 8,000 characters left out the rules near its end: in APX's own repo
the agent never saw the worktree rule, and kept opening duplicate worktrees. A project's rules are its author's to
size; the agent gets all of them, as Claude Code and Codex do with theirs. The cost is small because AGENTS.md sits in
the byte-stable prefix (rule 12) that providers cache. The 200,000 safety limit, its marker and the owner's notice
from [D-110](#d-110) stay.

<a id="d-159"></a>
## D-159 — 2026-10-26 — Features and fixes carry a documentation impact assessment
A regression test protects behavior, but does not keep instructions true. Every feature and fix assesses the docs
it can invalidate: user guides, CLI/configuration/reference, troubleshooting, security boundaries and engineering
workflow. Update affected docs or create the missing page in the same change, English first and Spanish alongside
it where the site is bilingual. Record `Docs impact: updated` with paths, or `Docs impact: none` with a specific
reason in the change description or commit body. Internal fixes often need no public page; this is an assessment,
not a quota of documentation edits. Independent review rejects an absent assessment, an unsupported no-impact
claim or known inaccurate instructions. Release review checks coverage against the actual release diff and tags,
not only news entries or commit subjects. Builds, route/anchor checks and translation structure checks complement
source review; none proves every explanation correct. No source-text test or automatic check can decide semantic
documentation relevance. See [WORKFLOW.md](WORKFLOW.md#documentation-impact-contract).

<a id="d-160"></a>
## D-160 — 2026-10-27 — Agents finish what they were asked: limits are the owner's to turn on, and the super-agent asks how in its own words
*Amended by [D-210](#d-210) (2026-11-09): the super-agent picks how to split work and asks only before a large fan-out.*
Supersedes the defaults of [D-069](#d-069) and [D-081](#d-081), and the fan-out check of [D-131](#d-131). A night's
three tasks stalled: 30 unattended turns went fast because every background command that ended woke its agent as a
turn; past it every result paused the chain and told the owner's Telegram, in English, once per result (about thirty
messages); a paused chain left tasks "in progress" with nobody on them; and the super-agent stopped twice on a system
card asking to hand work to a third agent, after the owner had already said to do the work. Coding agents finish what
they are asked; APX's agents should too.

- **No unattended limits by default** (`MAX_UNATTENDED_RUNS` and `MAX_UNATTENDED_TOKENS` are 0). **Set limits** in
  Config › Agents turns them on, starting from 100 turns and 5M fresh tokens (`SUGGESTED_LIMITS`, `agents.limits`
  `defaults`), room for a large feature. Owners who never changed them get no limit; one who set their own keeps it.
  Deadlines, the idle watch and the stalled-task nudge stay: they catch a stuck agent, not a busy one.
- **A pause is told once, in the app.** A `breaker.paused` or `breaker.held` notice becomes one tray notice per
  conversation tree (`breaker:<top thread>`), in the owner's language, until read; no channel message. Each result
  that lands while paused still adds its line to the chat.
- **No fan-out card.** The super-agent no longer asks through a system card before handing work to a third agent, and
  wide `task_create`s are no longer turned into proposals; `fan_out_ask` and `agents.set_fan_out_ask` are gone. Its
  role line tells it instead: several pieces of work and the owner did not say how, ask once with `ask_owner` and short
  options (a plan first, one task each, it does it); if they said how, do it. The hand-off-depth and give-back
  proposals of D-131 stay.

Rejected: raising the default to 100 turns (still a stop the owner did not ask for, on the work they asked for).

<a id="d-161"></a>
## D-161 — 2026-10-27 — The app is where the owner is always told; the super-agent tells what its team finished and what the owner added

*Amended by [D-333](#d-333) (2026-12-23): APX tells the owner in Home what ended, with no turn of the super-agent's.*

Until now a chat app was the owner's main place to be told: phones got a push only for a finished turn or an agent
waiting for their OK, and picking a phone as "where notices go" replaced the channel. The owner wants the opposite:
APX's apps always tell them, and a chat app is an extra they may pick or not.

- **Every tray notice reaches paired phones** (`engine/notice-push.ts`), in quiet hours only a question or an error.
  The desktop and web panel show it as a system notification unless the owner is looking at that very chat. The dev
  `APX.app` is signed again (ad-hoc) after it is renamed, since macOS drops a broken bundle's notifications silently.
- **The chat app is optional.** `notices.channel` takes `"none"`: nothing the super-agent says unasked goes to a chat
  app (news stays `no_channel`, in the tray). An old `device:<id>` choice means the same; the phone option is gone from
  the selector, since every phone is told. What a contact leaves for the owner reaches the tray too.
- **The super-agent hears what its team closes.** A task closed by an agent that the super-agent did not create (the
  owner's, or another agent's) reports to Home too (`task_result` with `by`), and the super-agent tells the owner in a
  line or two. Not when it created or closed the task itself, nor when the owner closed it.
- **What the owner adds reaches the super-agent.** A project created or registered, or an agent created, from an app
  (`actor: human`, no agent call) gives the super-agent a Home turn (origin `added`) to offer adapting it, asking
  before changing anything; not while it is working, since then it is most likely its own doing.

Rejected: a digest of closed tasks once a day (the owner wants to hear when the work is done, not the next morning).

<a id="d-162"></a>
## D-162 — 2026-10-27 — Work goes on until it is done, and says what shows it

*Amended by [D-316](#d-316) (2026-12-14): a task put back in the first column is parked and gets no next part.*

Patterns read in an open harness (DeepSeek Harness, MIT, studied as reference; no code taken), adopted where APX's
agents stopped short. Each answers a stop seen in real work:

- **A task turn that ends with the task in progress goes on at once** (`engine/task-continue.ts`), numbered "part k of
  at most 9", telling the agent to finish, verify and close, mark it waiting on the owner with why, or say what blocks
  it. Not after a part that made no progress (`progress.ts` `stalled`), past `MAX_AUTO_PARTS` in a row, in review,
  or while a subtask, a helper, a teammate it asked on the task, a background command, a question or the breaker is
  still to come. The stall watch
  (20 minutes, then the owner) stays for what this does not catch.
- **Repeating a call is reminded, not cut.** Only the same call in a row counts (arguments compared with their keys
  in order): a reminder at the third and fifth, tools off at the eighth. Returning to a read between other work is
  not stuck.
- **A background command's end joins its agent's running turn** between steps (the steer buffer carries results as
  well as the owner's words), instead of one turn per command; with no running turn it starts one, as before.
- **Providers get four tries** with doubling, jittered waits (up to 8 s), a Retry-After under 30 s waited for, a later
  one moving to the next model at once; the turn's signal cuts any wait.
- **Done says what shows it.** The agent closing its own work as done gives a note of what it verified; marking a task
  as waiting on the owner gives `why`, posted on the task.
- **A turn's changes card shows that turn's changes**: a git tree snapshot (private index) while the turn is prepared,
  compared at its end.

Rejected for now: programmatic tool calling (a typed tool SDK in the prompt breaks the prompt budget and needs its own
sandbox), a goal tool separate from tasks (tasks already are the goal), fresh-worker rounds (APX's sessions keep
context and compact).

<a id="d-163"></a>
## D-163 — 2026-10-27 — A teammate's question reaches the owner's chat app as the super-agent saying who waits
A card any agent raised used to reach the owner's chat app as a system message with buttons ("Fausto wants to use
file_edit…"), as if APX itself spoke. Questions and approvals stay with the agent that does the work: its card is in
its chat, in the app's tray, on the desktop and on paired phones (D-161). On the chat app the owner picked, a
teammate's card is now one line in the super-agent's voice, "Fausto te espera: <what>", without buttons, to answer
in the app; the super-agent's own questions still come whole with their buttons. With no chat app chosen, nothing
goes there. Rejected: forbidding delegated agents to ask the owner (their questions would go through the
super-agent and lose the card's context).

<a id="d-164"></a>
## D-164 — 2026-10-27 — An unasked message goes on with the conversation; it greets only after a silence
The super-agent's routine news, task reports and release news opened with "Hi, I'm Roby" minutes after the owner and
it had been chatting: those turns run in a chat of their own (a routine's) or a single call (the news), so the model
never saw that a conversation was under way. Every turn whose answer reaches the owner unasked (`unasked()` in
`engine/last-talk.ts`: routines, jobs, the computer starting, stalled tasks, task and delegation results) and the
release news now carry a `[last talk]` line in the turn's input: how long since the owner wrote and since the last
message reached them (an agent's reply content in Home or the chat, or a sent nudge). Empty placeholders and tool-only
activity do not count as replies. This line shares timestamps only, never words from another chat, independently of
memory-sharing settings. Mid-conversation it says to go on with no greeting, no "hello again" and no introduction; after six hours
of silence, or a new calendar day in the owner's time zone after three, it says to open with one short greeting for
the time of day. Home is always the conversation, since the owner's channel lands there; a routine's own chat is not,
since its stored prompt is not the owner talking. The line is per-turn data, so the system prompt stays byte-stable
([rules/PROMPT_SIZE.md](PROMPT_SIZE.md)); the owner's own turns never carry it. `unasked()` lists every origin, so a
new one must decide. Fixed template messages are untouched.

<a id="d-165"></a>
## D-165 — 2026-10-27 — Arbitrary browser JavaScript is reviewed execution, not a credential sandbox
*Amended by [D-283](#d-283) (2026-11-27): in Auto, a script in a browser without the owner's sessions goes to the judge; the shared profile keeps the card; and by [D-294](#d-294) (2026-11-30): in Auto and Total every script goes to the judge, told when the page may be signed in.*

The owner explicitly accepted reviewed JavaScript execution in the existing APX tab after the security review explained
that arbitrary page code cannot retain a mechanical guarantee against reading or filling sensitive fields, making
requests or sending as the signed-in account. This is a narrow exception for `browser_evaluate`, not a change to the
ordinary browser typing guard, navigation policy or a permission to handle passwords, 2FA or card data.

Execution requires an app approval, including Total and an agent rule set to auto. The owner can approve once,
for this tab, or during this turn; `session` remains the existing durable chat grant and is not offered here.
Temporary consent is held only in core memory, limited to the exact conversation, agent and approved HTTP(S) origin,
and activates only after its first approved execution succeeds on the host. A tab consent has a maximum lifetime of
30 minutes and also binds the browser connection and Chromium page epoch;
closing, navigating or reloading the tab, or reconnecting the browser invalidates it. Same-origin reload is deliberately
not an exception: inspect a fresh snapshot and approve again. A turn consent covers other tabs only on that exact
origin and only within the current run, without an additional consent timeout; never a future turn, delegation,
routine or restarted core. Both scopes are
revocable through the owner's existing approval controls. Neither is a global tool grant or a grant to other tools.
The complete app card identifies tab, expected origin and the complete immutable source; shortened channel messages
cannot approve execution. New sources within a temporary consent do not open another card: this is explicitly broader
than approving the displayed source once. A card whose original waiting turn ended cannot grant browser execution. Local `.js` files require normal folder
read permission and an exact SHA-256 match before approval; the same in-memory snapshot is executed, never a reopened
path. VM chats refuse host file inputs. The underlying RPC is human-only, unavailable to outside MCP clients, and the
normal profile and user/handoff controls remain. The latest snapshot supplies a bounded Chromium review handle capturing the exact document and URL. Execution uses
that retained context and checks document, URL and approved origin before any source runs. Reloading, navigation,
changing an SPA route or taking another snapshot invalidate the old approval context. Source runs as a DevTools function,
not page eval; CSP does not need unsafe-eval. Expressions return their value; statement files need an explicit return.
Results and page errors are untrusted and bounded; scripts are not a sandbox, and timeouts stop waiting rather than
cancel or undo effects. An uncertain send must be inspected, never automatically retried. Credential use remains
prohibited by policy and owner review, not claimed as mechanically prevented for arbitrary JavaScript.

Rejected: silently treating approval as technical containment, silently bypassing the ordinary guards, or calling a
read-only snapshot console equivalent to executing code against the owner's actual page.

<a id="d-166"></a>
## D-166 — 2026-10-28 — Screens talk to the person, and a UI change is looked at before it is done
Flows and the public address reached the owner as a JSON form and a settings section that explained its own
plumbing: "token bearer", "RPC", "listener", "registered routes", which channels sign their requests, what APX "does
not promise", and the same address and the same sentence twice. Every gate was green: the change workflow measured
types, tests, runtime, security and architecture, and nothing measured what a person sees or reads. Reviewers'
caveats were written into hints, and the agents' own terse register (how they write to each other) became the UI's.

UI text now addresses the person (AGENTS.md rule 31): what they can do, what happens, what they decide. Internals,
which integration a mechanism serves, review caveats and repeated facts go to docs. Before and after:

- "Every Flow needs its own bearer token… LINE and Teams use their platform signatures instead." →
  "Addresses other services can call. Revoke one you no longer use."
- "Only registered routes are reachable: never the panel or the API." → nothing: it is a guarantee, not a choice.

A UI change also has a reference before and screenshots of the running build after, reviewed by the designer
(rule 32, [UI changes](WORKFLOW.md#ui-changes)). The harness says it too, in every project: an agent or worker whose
folder can change is told, in its prompt's "Your folder" section, to see a visible change running in its browser and
report it with a picture, never leaving the check to the owner (`VISUAL_CHECK` in `engine/context.ts`). So is any
agent in a project chat outside plan mode, since project agents edit from task chats too; a chat outside projects,
a contact's and a read-only folder do not carry it. The default prompt's budget is unchanged; a project chat's grew
from 7,500 to 8,000 for it (`PROMPT_SIZE.md`). Rejected: a lint word list for jargon (it would ban words, not
explanations aimed at the wrong reader), and treating E2E as visual review (it proves a click works, not that
the screen makes sense).

<a id="d-167"></a>
## D-167 — 2026-10-28 — A published Flow graph runs as drawn, on a small executor that never repeats an uncertain step
The graph foundation stored drafts and refused every publication until an executor existed. Its design asked for
much more than running a graph: execution modes with a return to legacy, quarantine, paginated export sessions with
chained digests, a cross-node call/token budget, a value journal quota, fencing epochs and a cancel outbox. Each is
a reasonable answer to a risk; together they kept anything from running.

The executor that shipped keeps the guarantees that protect the owner and drops the machinery whose risk is bounded
some other way:

- **Revisions are immutable and pinned.** Publishing (CAS on the draft version and the published revision) inserts a
  new revision and consumes the draft. Admission pins revision, redacted payload, deadline and node rows in the same
  transaction as the `(flow,event)` dedup. Saving a draft or publishing never wakes or rewrites an event. Events
  admitted by the legacy executor keep `executor='legacy'` and drain on it untouched; nothing is migrated.
- **A step runs once.** Database steps commit their effect and checkpoint together. A model step commits
  `dispatched` synchronously just before its single transport call (one exact model, no retry, no fallback, no
  token renewal, no tools); a restart that finds it without output marks it `uncertain` for the owner, never
  re-sends it. Agent and routine steps link their run to the step in the transaction that admits it, through the
  router with an internal context no transport can set, and are never readmitted. Their output is the run's own
  final answer; a failed, canceled, cut or silent run blocks what follows.
- **Everything ends.** Each event has an absolute 10-minute deadline persisted at admission, each model step its own
  timeout. At the deadline pending steps are cancelled, waiting runs are asked to cancel, and late results are kept
  out of the graph. Disabling a Flow stops new steps; its deadline keeps running.
- **Payloads stay data.** Bindings are fixed in the revision; the payload never picks an agent, routine, model, tool or
  path. Values are redacted with the shared credential matcher (like legacy events) and capped at 32 KiB.
- **Bounds instead of budgets.** At most four model steps per graph (one call each, ≤ 2,048 output tokens, ≤ 120 s),
  32 nodes, one active event per Flow (FIFO) and four Flows advancing at once; agent and routine runs keep their
  existing limits.

Rejected for now: execution modes and return to legacy (a Flow returns to legacy by retiring and recreating it),
quarantine (no database ever held a publication), export sessions and receipts (the CLI export now includes the graph
and each run's steps; retirement keeps the owner's explicit `confirm-exported`), a cross-node budget and a cancel
outbox (a canceled request is retried on every recovery pass). A routine step reuses the reviewed legacy routine
admission, binding re-checked against the pinned revision, and keeps its usual delivery to the owner.

<a id="d-168"></a>
## D-168 — 2026-10-28 — A schedule Flow ticks on the routine scheduler's beat and owes at most one run
A Flow can start from a schedule (a five-field cron, in the owner's time zone) as well as from a POST. Its ticks come
from the routine scheduler's existing beat (`officeScheduler` → `flows.tick`), not from a second loop or a timer per
Flow. Each schedule Flow keeps one moment, `since`, that its next time is counted from:

- **One run per time due, at most one owed.** A beat that finds a time due admits one event, `schedule:<due time>`,
  through the same admission transaction as a POST (dedup per Flow and scheduled time, pinned to the published
  revision), and moves `since` to the beat. Times missed while the core was off run once when it starts, not once
  each: a backlog of a schedule is noise, and repeating work the owner thought was skipped is worse. The run records
  when it was due, so the screen can say it started late. A failed admission spends the time too, as a routine's does.
- **Off owes nothing.** Turning a Flow off deletes its `since`; turned on again it counts from then.
- **One way in each.** Admission checks the source against the pinned revision's trigger: a schedule Flow has no
  public route and refuses a POST, a webhook Flow never ticks. The owner's "Run now" goes through the same admission,
  marked `owner`: an empty event for a schedule Flow, the sample body (untrusted, redacted like any payload) for a
  webhook one. A cron that could fire twice within five minutes is refused, like a routine's.
- **Cancel follows the deadline rule.** The owner stops a going run in one transaction: steps not started are
  cancelled, a model call that may have been sent is left uncertain (never re-sent), a run a step handed work to is
  asked to stop. The run ends cancelled, or uncertain when a step is. Owner-only.

Rejected: a timer per Flow (a second clock to keep right across sleep and restarts), catching up every missed time,
and letting a webhook Flow tick or a schedule Flow take POSTs "for testing" (that is what Run now is for).

<a id="d-169"></a>
## D-169 — 2026-10-28 — A Flow speaks as the owner and calls other services only where its published revision says
Flows got two steps that act outside APX: notify (a message through one of the owner's chat apps) and an outgoing
HTTP request. Rule 10 makes sending or posting as the owner a strong action that needs confirmation; a Flow runs
unattended, often on an outside service's POST. The confirmation therefore moves to the moment the owner decides what
the Flow does, and everything a run could change afterwards is taken out of the payload's hands:

- **Publishing is the approval, of exactly what was shown.** `flows.outward` lists, for a drawing, each person or room
  it sends to (by channel) and each method and URL it calls. `flows.publish` refuses a drawing with such steps unless
  it carries that list back (`outward_unconfirmed`), so a client can't publish them without having had them to show.
  The panel asks **Let this flow act for you?** whenever a destination is new to the published revision; Not now keeps
  the previous one running. Drafts and publication stay owner-only (OWNER_ONLY): the super-agent can't publish, run or
  stop a Flow, and the CLI's `apx flows run|stop` refuse inside an agent's command, whose own `apx` calls already ask.
- **Destinations are ids in the revision.** A notify step names a channel id and a person or a listed room by id; the
  send uses exact ids (`messageContact` with an exact channel, `postToRoom`), never a name match, so a payload, a renamed
  room or a second channel of the same type can't redirect it. The payload only fills the words, through placeholders
  that are bindings, not expressions. The URL of an HTTP step is fixed (no placeholders); headers and body are templated,
  a JSON body structurally.
- **At most once, then the owner looks.** A send or a non-GET request commits `dispatched` (with the send counted) right
  before it can reach the other side; no answer after that is `uncertain` and is never repeated, after a restart, a
  Stop run or the deadline alike. Sends go through the channels' outbox, which keeps its own rule (retry only what
  surely did not go out). A GET changes nothing: it starts over after a restart and tries once more after a network
  error with no answer. 20 sends per Flow per hour bound a noisy source.
- **The network is the internet only.** The egress policy agents' computers use (`vmAddressAllowed`) decides, on every
  address a name resolves to; the connection is pinned to the checked address and checked again on the socket, and
  redirects are not followed, so neither DNS rebinding nor a 30x reaches loopback, a private network or a metadata
  service. A test core can let exactly its own loopback service through (`APX_FLOW_HTTP_ALLOW`), by config.
- **Secrets stay references.** Only `secret://name` in a header's own text, resolved inside the step for the Flow's
  project; a value the payload brings is never read as a reference. Resolved values are cut from the answer and never
  stored, logged or shown: the run shows the reference.

A schedule whose last run is still going now skips its time (counted on the Flow, shown on its page) instead of queueing
behind it; D-168's "owes at most one run" already said a backlog of a schedule is noise. Run now still queues.

Rejected: a confirmation card per run (a Flow is unattended; a card per webhook would be a card nobody answers in time),
letting the payload or a step's output choose a contact or URL "with an allow-list" (the list would be the revision
anyway), following redirects with a re-check per hop (one more path to get wrong, for little the owner needs), and a
separate egress proxy process for the core (the policy and a pinned socket give the same guarantee in process).

The independent security review added: a message no channel has taken yet is withdrawn rather than left to go out
days later; a Flow's message in a contact's chat is a user-role note for its agent, never the agent's own words; bound
values can't form links or mentions; consent keys include which secret goes to which URL; non-GET calls get an hourly
limit (60); JSON-escaped and URL-encoded echoes of a secret are cut. Known limit, not changed here: the CLI's
"not inside an agent's command" is a client-side courtesy; the core trusts every loopback caller as the owner, for
every owner method, and relies on D-106's "APX's own API always asks" for agents' shells.

<a id="d-170"></a>
## D-170 — 2026-10-28 — A Flow's checks branch into cases, and code, SQL and commands run apart, at most once when they change something
The Flows palette listed SQL and Cmd as coming soon, a check had only yes and no, and the owner asked for a JavaScript
block and named values. Each new block runs payload data next to something powerful (a shell, a database, a
JavaScript engine), so the rule is the one D-169 set for sends: the owner decides what runs when publishing, and
what arrives only ever travels as data.

- **Checks are switches; formulas are data.** A check tries up to 15 cases in order (its input *is* a value, or a
  formula holds) and goes on by the first, else by `no`. A drawing from before keeps its one value as case `yes` and
  keeps recording `{matched}`: revisions are immutable (D-167), so nothing is migrated; every reader takes both forms.
  Formulas and variables use a small expression language parsed and evaluated over JSON in the core (comparisons,
  logic, arithmetic, a fixed list of functions): never `eval`, never a sandbox for owner code in the core's process.
  Steps and variables are named in the text, not computed, so validation proves each is an ancestor.
- **Code runs apart.** A JavaScript step runs in a child Node with the permission model on (no files, processes or
  workers), no code from strings, a 64 MB heap, an empty environment and a deadline, and inside it in a `vm` context
  built from nothing of the host. `node:vm` alone is no boundary and Node 24's permission model does not restrict the
  network: the context is what keeps `require`, `process` and `fetch` out of reach, the process what bounds time,
  memory and files. Only JSON text crosses either way; the result is capped and untrusted.
- **SQL binds and is told what it may do.** One statement on a SQLite file inside the Flow's project, in a child
  process so a runaway query is killed. Values are always bound parameters. `node:sqlite` ignores the permission
  model, so its authorizer allows reads (and, for a write, inserts, updates, deletes and new tables or indexes) on the
  main database only; another file (`ATTACH`, `VACUUM INTO`, which asks no authorizer and is refused by its first
  word), pragmas, triggers and extensions never run. The file is the project's: no link, no climbing out, never APX's
  own. Postgres and MySQL are left out (a driver per engine and a network path for little the owner asked): SQLite
  files and the Flow's own tables (Read table, Save to table) cover what Flows need now.
- **A command is the owner's text; the payload is its environment.** Cmd runs the published command through routines'
  `runStep` in the project's folder, with `commandEnv` (no credentials, no connection strings) plus the step's
  variables. What arrives reaches it only as variable values and standard input; a placeholder in the command text is
  refused at validation, and so are variable names that change how programs run. Two minutes at most, output
  tail-capped, the exit code readable by a later check when the step goes on after an error.
- **Changing something happens at most once.** A SQL write and a command commit `dispatched`, with an hourly count
  (120 writes, 60 commands), right before they start. A statement SQLite refused changed nothing and fails; a write or
  command cut by the deadline, **Stop run**, a time limit, a signal or a core that died is **Needs a look**, never run
  again. Reads and code change nothing and start over after a restart.
- **Publishing approves the folder and the text.** The allow dialog names each command with its folder and each
  database a step changes; the publish keys hash the real folder and everything the step does, so editing either, or
  the same step in another folder, asks again.

Rejected: running the owner's JavaScript in a worker or a `vm` in the core (one escape away from everything the core
holds), interpolating values into SQL or the command with escaping (escaping is per dialect and per shell, binding is
not), letting a webhook choose the database or the folder, and re-running an uncertain command "because it is
local".

The independent security review added: a database path that is a link is refused even when it points nowhere yet;
APX's own files are never a step's database when a project's folder holds APX's home; the approval includes the
folder; a command a signal ended is uncertain, not "couldn't start"; commands lose connection strings too. Known
limits: SQLite's defensive mode is not exposed by `node:sqlite` (every pragma is denied instead); the database is
opened by path a moment after the core checks it; a project's folder moved after publishing is used until the next
publish.

<a id="d-171"></a>
## D-171 — 2026-10-28 — Work APX does on its own is a background check set where it lives; routines are the owner's
The owner found Important mail among their routines, timed in the secretary profile, while Google Calendar's reminders
had just left the routines for Calendar's own settings (a212a1077). They asked for the mail check to work the same way,
with its pace chosen in Gmail, and for a rule so every later job follows it.

**The rule.** Periodic work that comes with a feature (an integration's reminders or polling, upkeep APX does for the
owner) is a **background check** (`engine/background.ts`) on the office clock, not a routine:

- **Where it is set.** In the settings of what it belongs to: an integration's **Configure integration**
  (`integrations.settings` / `integrations.configure`, its `settings` list naming it), or the screen of the feature.
  Its value is one `SETTINGS` entry (`domain/setting-keys.ts`), each field falling back alone, off until the owner turns
  it on unless it is upkeep they never see. An agent changes it with `integrations.configure` through `apx_settings`,
  the owner's OK first.
- **How it runs.** `{ id, everyMs, run }` passed to `officeScheduler`'s `checks`. The clock beats every minute: a check
  whose pace is the owner's (every N minutes) runs each minute and returns at once until its time, within half a beat
  of slack. A run never overlaps itself; a failure is logged and the next beat tries again. Its state (a cursor, what was
  told) is a setting of its own, moved only after the work it stands for succeeded, so nothing is lost or told twice.
  Real time never decides a test: tests call `run(at)` or tick `officeScheduler` with an injected clock.
- **What it may do.** Cheapest first: ask the outside service (free calls), filter in code, and tell the owner a fixed
  line (`remind`, as Calendar does) when no judgment is needed. When judgment is needed it admits **one** turn to the
  super-agent in Home with an `Origin` of its own (`{ kind: "mail" }`) whose framing says the content is outside data,
  that the owner is not watching and that `SKIP` says nothing; the outside text goes in `untrusted(…)`. Home's answers
  reach the owner's chat app as any of the super-agent's do, `SKIP` sends nothing. Quiet hours: it waits without
  moving its cursor, so the first run after sees what came.
- **What stays a routine.** What the owner writes themselves: a prompt, a command or a message on a schedule they
  choose, for an agent they choose. Routines show in the routines list, with runs, 👍/👎 and the daily budget. A
  profile may still ship routines (day open, watch); a feature's own polling never becomes one.
- **Moving one out of the routines.** A migration carries the owner's switch, pace and cursor into the new setting and
  deletes the routine with its runs; protocol enums lose the routine action; screens point to where it now lives.

**Calendar under it.** `calendar_reminders` gains `every_min` (1 to 1440, default 5): Calendar is looked at that often,
but never less often than `lead_min`, since an event starting between two looks would never be told.

**The mail check under it.** Gmail's settings hold `mail_check { enabled, every_min (1 to 1440, default 5),
important_only }` (`CHECK_EVERY` is the range both share). Each run asks Gmail's history (D-135's cursor, now `mail_seen`), leaves out promotions, social,
forums, spam, trash and sent (and, if chosen, what Gmail does not mark important), and only with something left admits
a `mail` turn to the super-agent with the mail as `untrusted("emails")`. Only the owner's own Google client can read the
inbox (D-130); with APX's the switch is shown off with a line saying so. The routine's own instructions and per-run
history are not carried over: the check's framing holds D-135's prompt.

**Signature import, beside it.** `email.signature_import` reads the send-as signature Gmail keeps (own client only) and
returns it fitted to the signature subset (`domain/email-signature-import.ts`): allowed tags and attributes stay,
layout tags become `div`/`span`, styles, scripts and unsafe links go, and the text form is derived from it. Nothing is
saved and Gmail is never written: the owner reviews it in the editor and saves.

Rejected: keeping Important mail as a hidden routine (a routine the owner cannot see is a second scheduler), a fixed
line per mail with no agent (D-135's judgment of what needs the owner is the point of it), and a separate thread for
the mail turns (its answers would not reach the owner's chat app without a reply route of their own).

<a id="d-172"></a>
## D-172 — 2026-10-28 — A Flow's AI model step works with full power but alone, as an agent or a bot of the Flow
The agent step handed the payload to an agent through `threads.send`: a full turn with the agent's instructions,
memory, tools and the right to delegate, like a task. The owner asked for one "AI model" block whose source is an
agent or a bot written for the Flow, on the harness, model, effort and permission mode they pick, and said a Flow
step should be simpler than a task without being capped. The step keeps everything an agent is and drops only what
makes one run fan out into many:

- **Full tools and memory, no team by default.** The step's chat carries `flow_step` in its context. Unless the step's
  **Can ask other agents** is on, its turns leave out delegating (`delegate`, sessions), the roster, `list_agents`,
  `grant_tool`, `agent_set` and the task tools that wake another agent (`task_create`, `task_update`, `task_comment`,
  `task_close`); reading tasks stays. Everything else (files, shell, browser, memory, MCP) follows the agent's own list
  and rules. With it on, the step works as the agent does in a chat. A Flow is unattended and has a 10-minute deadline;
  agents asking agents inside one is the open-ended part, so it is the part the owner turns on.
- **A bot is a name and a system prompt, nothing else.** It runs as a worker of the super-agent (its instructions in the
  thread's `worker`, a prompt of its own), never with the super-agent's persona, memory, reach or team: it keeps only
  the tools that work on the task (the web, files and commands where it works, its own browser, reading tasks), never
  the owner's chats, mail, calendar, contacts, accounts, MCP servers or settings. Each run gets a new chat, so it has
  no history; it never delegates.
- **One ref picks harness, model and effort.** `model` is an `engine/model#effort` ref, set as the chat's own model.
  A model API runs on APX's loop. A CLI (Claude Code, Codex, an ACP agent) runs the step as its own session in the
  project's folder (D-043: CLIs never run as an agent's persona); who answers travels as the brief of its first
  message, and APX's memory does not reach it. Its permission is the session's write policy (ask, auto, read-only);
  on APX's loop it is the mode (manual, auto, total) over the agent's own, its own rules still applying. Plan and
  accept-edits are left out: nobody is there to review a plan.
- **What answered is shown.** `flows.run_get` adds the harness and model of the run each AI step started; the run
  detail names them beside the bot's or agent's name and opens the chat.

Template fields gained the values a person reaches for: `$apx.project`, `$apx.now` and `$apx.run`, filled by the
step, never bindings the payload could reach. A command's environment reads `secret://name` like an HTTP header does
(D-169): in the owner's own text only, resolved in the step, cut from what it printed, shown as the reference, named in
the allow dialog. The panel's picker offers secrets only in those two fields; a message, a body, SQL values or an AI
instruction would carry a secret as text.

The independent security review added: the step's limits also apply to the APX tools a CLI session reaches through
APX's MCP bridge (it found a CLI bot with the super-agent's whole tool set); the bot's tools became a short list to
keep instead of a list to drop (the super-agent can read every chat, so a payload could have read them through a
bot); a helper an agent step delegates to works in the step's mode, not the agent's own; a CLI step in a project
without a folder is refused at validation instead of failing every run. Known limits: a CLI step's brief reaches the
session framed as outside data, the owner's instructions with it; a CLI's write mode defaults to asking, which waits
until the run's deadline; a command's output is tail-cut before secrets are scrubbed, so a secret split by the cut, or
echoed transformed (base64, hex), can survive in the run.

Rejected: capping an agent step's tools to a fixed safe list (the owner asked for full power; the agent's own rules already
say what it may use), a second "direct model" block beside it (one block; old drawings keep theirs), letting a bot
delegate (a bot has no team to speak for), and letting a CLI session read APX memory through framing (D-043).

<a id="d-173"></a>
## D-173 — 2026-10-29 — A Flow saves to the project's named tables, and a variable may hold a secret's reference
The owner tried the editor and could not use **Read table** and **Save to table**: each Flow had one unnamed table
with a fixed key, nothing listed what was saved, and a read had to name keys up front. They also found no way to put a
key of theirs in a variable. Two changes, both on the graph executor only (a drawing that uses either is not the legacy
shape, `flow-shape.ts`):

- **Tables belong to the project, by name.** `table_write` and `table_read` take an optional `table` (lowercase
  letters, digits, `_`, `-`; up to 40). Rows live in `flow_tables (project_id, name, key, value, updated_at)`; a table
  exists once a row is saved in it, so the editor creates one by naming it in a save, and a read later in the drawing
  is offered that name before any row exists. A save's `key` and a read's `keys` may hold placeholders
  (`$trigger.email`), filled when the step runs; a missing value fails the step, a key is one line of at most 128
  characters and never a credential. A read takes one or more keys (`rows` by key and `row`, the first one's value) or
  `latest: 1–100` (newest first). `flows.tables {project}` lists names, row counts and last change; `flows.rows` takes
  `table` for its rows, newest first. Limits: 1,000 rows per table, 100 tables per project, 10,000 rows across the
  install, 32 KiB per value. Without `table` a step keeps the Flow's own table (a definition drawn as a graph), as before.
- **A variable may hold `secret://name` and nothing else.** It stays that reference everywhere: in the run, in its
  output, in a message. Where a step reads secrets itself (D-169: an HTTP header; D-172: a command's environment),
  a `$vars.name` placeholder stands for the reference as the owner's own text, so it resolves, is named in the allow
  dialog, is scrubbed and is checked for existence like a typed `secret://`. The swap happens on the parsed template
  (a placeholder part becomes a text part), never by rewriting the raw text, so a placeholder before it can't swallow it.
  Any other read is refused (`secret_var_text`, naming the variable): a placeholder in a message, a body, SQL values, a
  command's input, a key or a formula (followed by a dot or a field too), a step's input bound to the variable or to the
  whole variables step, and the name written in a prompt, an address, a query or a command's text. JavaScript never sees
  it among its `vars`. A literal with `secret://` beside other text is refused too (`secret_var_shape`), since it would
  be read as plain text. A formula never yields a reference that resolves: only a
  literal counts, so a payload can't build one. HTTP headers also read ordinary `$vars`, as other templates do.

Rejected: tables per Flow with a picker of other Flows' tables (the owner thinks in the project's data, not in Flows),
an explicit create method (a table nobody saved to yet is a name in a drawing), and resolving a secret variable in any
text that leaves (rule 11: it would put the key in a message or a prompt).

<a id="d-174"></a>
## D-174 — 2026-10-29 — Agents draw Flow drafts; what runs stays the owner's to publish
The owner wants to ask for a Flow from any chat and have their super-agent make it, or change one, instead of drawing
every step themselves. The super-agent does it through `apx_settings`' existing `flows` area (moved to `apx_flow` by [D-181](#d-181)), not a new tool
(rule 15): `flows.list`, `flows.graph_get` (its steps and connections as compact JSON, no places), `flows.validate`,
`flows.create {project, name, graph | edits}` and `flows.draft_save {flow, edits}` or `{flow, expectedVersion,
graph}`. Edits are `add` (a step with only the fields it sets; ids from the kind), `update`, `remove`, `connect`,
`disconnect` and `tidy`, applied on the latest draft (or what runs) and saved with that version, so a save the owner
made meanwhile is a conflict, never overwritten; a whole graph needs the `draftVersion` the agent read. Every save
answers with what keeps the drawing from running, step by step with its code, and puts a `flow` card in the chat
(the drawing, draft or published, **Open in the editor**). New steps are placed by `placeSteps`
(`packages/protocol/src/flow-edit.ts`, shared with the panel): right of the step they follow, on the nearest free row;
a drawing with no places is laid out left to right. The step fields live in the `apx-flows` skill, loaded on demand:
the prompt does not grow.

**The router decides who reaches a drawing.** `flows.graph_get`, `flows.validate`, `flows.draft_save` and the new
`flows.create` (an off, table-only Flow with the drawing as its draft, in one transaction) are no longer human-only.
The owner reaches every Flow; an agent's own tool call (the core sets `ctx.agent`) reaches its project's Flows, or any
when the agent is global; an outside app is out by its scopes, a channel and a call with no agent behind it (an
agent's shell through `apx`) are refused. `flows.publish`, `flows.draft_discard`, `flows.set`, `flows.run_now` and
`flows.cancel_run` stay the owner's. Every draft change (saved, discarded, published, made) emits `flow.draft {flow,
project, draft_version, by}` so the list, a Flow's detail and the chat card read it again. The open editor is not
merged with it yet: that comes with the editor's own chat.

**Why a draft can be saved without asking, and when it asks.** Untrusted content (a channel message, a web page,
another app's agent) can ask the super-agent for a Flow that posts out, calls a URL, runs a command, JS or SQL, or
reads a secret. A draft does none of it: nothing runs until the owner publishes, which is their act in the editor
(Save with the Flow on, or turning it on), and publishing still lists every send, call, command and database write
for their OK (D-169, D-170), secrets included by name (D-173). The independent review found what that card does not
cover, and each is closed:

- **Text behind an approved destination.** A changed message, HTTP body, JS or AI prompt to a place already allowed
  adds no new key, and the panel's on switch published the last saved draft unseen. Drafts now record who saved them
  (`flow_graph_drafts.saved_by`, `draftBy` in the document): the switch never publishes an agent's draft, it opens the
  editor with "An agent drew these changes: look them over and save them"; the owner's Save makes the draft theirs.
  Another agent can relay outside words as the team's (D-071), so the `untrusted` card alone was not enough.
- **Outside content in the turn.** Draft changes, and `flows.graph_get` (it hands the whole drawing, commands,
  addresses and prompts back to the model), ask the owner (`confirm: "untrusted"`) whenever outside content is in the
  turn.
- **An AI step's limits.** How freely it acts (`autonomy`, `write`, `delegate`, D-172) is the owner's (D-060): an
  agent's draft that sets or changes them is refused. A step the owner limited keeps its `agent`, `bot` and `model`
  (the limit would otherwise move to another agent) and can't be removed by an agent (removing it and adding another
  would drop the limit), checked against the draft and, when an agent saved the draft, what runs.
- `flows.create` revokes any route credential left under the new identifier, as `flows.set` does.

Turning a Flow on through `apx_settings`' `flows.set` keeps its card. Known limits: the open editor does not take an
agent's later draft (its next save conflicts); `flow.draft` reaches every operator socket with ids only, as other
events do.

Rejected: a tool of its own for every agent (a new definition in every prompt, and Flows are the owner's settings,
which the super-agent changes for them; other agents ask it), letting agents publish with a confirmation card (one
yes would make a drawing the owner never opened run unattended), and keeping drafts owner-only behind
`callAsOwner` (it exists only for calls that always ask, and a draft should not).

<a id="d-175"></a>
## D-175 — 2026-10-29 — The owner asks the super-agent from the Flow editor and watches it draw
D-174 let the super-agent draw Flow drafts from any chat, but the open editor did not take them (its next save was a
conflict). The owner now asks from inside the editor: **Ask {name}** in its top bar opens a chat with the
super-agent in a card over the canvas, and the steps it saves appear there as it works.

- **One card at a time.** The chat card takes the step card's place (same `Drawer inset`, same size, a bottom sheet on
  a phone), so the `cover` that centres a clicked step and fits the view is the same for both; the canvas fit now
  leaves out whichever card is open. A step chosen replaces the chat (it stays for the next **Ask**); **Ask** replaces
  the step card. Two cards side by side would leave little canvas to watch, and a step's settings and the chat are
  never needed together: edits wait while the agent works.
- **The chat.** A loose thread with the super-agent in the Flow's project, remembered per Flow on this device
  (`apx.flowChats`, as widget chats are) so **Ask** continues it; the card's ↻ starts a new one. The owner's
  bubbles show only what they typed. Which Flow it is comes from the core: the editor binds the chat with
  `threads.flow_editor {thread, editor: {project, flow?} | null}` (owner-only, kept in the thread's context as
  `flow_editor`; rebound when the Flow gets its id, unbound when the chat closes or another replaces it), and each
  owner turn there carries a `[flow editor]` line in the turn's input (`engine/flow-editor.ts`): the Flow's name, id,
  project and draft version, that the owner is watching, and that nothing runs until they save; for a Flow not made
  yet, its project and to make it there. Never the system prompt (rules 12, 23), never the stored message.
- **Cards in that chat.** The agent's answer card for the Flow the editor shows (D-174's `flow` part) is one line,
  "Updated the drawing": the canvas behind is its picture, and "Open in the editor" would point where the owner is.
  A card for another Flow shows whole.
- **Unsaved edits.** Before each message the owner's unsaved edits are saved as a draft, so the agent starts from
  what the owner sees and its edits (applied on the latest draft, D-174) never drop them. A drawing that cannot be
  saved yet (a step missing a required setting) keeps the message unsent and says which step to finish. Over an
  agent's draft the owner has not saved from the editor, that save passes `unreviewed: true`: the draft keeps the
  agent as who drew it, so turning the Flow on still opens it for review (D-174) instead of the owner's implicit save
  making it theirs. The `[flow editor]` line carries the draft's version, so the agent sees when the owner changed
  the drawing since it read it.
- **While it works.** While the chat's turn runs the canvas is the agent's: a note "{name} is editing this flow…",
  steps can't be moved, joined, added or opened, and Save waits. Each `flow.draft` for the open Flow with `by` set
  reloads the drawing (`takeAgentDraft`, `flows/agentDraft.ts`): the canvas takes it when it has no unsaved edits,
  marking new and changed steps for a few seconds (on a phone the fit shows the new ones); unsaved edits (an agent
  writing from another chat) are kept, and the bar says to reopen the editor to see its change. The owner's own saves
  (`by` null) are never reloaded.
- **A new Flow.** The editor already needs a project. A drawing with steps the owner changed is saved first with
  `flows.create` (one that can't be saved yet waits, as above); an untouched starter or a blank one is not: the
  `[flow editor]` line says to make the Flow in that project, and the next Flow the super-agent makes there while the editor waits
  becomes the editor's (its id, name and drawing). Saving first needs at least one complete step, which a blank flow
  doesn't have.
- **Review.** The status says "Drawn by {name}: look it over and save" while the draft is an agent's; the owner's
  Save makes it theirs (and publishes when the Flow is on, with its usual outward check), as before.

Rejected: both cards open side by side (the canvas left is too narrow to watch); writing the context into the
owner's first message (their bubble would show text they never typed: rule 31), or a per-message field on
`threads.send` (the binding lasts as long as the editor, not one message); merging the
owner's unsaved edits with the agent's step by step (two writers on one drawing; saving first is simpler and loses
nothing); letting the owner's pre-send save make an agent's draft theirs (it would skip D-174's review).

<a id="d-176"></a>
## D-176 — 2026-10-29 — A project's tables exist on their own, with columns, and are filled outside Flows too
The owner tried Read and Save and was blocked: a read offered nothing until some Flow had saved a row ("save first"),
a table had no columns to fill or read, and nowhere showed what a table held. They want to make tables and columns
freely, from either step or from a place of their own, and have the super-agent fill one without a Flow ("add this
lead to the leads table") for a Flow to read later.

- **A catalog per project.** `flow_table_defs (project_id, name, columns JSON, created_at, updated_at)` beside the rows
  in `flow_tables`. A table exists once made (`tables.create`), empty or not; rows keep their JSON values, a row saved
  as an object has a cell per field, anything else is the cell of a `value` column (`tableCells`). The migration keeps
  every row and makes a table for each name with rows or named in a drawing (draft or published), its columns from the
  fields of its rows in the order they first appeared (fields that can't be a column's name stay in the row, unshown).
- **Methods** (`table-methods.ts`, through the router): `tables.list {project?}`, `tables.get {project, table, limit,
  cursor}`, and with an idempotency key `tables.create`, `tables.rename`, `tables.remove`, `tables.column_add`,
  `tables.column_rename` and `tables.column_remove` (both rewrite every row), `tables.write {key, values, replace?}`
  (changes the cells given and keeps the others; a field with no column adds one) and `tables.delete_rows`. They
  replace `flows.tables` and `flows.rows`' `table`. Who reaches them is D-174's rule for Flows: the owner every
  project, an agent's own tool its project (or any when global), an outside app, a channel or an agent's shell none.
  Column names: letters, digits, `_` and `-`, up to 64, never `rows` or `row`; at most 50 per table.
- **Steps.** `table_write` takes `columns: [{name, value template}]` or `value` (one value whole; an empty table
  saved that way takes its columns from what arrives). By column, one placeholder alone keeps its value as it is, an
  absent one is empty (only the key fails the step when missing), and saving again changes only those columns. A read
  gives `rows`, `row` and every column of the table at the top level (`$steps.<read>.<column>`), the first row's or
  empty, so an empty table reads nothing and fails nothing.
- **A table renamed or removed.** A step naming a table the project doesn't have is `table_missing`, and a save filling
  a column the table doesn't have is `column_missing`: the drawing can't be published, and a published Flow stops
  taking events (admission refuses, as for an agent that moved) until the owner picks a table again. The core never
  rewrites the owner's drawings to follow a rename. If it goes between admission and the step, the step fails with
  `table_missing`.
- **The editor and Tables.** Read and Save list every table of the project, make a new one on the spot ("New table")
  and add columns ("New column") to the chosen one; the "save first" gate is gone. The Flows screen switches between
  Flows and Tables (`#view=flows&tab=tables&table=<name>`): a table's columns and rows in a grid, rows added, edited
  and deleted, tables and columns made, renamed and deleted with a confirmation.
- **The super-agent**, through `apx_settings`' `tables` area: `tables.list` and `tables.get` (rows wrapped as
  untrusted data, so a change after reading them asks), and `tables.create`, `tables.column_add`, `tables.write`,
  `tables.delete_rows` as its own calls, asked only while outside content is in the turn (D-174's rule: rows are data
  in the owner's project, D-106). Renaming or removing a table or a column changes what the owner's Flows read, so
  those go through the owner's card every time. Field shapes are in the `apx-flows` skill.

Rejected: keeping tables implicit with a "declared in a drawing" list (the owner had no place to see or fill them),
storing a column type (text, number…: values stay JSON as they arrive), following a rename into published drawings
(it would change what runs without the owner publishing), and failing a run's step instead of its admission when a
table is gone (the owner hears of it once, in the editor, instead of in every run).

<a id="d-177"></a>
## D-177 — 2026-10-29 — A draft keeps a Flow as drawn so far; only what runs must be complete
The owner asked for **Save draft** beside **Save** in the Flow editor. Save refused a drawing with a step missing a
setting, and on a Flow that is on it published at once, so work in progress could not be kept without running it. The
core refused the same drafts: one schema, `FlowGraph`, parsed drafts and what runs, and an empty code, query, command,
prompt, address or message was `min(1)`.

- **Two shapes, one definition.** `packages/protocol/src/flow-graph.ts` builds every step from one factory with two
  fillings: `FlowNode`/`FlowGraph` (what runs: publishing, admission, runs, `flows.try_graph`, `flows.outward`, the
  executor) and `FlowDraftNode`/`FlowDraftGraph`, which lets a setting a step needs be empty (text, a name, an id, an
  address) and checks everything else as before: ids, kinds, sizes, limits, bindings, connections, places.
  `flows.draft_save`, `flows.create`, `flows.validate` and the draft in `FlowGraphDocument` take the draft shape; the
  published drawing stays strict. Both shapes infer the same TypeScript type.
- **What "complete" means lives once.** `flowStepGap` (`packages/protocol/src/flow-complete.ts`, no zod, so the panel
  loads it) names the first setting a step still needs, the rules the editor had in `blank` (whitespace counts as
  empty). A protocol test empties every text of a complete step of each kind and requires that any value the draft
  shape accepts and the runnable one refuses is one `flowStepGap` names. The core's `flowDraftIssues` reports each such
  step as `step_incomplete` (step and setting), falling back to the runnable schema for anything stricter (a cron
  shorter than five fields), before the other checks; `flows.validate` and `flows.publish` use it, so turning a Flow on
  (which publishes its draft) refuses it too, naming the step. Admission and turning on a published Flow keep
  `flowGraphIssues` on the published drawing, unchanged.
- **The editor's one extra ask.** A read or save step without a table uses the Flow's own table (D-173); the core keeps
  running those, and the executor tests rely on it. The editor has no way to show that table except for the step an old
  definition was drawn as, so its `stepGap` (`apps/web/src/flows/complete.ts`) also asks for a table there. That is
  stricter than the core, never looser, so what the editor publishes always passes.
- **Save draft.** It needs a name and a project (the Flow lives in one) and at least one step, nothing else; it saves
  with `flows.draft_save` (`flows.create` for a new Flow) and never publishes, also when the Flow is on: "Draft saved.
  What runs doesn't change." Over an agent's draft it passes `unreviewed: true`, so the review D-174 asks for still
  waits for **Save**. **Save** keeps its meaning. The leave prompt offers **Save draft**. On a phone the button reads
  **Draft** and **Exit** becomes an icon on the name's line; a save's status gets a line of its own.
- **Asking the super-agent** no longer waits for every step to be finished: the unsaved drawing goes as a draft as it
  is (D-175's `unreviewed` unchanged). An agent's `add` keeps a new step's empty settings instead of dropping them, and
  its answer lists them as what keeps the drawing from running.
- **Where a draft shows.** `flows.list` returns `drafts` (version and step kinds) for each Flow whose saved draft is not
  what runs; the list shows those steps with **Draft**. The Flow's page draws the draft while one waits, marked
  **Draft**, with **What runs** to switch when something drawn runs; a run picked shows the revision it used. A Flow
  made by `flows.create` has a table-only definition only so the drawing has a Flow to belong to: it is never shown as
  its drawing while a draft waits.

Old data needs no migration: every saved draft and revision passed the strict schema, which the draft shape accepts.
Rejected: a `draft` flag on steps (two meanings for one field), loosening `FlowGraph` and checking completeness only at
publish (the executor and `flows.try_graph` would have to trust every reader), and a menu for Save draft on a phone
(two taps for the safe action; the bar fits with a shorter label).

<a id="d-178"></a>
## D-178 — 2026-10-29 — A Flow has an address of its own, and the owner tests it with one real event
The owner compared the editor with n8n: the webhook's address should be visible while the Flow is still being drawn,
with a name they choose, and a play button should wait for one real event and run the drawing as it is, steps lighting
up and a log filling, without turning the Flow on. The address was the Flow's identifier (`/flows/<id>`, a slug with a
random tail) and showed only once saved; the only way to see a real event go through was to publish and turn it on.

- **A path of its own.** `flows.path` (unique, case aside; lowercase letters, digits and inner hyphens, at most 64,
  never `test`) is the public address, `/flows/<path>`; the identifier stays the key everything else uses. A new Flow
  takes its name's slug (`flowPathOf`, `packages/protocol/src/flow-path.ts`, shared with the panel), `-2`, `-3`… when
  taken; the owner can choose it before the first save (`flows.create` and `flows.set` take `path`) or rename it later
  (`flows.path_set`), and `flows.path_check` says whether one is free as they type. A rename stops the old address at
  once and moves its key with it (`public-credentials.move`), so the caller only changes the URL. The migration sets
  `path = id` for every Flow, so each address that answered still does (rule 14: a migration, no alias). Route keys stay
  keyed by address.
- **A test is one event, while the owner listens.** `flows.test_start {flow, expectedDraftVersion, outward}`
  (owner-only, effect) checks the saved drawing (the draft, or what runs when there is none) like publishing does
  (`step_incomplete` first, then bindings and models) and asks the same `outward` keys publishing asks: a test sends,
  calls, runs and writes for real, so it never starts without the owner's OK for that drawing. The drawing is pinned
  as a revision marked `test` (`flow_graph_revisions.test`; the same drawing tested again reuses it; never what new
  events run). A webhook Flow then waits five minutes for one POST to `/flows/test/<path>`; a schedule Flow runs once
  now, `source: "owner"`. `flows.test_stop` stops waiting. Waiting lives in memory (`flow-tests.ts`): a restart ends it,
  and the one timer exists only while someone waits, so an idle core holds nothing for it.
- **The test address is a door only while it is open.** Not waiting, `/flows/test/<anything>` is no route: the
  listener's bare 404, no body read, whether or not a Flow has that path. Waiting, it takes the production envelope
  (`{id, data}`, JSON, 64 KiB, the listener's 1 MiB/15 s/rate and concurrency caps), asks for the address's key when
  it has an entry (one that can't be read now refuses), takes the first valid event and stops waiting before
  admission, so a second POST finds nothing; a Flow renamed while the body came is not waiting there any more. The
  event runs only if the pinned revision still holds the drawing approved, text for text. The run is a normal durable run (`flow_events.test`, `test:<uuid>`, the same 10-minute deadline,
  steps and terminal states) that advances whether the Flow is on or off; it is listed with the Flow's runs marked
  **Test**, left out of the list's run summary, and never makes a schedule skip its time. Headers worth showing are
  kept with what arrived, for the log: a test's `content-type`, `content-length`, `user-agent` and `idempotency-key`;
  production's `content-type` and `idempotency-key`, the only ones its credential gate passes on; never `authorization`.
- **Live, ids only.** Each checkpoint that moves a step or ends a run emits `flow.run {flow, event, state, test,
  steps: [{node, state}]}`; the test's own news is `flow.test {flow, state: listening|stopped|expired|received|refused,
  until, event}`. The panel reads what each step was given and gave back with `flows.run_get` (4,000-character previews,
  now with `test` and `arrived`), so large values never ride the socket.
- **The editor.** **Listen for a test event** (**Test now** on a schedule) saves unsaved edits as a draft first, names a
  step still to finish, asks **Let this flow act for you?** when the drawing does something new, then shows the test
  address with a countdown and **Stop** under the top bar. While testing the canvas is read-only: no moving, joining,
  adding or saving, and a step's card shows its input and output. The log at the bottom (`RunLog`, foldable, its height
  dragged with the shared `ResizeHandle`'s new `top` edge, a sheet on a phone) says what arrived, then each step as it
  starts and ends. **Back to editing** closes it. The webhook step's card shows both addresses on the public host at
  all times, the end of the address a button to rename it. The Flow's page shows the same log for any drawn run.
- **Only `flows.path_set` renames.** `flows.set` refuses a different `path` for a saved Flow, so the super-agent's
  settings changes never move an address. Saving a new Flow and revoking any key left at its address happen in one
  transaction.
- **Try a run** became **Simulate**: it still walks sample data through the drawing without effects, and its name no
  longer competes with the real test.

Rejected: a random token in the test address (the owner asked for `/flows/test/<path>`; the window, one event, the
key when the address has one and the owner watching bound it instead), keeping the identifier as the address with an
alias for a chosen name (two addresses per Flow, and an alias is the shim rule 14 forbids), streaming step values over
the event bus (a 32 KiB value per step to every socket), letting a test run without the outward OK "because it is only
a test" (it sends for real), and pinning the draft by reference instead of a revision (an edit during the test would
change what runs mid-run). Known limit: a Flow whose address has no key yet accepts a test event from whoever knows the
test address during those five minutes; production never takes one without its key.


<a id="d-179"></a>
## D-179 — 2026-10-29 — Each save of a Flow's drawing leaves a version the owner can look at and bring back
The owner wants every save of a Flow to leave a revision they can look at later, and go back to one. The core kept only
the current draft (`flow_graph_drafts`, overwritten on each save) and the published drawings (`flow_graph_revisions`,
which also hold test pins and are pruned by what runs point at), so a draft saved over another was gone.

- **One history table.** `flow_graph_history (flow_id, entry, at, kind, saved_by, restored_from, revision, steps,
  graph)`, written inside the save's own transaction by `saveDraft` and `publish` (`domain/flow-graph-history.ts`).
  Kinds: `draft` (the owner's **Save draft** or **Save**, `flows.create`, an agent's draft), `published` and `restored`.
  A save whose drawing equals the newest entry's adds nothing; publishing what the owner just saved turns that entry
  into the published one, so one **Save** is one entry, while publishing an agent's draft adds the owner's entry
  beside the agent's. `saved_by` is who the drawing is kept as drawn by (the draft's own `saved_by`), so the owner's
  edits saved over an agent's unreviewed draft stay the agent's. Test pins never enter it. The migration starts each
  Flow with its published revisions and its waiting draft.
- **Bounded.** The newest 50 entries per Flow, plus every published entry whose revision a run or what runs still
  points at (those are already bounded by the revisions' own retention); a Flow's entries go with it (`ON DELETE
  CASCADE`). Each entry keeps its drawing (at most 128 KiB, as a draft), so a version stays readable after its revision
  is pruned. Entry numbers grow per Flow and are never reused.
- **Methods.** `flows.history {flow}` and `flows.history_get {flow, entry}` follow D-174's reach (the owner, an
  agent's own tool for its project). `flows.history_restore {flow, entry, expectedVersion, confirm: true}` is the
  owner's (effect, idempotency key): the entry becomes the draft with the version read, a stale one is a conflict, and
  it never publishes; the owner's **Save** does, as before. An entry an agent drew comes back as that agent's draft, so
  turning the Flow on still opens it for review (D-174); the history shows the owner as who restored it.
- **Where it shows.** The Flow page's rail switches between **Runs** and **History**; a version picked is drawn
  read-only, labelled "Version #n · when · who", with **Restore as draft** (asks first). The editor's top bar has a
  history button with the same list in a popover; restoring replaces the canvas and says so first when there are
  unsaved edits. The bar keeps its other buttons: on a phone it already wraps to two lines, and one icon fits.
- **The super-agent** reads versions through `apx_settings`' `flows.history {flow, entry?}` (asked like
  `flows.graph_get` while outside content is in the turn, since a version's drawing goes back to the model), to say
  what changed. Restoring stays the owner's (`OWNER_ONLY`); the fields are in the `apx-flows` skill, not the prompt.

No news entry: restoring is the owner's own act in the panel, not something the super-agent offers to do. Rejected:
reusing `flow_graph_revisions` with a draft-history table beside it (two tables to page together, and revisions are
pruned by what runs point at, not by what the owner may want back), storing a published entry by reference to its
revision (it would vanish when the revision is pruned), a diff per entry instead of the drawing (a version must draw on
its own), and letting an agent restore (it would move the owner's draft back without them looking).

<a id="d-180"></a>
## D-180 — 2026-10-29 — A check compares with the same picker as every field; a read picks its columns; a column can be required
The owner tried a real Flow and found the step fields uneven: a check's **Field** took only a dotted path of what
arrived (no previous step, no variable), picking **Formula** made it disappear, a case held one "equals", a read listed
`$steps.<read>.<column>` chips nobody could choose from, a save's whole value mixed a source picker with a path field,
and nothing said a column must be filled. One pattern for all of them: a label, one field with the `{}` picker, a
short help line.

- **Comparisons in a case.** A case's `match` gains `{kind: "all" | "any", rules: [{left, op, right, type}]}` (1–10
  rules): every rule holds, or one does. `left` and `right` are templates, read like a save's column
  (`domain/flow-compare.ts`): one placeholder alone keeps its value, a field the data lacks is empty, a step with no
  answer yet can't be told. `type` is how both sides are read: `text` (`equals`, `not_equals`, `contains`,
  `starts_with`, exact), `number` (`equals`, `not_equals`, `gt`, `lt`, `gte`, `lte`; a side that is no number never
  holds) or `boolean` (`"true"`/`"false"`); `empty`/`not_empty` read `left` alone. Both sides are step templates, so
  ancestors, secret variables and placeholders are checked as everywhere else. `flowComparisonGap` names a rule with no
  field, nothing to compare with, an op its type doesn't offer or a typed value its type can't read, as `flowStepGap`'s
  `cases`: drafts keep it (D-177), publishing names it.
- **Nothing stored changes.** `equals` and `expr` cases and the old `equals` check stay valid and run as before; no
  migration (rule 14), every reader takes all forms. The editor shows an `equals` case as the one comparison it is and
  saves it as one once edited; a new check starts with one comparison. **Formula** stays as the free-form tab.
- **A read picks its columns.** `table_read.columns?` (absent: every column, also ones added later) brings only those,
  at the top level and in each row. One it names that the table no longer has is `column_missing`, as for a save.
- **A required column.** `flow_table_defs.required` (JSON names; a migration adds it, empty) and
  `tables.column_required {project, table, column, required}`; `TableInfo.required` lists them, and renaming or
  removing a column carries it. Every write (Flows, the owner's grid, an agent's `tables.write`) whose resulting row
  leaves a required cell empty (absent, null, blank, `[]`, `{}`) is refused naming the columns; in a run that step
  fails with `required_empty` and `output.required`. `flowDraftIssues` names a save by column that fills no value for a
  required column as `step_incomplete`, and the editor's `stepGap` does too, so Save names it before publishing. A save
  of one value whole is checked on what arrives. Admission does not refuse a published Flow for it: marking a column
  required should not stop Flows that do fill it, so the refusal is per run.
- **The super-agent** reads the shapes in the `apx-flows` skill; marking a column required changes what the owner's
  Flows may save, so `tables.column_required` waits for the owner's card, like renaming one.

No news entry: these are fields the owner fills in the editor, not something the super-agent offers to do. Rejected:
kind tabs at the case level (a case like "verified is yes and email contains @" mixes types, so each
comparison has its own), loose comparison (`"9" < "10"` as text), refusing admission for a required column (it would
stop every run, also those that fill it), storing columns as objects in the catalog (a migration of every table for
one flag), and case-insensitive text by default (exact is what the formula did; `lower()` in a formula remains).

<a id="d-181"></a>
## D-181 — 2026-10-29 — Flows and their tables have a tool of their own, apx_flow
The owner pointed out that `apx_settings` is for how APX is set up, and Flows are not: they are the owner's work, like
routines (`routine_list`, `routine_set`) and tasks (`task_*`), which have tools of their own. The chat said
"Changed the settings" while the super-agent was drawing a Flow. And the approval rules did not fit: every
`apx_settings` change waits for the owner's card (D-138, D-140), while a Flow draft saves freely and only publishing is
the owner's (D-174).

So the `flows` and `tables` areas move from `apx_settings` to `apx_flow`, offered only to the super-agent
(`SUPER_AGENT_TOOLS`) and, like it, kept in channel handoffs and out of a Flow's AI step. This replaces D-174's
"through `apx_settings`' existing `flows` area, not a new tool". Nothing else about reach changes: the methods, their
`own` calls, the cards (`ownerSetting` for `flows.set` and table renames or removals) and the router's checks are the
same. Both tools are one `areaTool` (`tools/settings.ts`) over a table of methods, so the index, fields, card and
checks behave alike; the area files are `tools/flow-tool-flows.ts`, `flow-tool-drafts.ts` and `flow-tool-tables.ts`.
The step fields stay in the `apx-flows` skill. Cost: one tool definition of 521 chars in a default turn
(`rules/PROMPT_SIZE.md`).

**Keeping it current.** Flows grow every day, and an agent that cannot draw a new step is a feature half shipped.
`tools/flow-tool.test.ts` fails when a `flows.*` or `tables.*` method is in neither `apx_flow`, `OWNER_ONLY` nor
`FLOW_ELSEWHERE` (reads only the editor needs, with a reason), when `apx_settings` holds one again, and when a step kind
of `FlowNode` has no row in the skill. The checklist is [Agents reach it](FLOWS.md#agents-reach-it), and AGENTS.md
rule 33 points at it.

Rejected: keeping the area inside `apx_settings` with a nicer title (the confirmation semantics would still be the
exception), one tool per method like `routine_set` (each would add a definition to every turn), and tables in a third
tool (they are the data Flows read and save, and the skill explains them together).

<a id="d-182"></a>
## D-182 — 2026-10-29 — A Flow's triggers are set without cron or a second screen: days and times, GET, and the key in the card
The owner never wants to type cron, and wants a schedule like "Monday at 04:00, 05:00 and 06:00, Wednesday at 09:15".
The webhook card showed the address twice with two copy buttons and a line saying who can call it is managed in
Devices, while the only way to get the key callers need was a separate Devices screen that lists enabled Flows only.

- **Several crons in one field.** Different times on different days can't be one five-field cron. Options were a
  structured schedule in the protocol (days → times), a list field, or limiting the panel to the same times every day.
  `cron` keeps its type and may hold up to seven crons joined by `;` (one per group of days with the same times and
  minute), 400 characters at most: every reader (scheduler beat, `flows.next_runs`, validation, the list's next time)
  goes through `parseCrons`/`nextCrons`, and a single cron is unchanged, so nothing stored moves (rule 14). The panel
  writes it from **Fixed times** (days down the card, each with its times, quick groups for Monday to Friday, weekend
  and every day) and **Every…** (counts cron can repeat evenly: 5–30 minutes, 1–12 hours, days of the month, one
  weekday, 1–12 months), reads it back, and leaves anything else in **Cron** mode. Seconds aren't possible; five
  minutes stays the shortest gap, now over all the crons together. Past seven crons the card says so.
- **GET as well as POST.** A webhook step's `methods` (absent = POST) are what its address answers. A GET's event is
  its query: `id` names it (a new one when absent: such callers usually have no stable id, so no dedup), the rest is
  data. To read it, the public listener now passes the query (`HookRequest.query`): percent-encoding is allowed there,
  never in the path; at most 4 KiB, no fragment. The key still goes only in `Authorization`, as PUBLIC_INGRESS.md
  says.
- **The key in the card.** `flows.token` / `flows.token_rotate` (owner-only) read and replace a Flow's key by the Flow,
  whether it is on or off (`public-credentials.issue`, which `public_routes.rotate` now calls too). The owner may write
  their own key for a service that sends a fixed one (24–200 URL-safe characters); `verify` accepts that shape as well
  as APX's. Replacing asks first: services using the old key stop at once.
- **One trigger, switched in place.** A trigger turns into the other kind under the same id (`switchTrigger`), so its
  connections stay; a name still the default follows the kind.
- **Save draft says what is left.** A draft may be unfinished (D-177); saving one now names the first issue, as Save
  does.

No news entry: these are fields of the editor, not something the super-agent offers to do. Rejected: a structured
schedule object (a migration for every schedule Flow and a second reader in every place a cron is read), a key in the
query string (it ends up in logs and proxies), and a GET without a key (an address anyone can trigger).

<a id="d-182-news"></a>
## D-182 — 2026-10-30 — Release news live in a Help menu; the super-agent names one thing
(Note, 2026-11-05: this entry repeats the number of the Flow triggers entry above, which is [D-182](#d-182); links
to this one use `#d-182-news`.)
Told all at once (D-117), a release with many entries made the super-agent's message a list owners skimmed past, and
once read nothing let them go back to it. Now the sidebar foot has a Help menu: the newest entries that apply, then
every release in a dialog, each entry with what it lets the owner do and a button that asks the super-agent for it
(the action's prompt, sent to Home), plus the guides, the Discord and feedback. Each entry carries `title` and `about`
in English and Spanish, written for the owner: the panel shows its own language, and `text` stays what the model is
told. The super-agent's message is one or two sentences with the thing that matters most in bold, pointing to Help ›
What's new for the rest; without a model it is one line with the first entry's title in bold and the rest counted.
The Help button carries a dot while an entry that applies was not there the last time the menu opened on that device
(kept per device, like the corner cards); a device that never opened it counts the newest release's entries as new.

<a id="d-183"></a>
## D-183 — 2026-10-29 — The isolated computer runs on Linux and Windows too, each with Lima's own driver
The computer ([D-151](#d-151), [D-152](#d-152)) only ran on macOS with Apple Silicon. `environments/host.ts` now picks
Lima's driver and pinned build per host: `vz` on macOS 13+ (Apple Silicon or Intel), `qemu` on Linux (x86-64, ARM64)
and `wsl2` on Windows, the guest template listing Debian's image for both architectures. What a host lacks (QEMU,
`/dev/kvm`, WSL 2, Git for Windows) stops the first start with the command that fixes it, never a hidden screen.

Windows differs in what it can promise, and the guest is checked for each point, not trusted:
- WSL imports a root filesystem, not a disk image: APX builds one once from Debian's pinned WSL image, with sshd,
  systemd, interop off and no Windows PATH (`wsl-seed.ts`), named after its recipe so a change rebuilds it. Plain
  mode skips Lima's WSL user setup, so the template's first provisioning step creates Lima's user and key.
- Lima pipes guest scripts through ssh's stdin, which Windows' own OpenSSH never delivers: Git's ssh is used.
- WSL's distributions share one kernel and network, and that kernel has no nftables socket matching. On WSL the
  agents' loopback rules mark each connection with the agent that opens it and drop replies unless listener and caller
  are the same agent or the listener is the egress proxy: agents reach neither each other's nor the owner's other
  distributions' localhost services. Mirrored networking, which shares Windows' localhost (the core), is refused.
- Interop is refused through the distribution's root-owned `/etc/wsl.conf` (the `WSLInterop` binfmt entry is
  global to the WSL kernel), and `/mnt`, where Windows drives mount, stays closed to every user but root at each boot.
- WSL sizes memory and CPUs for all distributions in `.wslconfig`; the computer's settings do not change them.
- A host agent that died with the core leaves a pid Lima on Windows cannot inspect past: a dead `ha.pid` is dropped,
  a folder from a cut-short setup is cleared, and stopping terminates the distribution when Lima cannot.

<a id="d-184"></a>
## D-184 — 2026-10-31 — The super-agent publishes and runs a Flow when the owner asks, each after a card
The owner asked the super-agent to make a test Flow, then "turn it on and try it with a curl". It drew and validated
the Flow, but could not go further: publishing and running by hand were the owner's, in the editor (D-174), and a
webhook's key never reaches a model, so the curl it offered could not have worked. Its `flows.set {enabled: true}`
was also accepted on a Flow never published, which turned on something that runs nothing.

- `flows.publish` and `flows.run_now` move from `OWNER_ONLY` into `apx_flow` (`tools/flow-tool-publish.ts`) as owner
  calls: each waits for the owner's card, like `flows.set`. The publish card names the Flow, says it will be turned on,
  and lists what the draft sends, calls, runs and changes (`flowOutward`, the editor's **Let this flow act for you?**)
  and its AI steps. On approval it reads the draft again, stops if its version is not the one asked about, passes
  `flows.outward`'s keys to `flows.publish` and turns the Flow on, all as the owner. The run card shows the data whole.
- A run by hand is how the agent tries a Flow, then reads it with `flows.run_get`; it never asks for the key.
- `apx_flow`'s `flows.set` refuses to turn on a Flow whose drawing was never published, before anyone is asked.
- The editor's on switch is unchanged: it still opens an agent's draft for review instead of publishing it. The card
  is that review when the owner asks in the chat.

Tests, the key, an address and an AI step's autonomy stay the owner's. Rejected: letting the agent read the webhook
key to call it (a key never reaches a model, D-139), and turning on without publishing (it runs nothing).

<a id="d-185"></a>
## D-185 — 2026-11-02 — Storage: the home by area, clearing only what APX rebuilds, and a low-disk warning
The owner could see how big the APX folder was (system.usage, by folder) but not what of it they could let go, nor was
anyone told when the disk ran out under APX. Settings › Storage now shows the home by area in the owner's words (chats,
memory and files; projects; agents' computers; browser; local models; logs; caches; backups; the rest) and one action,
**Free up space**, that says first how much it frees.

- **One walk, one classification.** `apps/core/src/storage.ts` owns the measure; `system.usage`'s home parts are the
  same areas from the same cached walk, so the usage dialog and the storage screen never disagree. The walk stops at an
  entry cap and a deadline (marked partial) and never follows a link, so a link in the home neither counts nor clears
  what it points to.
- **What clearing removes.** Only what APX makes again on its own: video posters, copies of documents opened in another
  app and Codex's image work folder (after a day: one may still be open), rotated logs, other logs untouched for 14 days
  (never the live `core.log`) and background commands' output untouched for 30 days. Never the database (chats, memory,
  tasks), chat files, artifacts, projects, skills, secrets, backups, the agents' computers, the browser profile or
  models. A clear folder that is a link or resolves outside the home is skipped.
- **Low disk.** Under 5 GB free on the volume holding the home. A percentage was rejected: on a large disk it warns with
  tens of gigabytes still free. A background check (D-171) looks every 10 minutes and emits `storage.changed` only when
  the state flips; the panel then reads `storage.status` and shows a corner card leading to the screen, closed for the
  session only.
- The browser profile's cache is not cleared: Chromium holds it while the desktop app runs.
- **One by one.** Free up space stays caches and old logs only. The two big things it never touches are deleted one by
  one from their areas, each behind a confirmation that says what is lost: the agents' computers
  (`storage.computers.list|delete`: the Lima VM APX manages, and test VMs left under `labs/`) and the backup copies
  (`storage.backups.list|delete`: database files in `backups/` with their `-wal`/`-shm`, never `core.env` or anything
  else there). A delete names an id the core listed, never a path, checked inside the home without following links.
  A computer that is on, starting or stopping is refused; the agents' VM goes through the computer's own lifecycle
  (`VmLifecycle.remove`, Lima's `delete`, then its setup mark), so it is set up again from scratch on the next start.
  A lab has no core of its own to ask: it is removed as a folder once no host agent of it runs. Both deletes are the
  owner's own (`settings-reach.ts`): no agent deletes a computer or a backup. Once the low-disk card is closed, a disk
  mark beside help (`IconButton` `mark`) stays while `storage.status` says low and goes by itself on room again.

<a id="d-186"></a>
## D-186 — 2026-11-02 — Writing while the agent works: sent, sent now, or in line
*Amendment (2.19):* Enter no longer steers or interrupts in the panel and mobile app. `threads.send` in `send`
mode gives a waiting message a turn of its own, visible in the chat (`waiting.place: "chat"`). The tray bolt uses
`runs.dispatch_queued`: it moves the existing message and run ahead of the remaining tray, in click order, without
stopping the active turn. Position and waiting state are published together, with the same message id. On turn start
it moves below the previous answer so rewind still follows execution order. Only **Send now** in the chat
interrupts for that message. The explicit `steer` and `interrupt` protocol modes retain their previous behavior;
this supersedes the Enter behavior below and in D-189 and D-196, not their harness behavior.

The owner's words written while an agent works either went into its running turn at the next step (Enter) or waited
for the turn to end (Ctrl/⌘+Enter), with nothing in the chat to tell them apart, no way to make a sent one land sooner,
and no way to fix one that waited. Now each is the owner's choice and shows as such:

- **Sent** (Enter): the running turn takes it at its next step, as before. Until it does, the message carries
  `waiting: {until: "step"}` and shows **Send now** and **Remove** (`runs.unsend`: out of the turn's pending words and
  out of the chat; it also removes a message in line), **Send now** aborting only the step in progress (`TurnIO.stepSignal`: the
  model call, or the tool call through its `ToolContext.signal`); the loop then takes the words and goes on. A cut
  tool call tells the model it may have done part of its work; calls after it in the same step are not run. A cut
  `delegate` lets go of its wait (as when `wait_s` runs out): the teammate keeps working, its answer comes in a new
  turn, and the model is told not to delegate it again (`Tool.cut`).
- **In line** (Ctrl/⌘+Enter): a run of its own, `waiting: {until: "turn", run}`, ordered by `runs.queue_order` (a
  permutation of their places when the owner moves them, so other waiting work keeps its slot). Until it starts it
  is edited (`runs.update_queued`), moved (`runs.reorder`, every message in line each once), removed
  (`runs.remove_queued`: canceled, and out of the chat) or sent now (`runs.send_now`: it leaves the line and joins
  the running turn). When its turn starts the message moves to the end of the chat, so it reads above its answer
  whatever the order was; edits after that are refused.
- **Stop** stays as it was: it cancels the turn and what is in line, whose messages no longer wait.

Both states are rows (the message's `waiting`, the run): a restart keeps the line and its order, and words a restart
cut off before the turn took them run as a turn of their own. An outside engine takes words only between turns, so
**Send now** stops the turn at work as the owner's next message would (`Superseded`: what it delegated keeps going,
the line stays) and runs the message first (`now: true`). It also does so for a message with files, which a running turn
cannot take. [D-189](#d-189) makes Enter do the same there. With no turn at work it only goes first (`now: false`). Channel messages are unchanged: the owner's steer as before, and no
`waiting` (the app shows them as delivered).

<a id="d-187"></a>
## D-187 — 2026-11-02 — A task carries the owner's words and a goal; its plan is steps
The owner asked the super-agent, over a few messages, to copy what an open-source desktop agent does well: its smooth,
animated cursor, one per agent. The super-agent wrote the task as a 600-word brief and added criteria nobody said ("no
drawn cursor on top", "never more than one agent on the computer"), the opposite of the reference. The agent doing it
read only that brief, reviewers stacked restrictions on it, and eight hours went by without one working click.
Nothing on the task let anyone see the brief had drifted from the request.

- **The owner's words travel with the task** (`Task.asked`, `domain/task-asked.ts`). When an agent creates a task, or
  rewrites its title, description or goal, or comments on it, in a turn the owner started, the core keeps the owner's
  message as written, with up to two they sent in that chat in the ten minutes before ("this repo"). It comes from the
  run, never from the agent's arguments, so no agent can edit it. Each message is kept once; the newest twelve stay.
  Words said in the task's own conversation are already there and are not copied.
- **A goal** (`Task.goal`): where the work must arrive, in a line or two, as the owner would check it. `task_create`
  refuses an assigned task without one; the owner edits it in the drawer.
- **The task block reads them first**: goal, then the owner's words, then the brief marked as its creator's reading of
  them. Where the brief asks for more than the owner said or goes against them, the owner's words win; when unclear,
  the agent asks. A task without a goal tells its agent to set one before working.
- **The plan is steps**: `task_update plan` is a Markdown checklist (`- [x] done`, `- [~] doing`, `- [ ] next`), read
  as steps by `@apx/protocol/task-plan`; a free-text plan still reads as Markdown. The agent writes it before working
  and keeps it current; the drawer shows it as a checklist with a count. When the work stops leading to the goal, it
  tells the owner what is missing.
  *Superseded in part by [D-191](#d-191) (2026-11-02): the plan is written with the `plan` tool, which keeps the
  task's plan in a task's chat; `task_update` no longer takes `plan`. The checklist format and the drawer are unchanged.*
- `task_create`'s description is capped at 3,000 and asks for short Markdown lines; the drawer shows it formatted, with
  a pencil to edit.
- The tools stay within the prompt budget (rules/PROMPT_SIZE.md): structured plan steps cost more than the budget left,
  so the checklist is text, and `task_create` lost a line that only described what the core does on its own (a global
  agent's task going to its assignee's project).

Rejected: asking the creating agent to quote the owner (the same agent that paraphrased would choose what to quote),
and keeping every owner message of the chat (Home mixes unrelated requests).

<a id="d-188"></a>
## D-188 — 2026-11-02 — Agents on a task pause when they get nowhere; a review ends in one verdict
With the spend limits off by default (D-160), nothing stopped an agent that kept working without getting anywhere. On
one task an agent spent about eight hours and seventy delegations, most of them review rounds by two teammates, each
adding a restriction, without one step of its plan working.

- **A progress guard, on by default** (`STUCK_LIMITS` in `engine/limits.ts`, `stuckTrip` in `engine/breaker.ts`): the
  turns and fresh tokens agents spend on a task's conversation, its work chats and every session under them are counted
  like the breaker's (delegations, results, APX's own continuations), since the latest of: a step of its plan newly
  done or a new agent on it (`progress_at` on its conversation), the owner's last message in those chats, or their go
  on. At 12 turns or 2M tokens the chain pauses through the breaker itself, so continuations, results and delegations
  wait the same way and the same Go on button lets them through. The notice names the task (variants `progressRuns` and
  `progressTokens`); the owner is also told once per stretch in the tray (`stuck:<task>`). It is not a spend cap: work
  that keeps finishing steps never stops.
- A step counts as done only in a checklist plan (`- [x]`), read with `planSteps`; rewriting the plan with no new done
  step is no progress.
- **Reviews end in one verdict**: an agent asked by another, and a worker, are told to answer Approved, Approved with
  notes, or Blocked with the one thing that blocks it; notes never block and they ask for no other round. The task
  block asks for one review when a whole change is done, not one per part. "Approved with notes" opens with "Approved",
  so a task review (D-128) reads it as approved.
  *Amended by [D-208](#d-208) (2026-11-08): a review reports and never blocks; the task's agent decides.*

- **Fewer, shorter task comments**: a task's conversation is read by people, and one agent left 56 dense comments on
  one task. `task_comment` takes one comment per task per turn (a second is refused: the rest goes in the answer) and
  at most 1,500 characters, and is for what others must know now: blocked, a decision, done. Progress shows in the
  plan; helpers comment only when they find a block or something for the owner to decide.
  *Amended by [D-202](#d-202) (2026-11-06): one comment a turn stays, but it was not enough, since every continuation is
  a turn; a comment now also has to pass `commentNoise`'s rules.*

Rejected: a cap on delegations per task (good work also delegates; what matters is that steps get done), and resetting
the count on any plan rewrite (an agent could rewrite its plan to go on forever).

<a id="d-189"></a>
## D-189 — 2026-11-02 — Enter on an agent in an outside engine's session sends now
*Amended by [D-196](#d-196) (2026-11-05): Claude Code takes the owner's words mid-turn, so Enter there no longer stops
its turn.*
[D-186](#d-186) left Enter in line behind a Claude Code or Codex turn, since those cannot take words mid-turn, and the
owner then had to click **Send now** on every message. In their session Enter is now **Send now** (the owner's choice):
`threads.send` with `mode: "steer"`, once the message is admitted behind a turn of a harness other than `native`, calls
`engine.enterNow`, which is `sendNow` on it (one implementation: the turn is stopped with `Superseded`, what it delegated
keeps going, the message runs first and the rest of the line keeps its order). Ctrl/⌘+Enter (`mode: "queue"`) still waits
for the turn to end; our own loop's turn still takes Enter at its next step; a message with files behaves as Send now
does for it. A contact's or room's chat never steered, and does not stop a turn here either.

- The composer's send tooltip for such a session says Enter sends now and stops what the agent is doing; the
  ⌘+Enter hint is unchanged.
- A message the owner saw waiting, once the agent has taken it, shows two ticks and "Now" under the bubble
  (`waiting__taken`), as a delivered mark; the panel remembers it only while open, since `waiting` is cleared when taken.

Rejected: a setting to choose per agent (the owner wants one rule), and keeping the turn alive to deliver the words
after its next step (an outside engine has no such step). Amended by [D-196](#d-196): Claude Code has that step, so
this holds only for Codex and ACP.

<a id="d-190"></a>
## D-190 — 2026-11-02 — Asking the same teammate or helper again goes on in the same conversation
D-129 gave delegations one session per teammate. Two paths still opened a new sub-thread per ask: an @mention of a
teammate on a task (D-120, D-132) and a delegation to a worker. The owner saw several sessions with the same
teammate, each without what the last one learned.

- A new @mention of the same teammate on a task, by the same asker (the owner, or the same agent), continues the
  latest consult with that teammate when it is free: same sub-thread, with its context. The task gets a new card
  for the new answer (the consult fills in the latest one); the answer still goes back to the asker, which may now
  be in another chat of its own, and the consult still asks nobody. A consult still working is left alone (a new one
  opens, so parallel asks stay parallel). A review consult is never continued, and never continues an @mention.
- A delegation to a worker with the same name from the same chat continues that worker's free session, with the
  instructions and tools it was first given (as `session` already did); a busy one stays apart, and another name
  opens its own.

Rejected: reusing a busy consult or session (a second ask would queue behind the first), and a consult shared by
different askers (the answer goes to whoever asked, so two askers would read each other's context).

<a id="d-191"></a>
## D-191 — 2026-11-02 — Every chat's multi-step work has a plan, shown live under the agent's answer
Only tasks had a plan (D-187, D-188); in a loose chat, Home or a code chat the owner could not see where a long piece of
work stood until the agent answered. They want it like a coding agent's checklist, in every chat, and not left to the
agent to decide for work of several steps.

- **One tool, `plan`** (`tools/plan.ts`), kept by every agent whatever its tool list (`ALWAYS` in `tools/policy.ts`) and
  allowed in every mode (effect `none`: it changes nothing of the owner's). It takes the whole checklist each time
  (`- [x]`, `- [~]`, `- [ ]`, read with `planSteps`) and upserts one `plan` part in the answer, so the checklist under
  the message changes in place while the turn works. A text that is not a checklist is refused with how to write it.
- **In a task's chat the plan is the task's.** The tool also writes `Task.plan` through `tasks.update`, so the drawer,
  the task block and the progress guard (D-188) read the same steps; `task_update` no longer takes `plan`, so there are
  never two plans for one task. Its JSON is what paid for part of the tool.
- **The next turns read it.** Outside a task, while a step is left, the turn's input carries the latest `plan` part of
  the chat (`[your plan in this chat]`, `chatPlanBlock`), found in its messages (`messages.latestPart`): it survives a
  summary of the chat and needs no store of its own. It is enveloped as the team's words, not as outside content: it is
  the agent's own writing in this chat, already in its history, and marking it untrusted would make every later turn
  ask the owner for strong actions.
- **Native, not optional**: one line in the system prompt says work of more than two steps starts with `plan` and marks
  each step as it goes.
- **Budget**: the tool and that line were paid for by trimming tool descriptions with the same meaning (`send_file`,
  attachments, `delegate`, `search_chats`, `channel_list`, `computer`, `shell`, `video_transcript`,
  `suggest_connection`, `ask_owner`) and two sentences of the system prompt that repeated `task_create`'s and
  `delegate`'s descriptions. The realistic turn sends fewer tool and system characters than before.
- **Panel**: `PlanCard` (`chat/parts/PlanPart.tsx`) shows the steps with the design system's `StepList` and how many
  are done; the task drawer's plan uses the same card.

Rejected: a second tool beside `task_update` (two ways to write one task's plan), storing the chat's plan in the
thread's context (the messages already hold it, and tools change chats only through the protocol), and moving the
checklist to the newest answer by removing it from older ones (it rewrites what the owner already read; each answer
keeps the plan as it stood).

Amended 2026-11-05: within one run the plan now stays last. It stayed where the agent first wrote it, so the cards and
words of a long turn piled up below it and the owner had to scroll up to see where the work stood. Each time the agent
marks it, the plan card leaves its old place and goes under everything the run has shown so far (`upsert` with `last`
in `engine/display.ts`), even out of the run's own message above words the owner sent while it worked; while the run
works the panel draws it last (`planLast`), and once done it stays checked where it was last marked, with the answer
below. This is the one exception to the rejection above, and only inside the run that wrote the plan: what moves is
the live checklist of work still going on, which the owner reads for where it stands now. An earlier turn's answer
still keeps its plan as it stood.

<a id="d-192"></a>
## D-192 — 2026-11-05 — Moving or backing up a setup: one file without secrets, imported after a preview
The owner had no way to take what they made in APX to another computer, nor to keep a copy of it apart from the
database backups (which carry chats and every row, and only work on the same install). Now **Settings › Move or back
up**, `apx export` and `apx import` make and read one JSON file (`instance.export`, `instance.preview_import`,
`instance.import`; `apps/core/src/instance/`).

- **What travels.** Agents defined in APX (a project's file agents travel with its folder), APX's own settings about
  each project (autonomy, read-only folders, its folder as `~/…`), routines, Flows with their drawing and their
  tables' columns, memory notes that stand, channels' configuration, the owner's own MCP servers, model providers,
  a fixed list of preferences and the owner's skills. Table rows and chats' words only when the owner ticks them.
  Never the database, files, the agents' computers or anything an extension brought.
- **No secret value.** Every value this install stores is looked for in the file and replaced by its `secret://`
  name, then the redaction durable data gets (credential fields and key shapes, `redactedJson`); a file that still
  holds a stored value is not made. A provider's key stays only as a reference; an MCP server's variables and headers
  travel only as references (a value typed as text goes empty) and its address without a user and password. Channel tokens and sign-ins are not
  variables and never travel. A key typed where a command or an address takes it (an MCP server's arguments, path or
  query, a routine's command, a Flow step's header or variable) becomes a reference named after its place
  (`secret://<server>_<flag>`), which the preview asks for; an MCP server's command and arguments carry the home as `~`.
- **One plan for the preview and the import.** `planImport` decides each item (add, update, same, skip, and why) and
  keeps its step; the preview returns the plan, the import runs its steps, so what is applied is what was shown.
  Items match by id (memory by its text in its place): the same file twice changes nothing, and a file listing an
  item twice is refused. An import stops at 90 s between items (the client waits 150 s); what it wrote is whole, and
  the same file again finishes it. A file of up to 20 MB is read, over HTTP too. Another install's super-agent is this one's. A preference, skill or project setting
  (autonomy, read-only folders) this computer has is kept, not replaced; read-only folders pass `checkReadOnly`, and
  Total never comes from a file, for a project or an agent (one here keeps its own autonomy, a new one has none),
  nor does an agent rule that acts outside or irreversibly without asking (the one here is kept, or the autonomy rules).
- **What needs a secret, or changed, arrives off.** MCP servers and channels arrive off with their references, a
  provider that uses a key or sign-in (its key here or not: the file chooses the address it goes to), and Google-backed
  checks; only a provider with no key keeps its switch. One that exists here and changes (a server's command, a
  provider's address, a channel's agent or who it answers, a routine's work) is turned off until the owner looks: a
  file could otherwise send a key to another address or run another command under a switch the owner set. A routine
  that runs a command arrives off. Every Flow arrives off as a draft, whatever it does: publishing is where
  the owner confirms what it sends and calls (D-169), so an import never publishes one. The preview lists the
  secret names this computer has no value for.
- **A project without its folder waits.** Found at the same place, the folder is registered; otherwise the project
  is kept, not present, so its routines, Flows and notes have where to land, and registering the folder later (same
  `apx_id`) is the same project. The import never writes into a project's folder.
- **Versioned.** The file says `format: "apx-instance"` and `version: 1`; any other version is refused whole, saying
  whether it is newer, never read in part.
- **The owner's own.** Both methods are `access: "human"`, and the import is placed in `settings-reach.ts`: no agent
  exports the owner's prompts and notes or replaces their setup.

Rejected: copying the database file (it carries secrets' places, chats and machine paths, and cannot merge into an
install that already has work), importing a Flow published (it would skip the owner's confirmation of what it does),
and turning on a server, channel or provider whose secret name already has a value here (the value may be another
account's, and a provider would send it to the address the file gives).

<a id="d-193"></a>
## D-193 — 2026-11-05 — An agent signs in with a stored secret it never sees
*Amended by [D-264](#d-264) (2026-11-23): the agent finds the owner's sign-in for a site, asks which one, or has the
owner type one on a card; a variable may hold a username and a password together.*
Amends rule 10. Until now the embedded browser never typed a password, one-time code or card data: the agent handed
the tab to the owner. Now an agent may put one of the owner's stored secrets into a sign-in field, and the value never
reaches the model, the transcript, the run's steps, logs, traces or a picture of the tab.

**Who allows it.** The owner marks a stored secret (Resources › Variables) as usable to sign in on one or more exact
origins (`https://app.acme.com`, scheme + host + port), each with the field kind it goes into: password, username or
one-time code. Nothing is usable until marked. When an agent asks for a secret on an origin not marked for it, a card
in the app names the agent, the secret's name and the origin and offers Once, Always on this site or No; the card is
answered only in the app (never from a channel), and Total does not skip it. "Always" writes the same mark the owner
sets in Variables. Marks belong to the secret: every one of the owner's agents may use a marked secret there (D-071),
outside apps through `apx mcp` may not (the method is not offered to MCP clients).

**Origin binding.** The fill runs in the browser node, which checks at fill time, after the secret is resolved and
right before it is inserted: the top-level document's origin equals the marked origin exactly, and the frame holding
the field has that same origin. A field in a cross-origin iframe, a page that navigated since the agent's last
snapshot, a stale ref, or a tab outside the agent's own profile is refused. No subdomain or registrable-domain match.
The owner may instead mark a secret for every site (`*`): then any `https://` origin qualifies (and `http://` only on
loopback), the frame must still have the top document's origin, the field kind must still match, and every fill's
step and audit line name the origin it went to. This is the owner's explicit choice: a page that steers the agent can
then get that secret typed on a site the owner never named, so Variables shows such a secret as usable on any site.
The "Once / Always on this site" card never creates a `*` mark; only the owner sets it in Variables.
The fill is offered on the owner's embedded browser and APX's headless one, never in the isolated computer (the value
would leave the owner's machine) nor in a browser an MCP server brings.

Exact origins may be `http://` (a site the owner named, a local test page); `*` keeps to https.

**Field kinds.** Only an `<input>` that is: a password field (`type=password` or `autocomplete` current/new-password);
a username field (`autocomplete=username|email`, `type=email`, or a text input in the same form as a password field);
a one-time-code field (`autocomplete=one-time-code`). The field's kind must match the kind the secret is marked for:
a password never goes into a username or plain text field. A one-time-code secret holds a TOTP seed (`otpauth://` or
base32), and the node turns it into the current code inside the handler. Payment card fields (`cc-*`) and anything
else are refused in this version.

**What the agent gets back.** `filled` with the ref and origin, or `refused` with a reason (wrong origin, frame,
field kind, not allowed, leaked). Never the value, its length or a hint. The tool's arguments carry the secret's name
only. The value is set on that very field from an isolated world, with the browser's own setter and the `input` and
`change` events typing would fire: never through the `type` or `key` tools, and never typed into whatever has the
focus (a page that moves the focus cannot send it elsewhere). The field is protected from just before the value goes
in until its document changes (a new address in the same document keeps it): snapshots leave its value out whatever
its type becomes (a "show password" button does not reveal it) and agent pictures of the tab cover it (the
compositor fallback, which cannot, is refused). For the tab's whole life, every value filled in it is taken out of
everything the tab answers (snapshots, page text, addresses, titles), since the next page may carry it on (a form
sent by GET, an error page, going back), and `browser_evaluate` is refused in that tab even under a tab or turn
consent (D-165). Pictures of the owner's whole screen (`screen_` tools) are the owner's own window and are not
covered: a browser shows a password as dots, a username as typed.

**After the fill.** Once the page had a moment to react, the node scans, from an isolated world, every document of
the tab it can reach (same-origin frames and open shadow roots: other fields' values, attributes, text and the
address) for a value of four characters or more outside the filled field. When it appears elsewhere: the field and
every place it leaked into are cleared, the tab's document stays protected (no snapshot, text, picture or JavaScript
for the agent) until it navigates away, the tool answers `refused: the page copied the value`, and the owner gets a
notice naming the secret and the site. Not caught: a copy the page makes later onto a canvas, and a page script
on the allowed site that undoes the cover's inline style before a picture; a username a later page shows in a
picture. The site the owner allowed is trusted that far.

**Where the value travels.** From the core to the browser that holds the tab in the same call: the core's own
headless browser, or the owner's desktop app over its connection to the core (on another machine when the core runs
as a server).

**Audit.** Each fill or refusal writes a log line and a step in the chat that name the agent, the secret's name, the
origin and the outcome, never the value. The secret's row in Variables shows its sites, and its sign-in dialog when
and where it was last used. In Variables a secret goes into one kind of field, and the agent's tool refuses another
kind without asking.

**Revocation.** The owner removes an origin from a secret (or deletes the secret) in Variables; it is checked on every
fill, so the next one is refused. A "Once" answer covers that one fill. Removing a mark does not sign anyone out of a
site already signed into: the owner signs out there.

**Still forbidden.** Typing or pasting a secret's value through `browser_type`, `browser_key` or `screen_` tools;
reading a filled value back by any tool or JavaScript; a secret in a URL; filling card data. Handoff stays the way for
everything else (captcha, an unmarked site, a code sent by SMS).

Rejected: handing the value to the agent with a promise not to repeat it; filling by page JavaScript (the agent's own
script could read it); matching by registrable domain (a subdomain an attacker controls would qualify); a `*` mark
granted from an agent's card (only the owner sets one, in Variables).

<a id="d-194"></a>
## D-194 — 2026-11-05 — Teammates asked in one turn answer the caller in one turn
An agent that asked three teammates at once got three result turns, one per answer, and told the owner three times. Now
the answers of a fan-out reach the caller together (`engine/fanout.ts`).

- **The group is the asking turn.** Delegations whose `parent_run_id` is the same run make one group, whether they were
  asked in one step or across the turn. An answer that comes back after the turn ended is held while another delegation
  of that run is still out (queued, at work, waiting on the owner, or a continuation APX started after a limit). A run
  the engine is still executing counts as out even if its row already says it ended, so two answers landing together
  never split the group. A single delegation, or one whose siblings all answered inside the turn, is never held.
- **Held on the caller's chat.** The group lives in the chat's context (`fanout`: the asking run, when its hold ends and
  the answers held so far), so a restart keeps it; the boot re-arms each hold for what is left of it.
- **One turn, separate answers.** When the last one answers, one `a2a_result` run starts with origin
  `delegation_results`: each answer in its own `delegation_result` envelope, capped like its card (6,000 characters), in
  the order the caller asked. They stay the team's words (D-071), as a single result is, never the `assistant` role.
- **The hold: 10 minutes after the first answer** (`FANOUT_HOLD_MS`). The delegations' own deadlines are no use here: a
  teammate making progress may work two hours (D-105), far too long for the owner to wait for the first news. Past the
  hold, the answers in go together and the group is closed: later ones come one by one, as before.
- **Stopping the chat** (`threads.cancel`) drops its groups before the cascade: nothing held wakes the agent, and each
  answer stays on its card. Canceling one sub-thread only takes it out of the count.
- **The owner sees it.** Each card whose answer waits says "Waiting for answers: 2 of 3" (the subthread part's `held`);
  the combined turn shows all the cards again above the agent's answer.

Rejected: grouping by step only (a turn that delegates, reads and delegates again still answers once), holding until
every delegation's own deadline (hours of silence), and a new table for the groups (the chat's context already persists
per chat and survives restarts).

<a id="d-195"></a>
## D-195 — 2026-11-05 — An agent has its own fallback models before the router's chain

*Amended by [D-317](#d-317) (2026-12-17): a held model is passed over for at most five minutes, not until its reset.*
An agent with a model of its own ran on that model and then, when it allowed, on the router's one general chain. The
owner wants each agent to have its model and its own fallbacks, with the router's chain still after them, and the agent
back on its model by itself once its limit resets.

- **One list on the choice.** `ModelChoice.fallbacks` (at most `MAX_MODEL_FALLBACKS`, five) is part of the agent's
  `model_choice`, stored as the JSON it already was: no config shape changed, so no `doctor --fix` step. `candidates`
  puts them right after `model` and before the router's matching rule and chain; a router-only choice has no model to
  back and ignores them. `agents.update` checks every ref as it checks the model (`refProblem`).
- **The gateway does the rest.** A turn hands the whole ordered list to `llm.complete`, which already walks it per call:
  a model held for its usage limit (`providers/llm.ts`, `engine/provider-limit.ts`) is passed over without a request
  until its reset, a retryable error is tried four times before the next model, any other failure moves on at once. Each call starts from the top again, so the
  main model answers the first turn (or step) after its hold lifts with nothing to switch back. The run keeps the model
  that answered (`Run.model`).
- **Seen under the reply.** The engine already puts an `engine.fallback` notice on an answer the first model did not
  give; the reply's meta line reads it and adds "Fallback" beside the model, so no new message field.
- **Where a model is taken.** A chat's own composer pick keeps the agent's fallbacks behind it. An engine session
  (Claude Code, Codex, ACP) runs its CLI with its own model: fallbacks do not apply there.
- **Who sets them.** The agent's editor (Model and team), `apx agents model --fallbacks`, and the super-agent through
  `agent_set` (`fallbacks`), each change waiting for the owner's yes. This narrows D-060: the main model, autonomy and
  tools stay the owner's own; the fallbacks behind a model the owner picked can be set on the owner's request.
  `agent_set` refuses fallbacks for an agent with no model of its own before the owner is asked.

Rejected: a per-agent chain that replaces the router's (the owner asked for both, the agent's first); a message field
for "answered by a fallback" (the notice already says it); a separate "back to main" timer (the per-call walk already
returns to the main model once its hold lifts).

<a id="d-196"></a>
## D-196 — 2026-11-05 — Claude Code takes the owner's words mid-turn
D-189 made Enter stop a Claude Code turn and send, since outside engines were taken to read words only between turns.
The Agent SDK does take them mid-turn: in streaming input (an async-iterable `prompt`), a user message written while a
turn runs is queued and folded into that turn between tool rounds, and the result lists it in `user_message_uuids`. A
spike against the real CLI confirmed it, and that `priority: "now"` ends the turn (`error_during_execution`) and runs
the message next in the same session. So a Claude session now behaves like our own loop.

- **One rule in the engine.** `MIDTURN` (`engine/engine.ts`) is `native` and `claude`: their running turns are
  `steerable`, so `threads.send` with `mode: "steer"` hands Enter's words to the turn (`waiting: { until: "step" }`)
  and `enterNow` acts only for the other harnesses (Codex, ACP), which keep D-189. Results that would start a turn of
  their own (D-162) reach a running Claude turn the same way.
- **The harness feeds the query** from a pushable input (`harness/claude.ts`). It takes `io.takeSteered()` where
  Claude's tools run (an assistant message with a `tool_use`, a tool result) and writes each as a user message with
  `priority: "next"`. `io.stepSignal()` aborting ("Send now") takes them at once with `priority: "now"`, dropping
  the half-written answer as our loop does.
- **Words the turn did not fold** (they came while it wrote its last answer, or "now" cut it): the SDK runs them right
  after, still in this APX run; the harness keeps reading until a result lists every message it wrote, and keeps the
  answer before them above the next. Words still in the engine when the turn ends run as a turn of their own, as with
  our loop. A CLI whose result has no `user_message_uuids` is taken to have folded them all.
- **The composer** shows the usual hint for a Claude session (Enter is read at its next step) and keeps "sends now" for
  Codex and ACP sessions.

Rejected: Codex through `codex app-server` and `turn/steer` (a separate transport to adopt first; `codex exec` cannot
take words mid-turn), and ACP (v1 has no way to add a user message to a running prompt).

<a id="d-197"></a>
## D-197 — 2026-11-05 — Reading through APX's own CLI does not wait for the owner
*Amended by [D-210](#d-210) (2026-11-09): commands ask by what they do, not by naming the CLI.*
Every command that ran APX's CLI from an agent's shell (`apx …`, `node …/apps/terminal/src/main.ts …`) was `always`,
so in Auto even `apx status` put a "high-impact action" card in front of the owner, mid-work. The rule exists because
the CLI reaches the API without naming its port and could act for the owner: answer its own confirmation, add a
routine, send a message. Reading does none of that, and the CLI from an agent's shell already speaks as that agent
(D-138).

Now a fixed list of the CLI's list and show forms is a reader like `git log` (D-098): `status`, `version`, `help`,
`threads` (list, `search`, `get`), `runs pending|get|wait`, `tasks` (list, `show`, `commitments`), `routines` (list,
`show`, `log`) and `agents` (list), with only `--json`, `--plain`, `--project` and `--agent` beside them
(`tools/apx-reads.ts`). Every part of the command line must read, as for any reader: `apx status && apx chat …`, a
redirection into a file or an expansion still asks. Anything else, the CLI by a path (`~/.local/bin/apx`), through a
launcher (`pnpm exec apx`, `bash -c`), `secrets` in any form, and the `127.0.0.1:<port>` rule for the API stay
`always`. Its output still counts as outside content (`reachesOut`): what a thread holds may come from a channel.

<a id="d-198"></a>
## D-198 — 2026-11-05 — Agents work in the owner's Chrome only for what they wrote in its side panel
*Revised by [D-223](#d-223) (2026-11-12): a routine and a task the owner created reach their Chrome too.*
*Revised by [D-226](#d-226) (2026-11-13): a helper delegated to for such work reaches it too, and a form holding a
password is the owner's to send.*
The owner wanted APX's Chrome extension to do what browser extensions of other agent apps do: drive their real
Chrome, where they are signed in. APX already has two browsers (the desktop app's embedded one and the core's
headless one), and the owner decided which one a turn uses: **the owner's Chrome only for words written in APX's
panel in Chrome; everything else keeps APX's own browser.**

How it fits the node model (rules 1 and 3):

- The extension (`apps/chrome-extension/worker.js`) holds no APX logic. It answers four requests (list, open, close,
  show) and relays DevTools commands through `chrome.debugger`, only for tabs of a tab group titled "APX". The
  owner shares a tab by dragging it into the group; tabs outside it are never read. Moving a tab out detaches the
  debugger. No host permissions and no content scripts.
- `apx chrome-host` (`apps/terminal/src/chrome-host/`) is a native messaging host Chrome starts for the extension's
  exact origin. It is a node with the `chrome` capability (`CHROME_CAP`), apart from `browser`, so the most recent
  node never replaces the desktop's. It drives tabs with the same `CdpPage` as the headless and desktop browsers, so
  credential fields stay refused (rule 10) and every document load passes `assertNavigable` through `Fetch`.
- The core on the default home writes the launcher (`<home>/bin/apx-chrome-host`, home and port, never the token) and
  the host manifest into each Chrome-family browser that has a data folder, at every start (`nodes/chrome-host.ts`),
  like the `apx` command. A core with a home of its own (a test daemon, a second `pnpm dev`) registers nothing unless
  `APX_CHROME_HOST=on`: there is one registration per browser. Windows needs the registry and is not done yet.
- `threads.send` takes `via: "chrome"`; only a call with the owner's own access stamps it on the run's origin
  (`inChrome`), never an agent, an outside app or a channel. The panel sends it when loaded as `?quick=chrome`, which
  the extension's frame does; any other client with the owner's access could send it too. The flag gives no new
  permission: it only picks the browser. An answer to an input such a turn raised stays in Chrome.
- A Chrome turn offers the browser tools even with no other browser, and routes every `browser.*` call to the Chrome
  node. When Chrome is not connected the tool says so: it never falls back to another browser the owner did not
  choose. Holds, idle closing and consent epochs do not apply to the owner's own tabs.
  *Revised by [D-346](#d-346): the tabs APX opens there are held, used again and closed.*

Refused in Chrome, with a reason the agent can pass on: other browser profiles, page JavaScript (D-165 binds consent
to APX's browsers), filling stored secrets (D-193: the owner signs in themselves), importing logins (Chrome has them)
and hand-off (the owner is right there). Cancel on Chrome's "started debugging" bar marks the tab as the owner's; it
comes back only when the owner moves it out of the group and in again. A tab showing APX itself is never read or
driven (checked on its live address by the host, and by the worker against the panel's origin), and the worker relays
only the DevTools methods APX's page driver uses.

Revised 2026-11-30 (extension 0.3.0): the worker also relays `Page.startScreencast`, `Page.screencastFrameAck`,
`Page.stopScreencast` and the `Page.screencastFrame` event, so the chat can picture a tab without bringing it to the
front. The picture is a screencast of the tab: Chrome scales the frames, the host acknowledges them (that paces
Chrome) and stops the screencast 8 s after the last frame was asked for. A page that sends no frame gets one plain
still, and an extension that refuses the screencast gets plain stills every 2 s. A `Page.captureScreenshot` with a
scaled `clip` is never used on the owner's tabs: Chrome emulates a smaller viewport on the real tab until the capture
completes, so a tab behind others stayed squashed and a visible one flickered. It reads nothing more of the page than
a screenshot does and needs no new permission; a tab the owner took back with Cancel is not pictured.

Revised the same day at the owner's request: in any turn of the owner's own (their words in the app, on the phone or
as the owner on a channel, or their answer in such a turn), `browser_open` takes `chrome: true` to open the tab in
their Chrome, and every call naming a Chrome tab (`c<n>`) goes there; that turn also lists the APX group's tabs
beside APX's own. Such a new tab asks the owner like any `ask` action (it goes on alone where the mode allows). A
contact's turn, a routine or another agent's request is refused by the core (`ownerAsked`), and never sees those
tabs. The side panel's turns stay all-Chrome.

Revised 2026-11-06 at the owner's request: a call for their Chrome with no Chrome node first waits briefly for one
(the extension's worker reconnects within a moment), and `browser.open` then starts the browser whose profile has the
extension (`nodes/chrome-launch.ts`, Chrome first) and waits for it to connect. The agent hears what the owner has to
do only after that: add the extension, turn it on, or open Chrome. The side panel is never needed for the connection.

Known limit, left for later: with the extension in more than one browser or profile, the Chrome node that connected
last serves every Chrome turn. (Work delegated from a Chrome turn and a login form Chrome filled were limits here too:
[D-226](#d-226) closes both.)

<a id="d-199"></a>
## D-199 — 2026-11-05 — An outside engine's checklist is APX's plan
D-191 gave every chat a plan, but Claude Code, Codex and ACP sessions run their own loops: a Codex or ACP agent's
checklist never reached the chat, and Claude Code was never told to use APX's `plan`. The owner wants those engines to
work with APX's plan, cards and approvals instead of their own.

- **One path.** An engine's checklist goes through the same `plan` tool call our loop makes (`harness/engine-plan.ts`,
  `io.execute`): the same card and step, the checklist under the answer, `Task.plan` in a task's chat, and the progress
  guard reading it (D-188). Each change is sent once, in order, and the answer is written after it. Steps are cut to one
  line and to the tool's cap, never refused.
- **Codex**: its plan tool is off by default since 0.152, so the harness turns it on (`tools.update_plan.enabled`) and
  maps its `todo_list` item. `codex exec` says only which steps are completed: the first open one is shown under way
  until the turn ends.
- **ACP**: `plan` session updates (the whole list each time) map by status; a tool call whose input carries a `todos`
  list (OpenCode's todowrite, which sends no `plan` update) is shown as the plan and gets no card of its own; cancelled
  steps are left out.
- **Claude Code**: 2.1.x has no TodoWrite; its task list (TaskCreate/TaskUpdate), subagents and AskUserQuestion stay off
  (the `tools` list), so `plan`, `delegate` and `ask_owner` do those with APX's cards. One line in its appended prompt
  says its checklist is `mcp__apx__plan`. In a spike, Sonnet then planned and marked each step; Haiku skipped a
  three-step job with or without the line, and Claude's own task tools went unused when offered.

*Amended by [D-313](#d-313) (2026-12-13): Claude Code keeps its own task list and subagents; `plan` is no longer
offered to an engine's model, and still shows Codex's and ACP agents' checklists.*

Rejected: offering Claude's task tools and mirroring them (their ids are stateful across turns and resumed sessions, and
the model did not use them more than APX's plan), aliasing native tools to APX's (`toolAliases`: the arguments differ),
and also telling Codex and ACP agents to call APX's `plan` (two plans for one turn).

<a id="d-200"></a>
## D-200 — 2026-11-05 — The chats' history is trimmed to what a model can still read, and the file gives space back
*Amended by [D-314](#d-314) (2026-12-13): a view no longer stubs output by age, so level 2 is no longer given; a run is compacted once it lies behind every view.*
A heavy user's `apx.db` reached 4 GB and the panel slowed; the owner's was 1.1 GB after a month. Nothing pruned,
compacted or vacuumed it, and a tool result was kept up to three times: the step's `output` (the whole text, up to
2 MB, for `read_output`), the step's `result` (its first 4,000 characters, read by recovery, recall, memory procedures
and delegation checks) and the `model_log` item (what the model saw, rebuilt into every turn's history). On the owner's
store `model_log` was 491 MB (tool results 197 MB, Responses models' encrypted reasoning 119 MB) and `steps` 416 MB
(`output` 225 MB, of which 133 MB were texts the model had received whole). The panel renders `messages`, never these.

The rule: **stored copies shrink only to what every view of the chat already reads**, so the history a live chat sends
(and so the cached prompt prefix, rule 12) stays byte for byte the same.

- **One whole copy.** A step keeps its full `output` only when the model got a cut copy with a `read_output` ref
  (`engine/executor.ts`); otherwise the model log already holds it. `result` stays as it is.
- **Levels per finished run** (`runs.trimmed`, `engine/store-retention.ts`): 1, whole outputs no logged ref points at
  are dropped (any finished run, so older installs lose the duplicates); 2, at least 14 days after it ended and with at
  least `2 × FULL_OUTPUT_RUNS` groups after it in each chat holding its log, long tool output is stored as the very stub
  `pruneOutput` shows for it (the compactor reuses `historyGroups` and `pruneOutput`, so the stub is the same bytes),
  and its kept outputs go (their ref is no longer shown to any view); 3, once its rows lie before the start of a view
  four history budgets wide (or behind the chat's summary), the encrypted reasoning goes too. A chat with an unfinished
  turn is not touched. The margins cover views that reach further back when forgotten notes remove newer turns.
- **The file gives space back.** A new store is `auto_vacuum = INCREMENTAL`; the background check (`store-retention`,
  every 10 minutes) frees up to 100 MB of pages after its pass. A beat's work is bounded: each run it looks at counts,
  also one that can go no further yet, and measuring a chat's view counts by the log rows it read; the next beat goes
  on from the run where this one stopped ([HISTORY](HISTORY.md#retention-beat-freeze)). An older store needs one
  `VACUUM` to become incremental: `apx doctor --fix` calls `storage.compact`, which does every due pass at once and
  rewrites the file when the disk has twice its size free (otherwise it says so and frees nothing yet). The core blocks
  while it runs (about 20 s for 1.1 GB), so it is the owner's call, not the clock's.
- **What changes for the owner.** Rewinding or forking a chat to a point more than 14 days and four turns back gives
  the model those old tool outputs as the stub ("call it again if you need it"), and, further back, without its own
  encrypted reasoning. The newest turns of every chat, including finished delegations that may be continued, stay whole.

Changed 2026-12-02 ([D-305](#d-305)): compaction starts 7 days after a run ended, not 14.

**A copy first, and the owner can find it.** `storage.compact` writes a compact copy of the store
(`VACUUM INTO`, `backups/apx-before-compact-<date>.db`) before it trims anything, and changes nothing when the disk has
no room for the copy plus the rewrite. The copy is the owner's like any backup: it goes only when they delete it
([D-185](#d-185)). Besides `apx doctor --fix`, **Settings › Storage › Compact** runs it after a confirmation, and a
news entry (`store-compact`) tells an owner whose store is over 500 MB and not yet incremental; agents still cannot
run it, because chats wait while it does.

Measured on a copy of the owner's store (1,110 MB): `apx doctor --fix` today 890 MB (`steps` 416 → 259 MB, `model_log`
491 → 438 MB) in about 30 s; with every run past the 14 days, as in steady use, 727 MB (`model_log` 305 MB). One
background beat took 0.4–0.7 s.

Rejected: deleting rows behind every view (rewind and fork to old messages need them, and compacted they are a small
part), trimming `steps.result` (recall and memory procedures read old results), a startup migration doing the trimming
(minutes of blocked start on a 4 GB store) and a full `VACUUM` on the clock (it blocks the core and needs the disk
space).

<a id="d-201"></a>
## D-201 — 2026-11-05 — A large store stays fast through indexes, not a second thread
An owner's store reached 4 GB and the panel froze. `node:sqlite` runs on the core's only thread (D-015), so every
statement that walks a whole table stops RPC, channels and the panel for as long as it reads. On a 4.5 GB copy the core
blocked 6.2 s and 3.4 s at startup (8.4 s of SQL) and up to 0.6 s on a panel reload; static files waited a second
behind it. A CPU profile of the panel showed ~92% of the core's busy time inside SQLite: JSON parsing and result
validation were small. The scans came from a handful of reads run often: the spend breaker walking a chat tree by
`parent_id` and `context.asked_from`, the engine's ticks reading `context.owner_unread` and `held`, `waitingIn` at
startup, finished jobs and runs ordered by `ended_at`, usage since a date, the outbox list, and memory upkeep listing
every chat's runs and every agent once per run. A cascading delete also scanned each child table without an index on
its foreign key (a sub-thread delete took about 1 s).

- **Hot reads use an index.** The migration adds the indexes those reads need (partial or on a JSON expression where
  only a few rows match) and the reads that sorted before their `LIMIT` were rewritten to walk an index in order.
  `db/hot-query-plans.test.ts` runs each repo function and fails when its plan scans a growing table or sorts a paged
  list. Without `ANALYZE` statistics SQLite plans an empty store like a large one, so the test sees the real plan; for
  the same reason the core does not run `ANALYZE` or `PRAGMA optimize`, which would let plans change per owner.
- **Every foreign key into a growing table has an index**, checked by the same test file, so a delete never scans its
  children.
- **Reads stay on the main thread.** After the indexes the same reload spends 0.7 s in SQL in total with no block over
  150 ms, and startup has one 1.6 s block, including the migration. A read-only connection in a worker would free the
  thread for long analytic reads (usage over months, full-text search, exports), but it makes those store calls async and
  needs a second WAL reader; it is the next step only for a read that cannot use an index, never for a hot one.

The migration reads each indexed table once: on a 4.5 GB store it took 0.2 to 4.9 s, once, at the first start.

<a id="d-202"></a>
## D-202 — 2026-11-06 — Comments when the plan is done or to ask someone; one agent works a task, help at the end
D-188's one comment a turn did not stop the noise: a payments task reached 171 comments in a day, and a scheduler task
23 in one night. Every continuation, result and review round is a new turn, so the agent on it posted its progress in
each, and the reviewers it asked (security, QA, architecture) posted their verdicts on the task as well as answering
it. The owner reads none of that; they want a comment when a plan is done, when the direction changes or when someone
is asked something. Three agents also worked one task at once, each asked mid-way whether to do one thing or another.

- **Comments, by rule** (`commentNoise` in `tools/tasks.ts`): `task_comment` posts in a turn the owner started (their
  words, `ownerWordsOf`), when the text asks someone (`@owner`, an `@agent`), or once the plan is all done and this
  agent has not commented since its last step was done (`progress_at`). Otherwise it is refused with "progress goes in
  your plan". An agent answering another one (an `a2a` chat, not the task's assignee) never comments: its answer goes
  back to whoever asked, and a consult's answer already shows on the task's card. A change of direction the owner must
  know is a question for `@owner`. The task block and the tool's description say the same, in fewer characters.
- **One agent works a task** (`midPlan` in `tools/agents.ts`): in a task's chat, its assignee's `delegate` is refused
  while any step but the last is left (the last may be the review), and with no plan, unless the owner started the
  turn. Work for someone else becomes a subtask; a lead (a CEO or CTO agent) plans with tasks and subtasks. An
  `@teammate` in a comment still opens a consult on the task (D-132), so asking stays visible and bounded (two a
  comment, and a consult asks nobody). *Amended by [D-228](#d-228): a worker of the agent's own may help at any point.*
- **Two at once**: `MAX_ACTIVE_DELEGATIONS` goes from three to two; the next ones wait in D-096's queue.
- **No blank runs**: an answer posted on a task joins its text parts only, so the tool calls between them no longer
  leave dozens of empty lines.
- **Cleaning what piled up** (`tasks.tidy`, the super-agent's `task_tidy`): takes the named agents' plain comments out
  of a task's conversation (the owner's words, cards and anything else stay, reported as `kept`) and may leave one
  summary. The tool is offered only while an open task has 15 or more agents' messages (`tasks.noisy`), so a default
  turn carries nothing for it; with no task it lists those tasks, with one it lists its comments, and removing always
  shows the owner a card, whatever the mode. A release news entry (`task-comments`) offers it to owners who have such
  tasks: the super-agent says what it would take out and the summary it would leave, and removes only after a yes.

Rejected: a comment quota per task (the owner's own turns and real questions must always get through), letting
reviewers comment when they find a block (every review found one, D-188), and removing comments by a heuristic
without the owner seeing what goes.

<a id="d-203"></a>
## D-203 — 2026-11-06 — What the owner asks the super-agent for follows its mode; a short list keeps the card
*Auto part superseded by [D-267](#d-267) (2026-11-23): in Auto what the owner asks runs unless outside content is in the turn.*
The owner asked the super-agent, on Total, to add a contact and their WhatsApp, and got two cards. Since D-140 and D-143
every `apx_settings` change, and every `agent_set` and `task_tidy` change, showed the owner's card in every mode with no
"always" answer. The owner wants the super-agent independent: what they ask it themselves, it does as its mode says,
like any strong action; reads never ask (they did not before either).

- `ownerSetting` now means only "at the owner's own word" (D-140's origin gate stays: another agent, a contact, a
  routine or a job gets "only when the owner asks you themselves"). It no longer forces a card; `keepsCard` alone does.
- A change is `always` (Auto, Accept edits and Manual ask; Total and a rule `auto` run it). `Setting.asks` lowers or
  raises it per method: `untrusted` runs in Auto unless outside content is in the turn (contacts, their addresses,
  removing one, stickers, renaming or pinning a chat, memory reindex and upkeep, an imported chat's digest); `card`
  keeps the card in every mode, never granted for good: MCP servers (a command and keys on this computer, D-141),
  channels (who gets in, D-138), email signatures (text on every outgoing mail), the isolated computer per agent
  (D-151), an agent's limits and `agent_limits`, deleting an agent for good, publishing a widget, and anything that
  makes someone else the owner: an address added with no person, claiming an address, the owner role or the owner's
  own record (D-144). `answer_contact_request` (letting someone in) and `task_tidy`'s removals (D-202) keep theirs.
- An `ownerSetting` call that ran unasked under the mode acts as the owner (`callAsOwner`), as an `always` one did.
- `apx_flow` keeps every change on its card (`AreaToolSpec.asks`): publishing and running a Flow by hand (D-184) and
  its tables are left as they were.
- `agent_set` joins `TOTAL_SKIPS`: autonomy and the main model stay the owner's there (D-060), so Total changes the team.

Contacts stay in `apx_settings` rather than a tool of their own: a separate tool would be paid in every turn's tool
definitions (rules/PROMPT_SIZE.md) for the same rule, which `Setting.asks` already says per method.

<a id="d-204"></a>
## D-204 — 2026-11-06 — The agent decides whether a message needs an answer; the owner only allows emoji or not
A closing message ("ok", "gracias", "jaja", a lone emoji, "no gastes más tokens") was spotted by a word list
(Spanish and some English, at most eight words) and settled before the model: left in silence, or with **React**
answered by rule (❤️ for thanks, 😂 for a laugh, 👍 otherwise). The agent could already choose silence (`SKIP`) or any
emoji (`REACT …`) for every other message, so the same choice had two deciders, and the list missed every other
language ("merci", "obrigado" reached the model anyway).

- **No list.** Every chat message reaches the agent, whose chat style already offers `SKIP` and `REACT`; the prompt
  does not grow. Each "ok" now costs a model call, and a contact's counts toward the hourly limit like any message.
  Only a short "pará" while the agent works is still read without a model: it cancels the turn, it does not answer.
- **`reactions` (boolean, none: on) replaces `closers`.** Off, the turn's context says "no reactions" and a `REACT`
  answer on that channel is dropped like `SKIP`. A stored `closers` value is dropped on read: the panel saved the old
  default with every channel, so a chosen "silent" cannot be told from one never chosen, and every channel starts on.
- A supervised contact's closer now gets a draft like any message; when the agent would not answer, the owner gets
  the "no answer needed" notice that other such messages already got.
- The owner's "genial, funcionó" on a channel now runs a turn, so the procedure note it confirms comes from that turn
  (`captureProcedure`); the path for owner words kept without a turn is gone.

<a id="d-205"></a>
## D-205 — 2026-11-08 — Each channel account is a channel, answered by the super-agent or a project's head
People run several businesses or projects through chat apps: two WhatsApp numbers, a bot per project. A channel had
one `agent_id`, the panel assumed one account per app (`id === type`), and its picker offered only the default
project's agents, so a project's agent could never answer a channel.

- **An account is a channel.** A second account of an app gets its own id (the app's name for the first, a random
  suffix after it, never the number or token), its own sign-in, contacts, chats, outbox and sidebar row, and a name
  numbered from the second on ("WhatsApp 2") that the owner can change. A save without a name keeps the saved one.
- **The core makes a new account** (`channels.add`): it mints the id, names it, has the super-agent answer it and gives it
  the defaults every account starts with (`CHANNEL_DEFAULTS`), so no client repeats them. iMessage is one per Mac, in
  `channels.add` and `channels.set` alike (two would read one Messages database and answer twice). An account added
  but never connected (the panel closed meanwhile) is dropped when the core starts again. `contacts.add` makes a contact
  and its address in one transaction, and refuses an address someone already has.
- **Who answers.** `agent_id` answers the owner in the channel's own chat; `contacts_agent_id` (none: `agent_id`)
  answers its contacts and rooms. The picker lists the super-agent and each project's head (`teamHead`); the rest of
  a team is reached through its head. A chat takes the project of the agent that answers it.
- **Open chats follow a change** of either one, in the same transaction as the save, and only while the previous agent
  still answers them: a chat the owner handed to another agent keeps it, and an unrelated save moves nothing.
- **Home stays the default** for the owner's own words (one conversation from every app), and it is the super-agent's:
  only a channel it answers may take the owner there. A channel answered by another agent keeps the owner in its own
  chat (`channels.set` saves `owner_thread: "own"` for it, and inbound and outgoing never fall back to Home); the
  settings show "Own chat" fixed and say why.
- **Saved channels keep their meaning.** Before, Home took the owner's words whoever `agent_id` was, so that agent in
  practice answered only contacts. A store migration (the way stored values move, as in [D-106](#d-106)) saves each such
  channel as it worked: `contacts_agent_id` the old agent, `agent_id` the super-agent, Home kept. A channel already on
  its own chat, answered by the super-agent, or with a contacts agent of its own is left as it is.
- **Contacts stay sealed** (D-014, D-022) whoever answers them. A project's head answering a contact gets no more
  tools than the super-agent would.
- **Channels is a screen of its own**, beside Flows in the sidebar, not a section of Settings: it lists every account
  with who answers it and what waits, and each account's settings open in a dialog of parts (account, who answers,
  behavior, stickers and emoji, rooms, contacts, approvals, activity) saved together with Save; a sign-in (token, password) and a connect
  act at once. A new account opens on its connection and keeps the rest closed until it is connected. What is not one
  account's (when unanswered questions follow the owner) moved to Settings › Interruptions; links to the old place
  (`apx:settings/channels`) open the screen.
- **What a contact's chat may do is set per account** (`ChannelInfo.contacts`: requests, appointments, the owner's
  notes, any hour), and a person keeps only the rights the owner set on their card (`Person.perms`, partial), which win
  on every account; null gives one back. Owner notices go out only on an account the super-agent answers.

Rejected: removing Home as the destination of the owner's words, migrating saved settings to "own chat" (it breaks
the one conversation), reading old settings the old way at every load (a shim kept forever, rule 14), resetting a chat's agents on every incoming
message (it undoes hand-overs), and per-channel "customer service" modes that give admitted contacts, strangers
included, the agent's tools and MCP servers, with a model's JSON answer as the gate in the reviewed mode. Contacts'
messages are untrusted (rule 10); opening tools to them needs its own design: the exact tools the owner lends, what
each may reach, and who confirms what.

<a id="d-206"></a>
## D-206 — 2026-11-08 — The office clock filters task eligibility in SQL; stall recovery walks a cursor
Start times, the hourly pickup and the stall check each listed the 500 most recently active open tasks and filtered
them in code, so in an office with more open tasks an eligible older one was never seen (#139).

- **Start times and pickup filter in SQL** (`domain/task-lanes.ts`): open, not proposed or in review, described (blank
  as the start reads it: SQLite's `trim()` is given every character JavaScript's `trim()` strips), an agent that exists,
  no chat yet, not held, start time come (pickup: assigned since `task_work_since`), ordered as before (start time;
  priority then nearest due date) and limited to the three that start. Every condition the start checks again is in the
  query, so a task that cannot start never takes a slot; a tripped chain turns into a hold and leaves the query. No
  cursor or saved state is needed.
- **Stall recovery walks a cursor.** Whether a task stalled depends on its chats' last turns, which SQL does not filter
  cheaply, so the check takes the next 100 tasks in progress (in progress, an existing agent, not awaiting the owner,
  no open subtask) after a cursor saved in settings (`task_stall_after`), wraps once to the start, and asks at most
  three agents; the cursor stops at the last task looked at, so the rest wait for the next check. Before, one check
  could start as many agents as there were stalls among 500.
- **Capacity and the recovery window.** The window stays 20 minutes to 24 hours after the last turn, and the check every
  ten minutes: a full cycle takes `ceil(N / 100)` checks for N tasks in progress, so up to about 14,000 tasks in
  progress are each looked at within a day. Beyond that, or with more than about 430 stalls a day, some stalls pass
  the 24-hour window and stay for the owner, as any task left longer than a day already did. Widening the window or
  the pace is a product decision, not part of this fix.
- **Not done here.** No per-project rotation, time slicing or candidate queue: one check looks at a bounded page, and
  each task's own inspection (its chats' family) is as before. Who a held or later start acts as (#132, #141, #142) is
  unchanged.

<a id="d-207"></a>
## D-207 — 2026-11-08 — A project head's task reports back to the chat it was started from
A project's head (the team head the agent directory names) that hands a task to a specialist from its own project chat never heard how it
ended: the close report went to whoever created the task and to the super-agent, and a reviewer's request for changes
went only to the task's author. The head then reported "assigned" to the owner and stopped, or asked the owner what
happened to work it had started itself.

- **Recorded at the start** (`startTaskWork` in `engine/task-work.ts`): when the head starts a task from a project chat
  that is not a task's own, the task's chat keeps `coordination_from` (that chat, the head's run, the work run). A held
  start that resumes later goes through the same place, so it is recorded then. Any other start (the owner's, another
  agent's, the head's from elsewhere) clears it: it is the coordination that most recently started the task.
- **Trusted only if it checks out** (`coordinatedTaskSource` in `engine/task-report.ts`): the record counts only while
  the head's run is in that chat, the chat is in the task's project, and the work run is in a chat of that task, was
  started by that same run and began after it. Anything else, a forged or stale record included, is ignored.
- **What the head hears**: the task's close report, as any recipient (D-076's report), unless it closed the task itself.
  A reviewer that sends the task back (`reviewEnded`) also tells the head with a `task_feedback` turn, framed as team
  feedback and not an approval, once per reviewer run (`coordination_feedback` in the head's chat) and not while that
  chat is paused (D-081).
- **No new authority**: hearing a result grants nothing. What the head does next goes through the same assignment,
  proposal and review rules (D-079, D-131).

Rejected: sending results to every project chat of the head (the owner would see reports in chats that never asked),
and trusting `coordination_from` without checking the runs (a task chat's context is not proof of who started it).

<a id="d-208"></a>
## D-208 — 2026-11-08 — A task's agent carries it to delivery; publishing is medium, a release is hard
*Amended by [D-322](#d-322) (2026-12-18): the giver's delivery check does not run for a task made from Home; its close is a notice there, and its own review checks it.*
A blog the owner asked to publish sat finished on a branch for a day: its agent read "do not push unless authorized"
in its role, every teammate it asked answered as a gate, and a plain push of the site waited for the owner like an
`rm -rf`. The owner's rule: easy things that can be undone are published, hard ones are asked.

- **Publishing a branch is a medium action** (`tools/shell.ts`): a plain `git push` runs in Auto like any other
  command. A push that rewrites or deletes what others have (`--force`, `--delete`, `:branch`, `+ref`, `--mirror`,
  `--prune`) or cuts a release (a tag, `--tags`, `gh release`, `npm publish` and the like) stays `always`, the
  hard kind, and keeps its card in Total too (`publishCard`, `keepsCard: "grant"`): only the owner's "always for this
  agent" skips it.
- **The owner may want to be asked before publishing**: `publish: ask` on the owner (Settings › Account, `apx owner
  set publish=ask`) makes a plain push keep its card the same way. The default, `auto`, publishes without asking.
- **Reviews inform, never gate** (`REVIEW` in `engine/context.ts`, `reviewEnded` in `engine/task-work.ts`): a reviewer
  reports what works, what fails (and whether it breaks what was asked) and what it could not check, opening with
  "Approved" when nothing asked fails. Either way the task goes back to its agent: a clean report says it is theirs
  to deliver, a failing one is "a report, not a verdict". Only with no agent on it, or its agent paused, does the owner
  hear it is ready to close. Amends D-188's one verdict (Approved, Approved with notes, Blocked), whose "Blocked" read as
  a stop every teammate could pull.
- **The agent on a task delivers it** (`engine/office.ts`): it owns the task until it is delivered; publishing it,
  when the task asks, is part of the work. A step that can be undone it does; a hard one (a release or tag, a payment,
  a production data migration, a message as the owner) waits for the owner. It closes with what works, what is left
  and how ready it is, 1 to 5.
- **Whoever gave the task checks the delivery** (`DELIVERY_CHECK` in `engine/context.ts`, the `task_result` framing):
  1-2 goes back to its agent with `task_close state:open, rework:true` and what to fix, without asking the owner; from
  3 up it sees that what was to be published is out, puts only a hard step to the owner with a recommendation, and
  always tells the owner how it ended. For the owner's tasks that is the super-agent.
- **A part does not start while a teammate it asked is still answering** (`engine/task-continue.ts`): the answer
  comes back to the chat on its own.

Rejected: a score threshold the core enforces (the score is the agent's word, and what decides is whether a step can
be undone), and a separate "ready" status (closing with the report already reaches whoever gave the task).

<a id="d-209"></a>
## D-209 — 2026-11-08 — An agent's place in its team is told by APX, not written in its prompt
Role prompts named people ("You report to Pia", "goes to Lorena, never to Saba") and broke whenever the team changed:
an agent followed a name instead of the work. Every agent already has `parent:` and `area:` in its file.

- **The system prompt says it** (`teamPlace` in `engine/context.ts`, `placeOf` in `engine/turn.ts`): under the
  agent's first line, who it answers to (its `parent:`, resolved in its own project first) and its area, and that work
  outside its area goes to that area's agent or to the super-agent when none fits. The super-agent and an agent with
  neither get no line. It changes only when the team does, so the prompt stays cacheable.
- Role prompts keep the craft (how to build, what to check) and name roles, never people.

Rejected: a written chart of who talks to whom (the owner's own diagram drifts from the team, and a hand-kept chart in
every prompt is what broke).


<a id="d-210"></a>
## D-210 — 2026-11-09 — Agents carry work through; "blocked" is what is out of their reach
Task chats stopped far more than they finished: in a week of the owner's office 266 answers ended "Status: blocked"
against 211 "done". The four-line report every message between agents asked for (`REPORT` in `engine/context.ts`)
had only those two states, so work left came out as "blocked" (one agent listed the 15 articles it had still to write
as its unblock), and it reached the agent's own task too: the task's start, a teammate's answer ("go on with the
task", next to "your final answer goes back to them") and a review all came as a one-off ask to answer once.

- **The report has a middle state**: done, partial (what is left and why it stopped) or blocked, defined as nothing
  more in the agent's reach (access, a login, an owner's decision). It does the work as far as its tools reach first.
- **The agent's own task is not a one-off ask** (`on_task` on the agent origin, set in `ask()` in
  `engine/task-work.ts` when the agent is the task's assignee and not a reviewer handed it): a teammate's message
  there is framed as work on the task, which it carries until `task_close`, stopping only for what the owner must do
  (`awaits_owner`) or what nothing in its reach can fix. No report envelope, no "goes back".
- **A teammate's `@name` of the task's own agent reaches its chat for the task** (`consultFromAgent`): before, it
  opened a consult on the side that told the agent "the task's work is not yours", so the super-agent's "go on" to the
  agent on the task was answered in a side chat while the work stood still.
- **Recovery reads as sentences** (`RECOVERY`): find why, fix it with its own tools and permissions (another way or
  source, freeing its own tabs or processes), retry only after a change, and only then report blocked, with the
  error, the attempts and what is needed. Never around access, a login, a quota or a handoff.
- **A task whose way stops leading to the goal changes plan** (`taskBlock`): the owner hears only what only they can
  give or decide.

- **Checking is progress** (`stalled` in `engine/progress.ts`, `continueTask`): one part that only reads after one
  that changed something (the turn that started the stretch counts) is verifying, so the next part starts; two
  reading parts in a row still stop it.
- **An agent naming a task's own agent again wakes it** (`resuming` in `rpc/tasks.ts`): the super-agent's
  `task_update` with the same assignee answered "updated" while the agent stayed idle, and it told the owner the work
  had resumed. The owner's edits from the panel carry every field, so they never restart the work.
- **A partial delegation is carried on** (`REDIRECT_NOTE`): with nothing waiting on the owner, its caller has what is
  left done instead of only reporting it.
- **Where code goes is the agents' call** (`CODE_PLACE`): the project's AGENTS.md or note, else not a git repository
  means in place and a checkout means a worktree, saved as a project note. Replaces the five-option question to the
  owner, which the owner added for lack of a rule and found out of place.

- **The super-agent picks how to split work** (its role line in `systemPrompt`): several pieces and the owner did not
  say how, it picks (one task each, a plan first, or doing it) and says which in a line, asking only before a large
  fan-out. Amends D-160's ask-every-time.
- **One review at a time** (`reviewRequested`): an agent that @mentioned its reviewer and then put the task in
  review started two checks of the same work by the same agent, each asking the owner for the same browser steps.
  A consult its agent opened with the reviewer and still running becomes the review.
- **A brief gives no way out** (`delegate`'s description): the super-agent's briefs added "if it cannot be done,
  return evidence" or "no retries", which the delegate read as permission to stop at the first obstacle.
- **A profile is a layer, never a stricter mode** (`examples/profiles/secretary`): the secretary's "sending or
  changing anything outward: confirm first" asked for more than the owner's permission mode, even in Total. It now
  goes ahead with the work and prepares what the mode leaves to the owner.

- **Commands ask by what they do, not by the word apx** (`runsApxCli`, `apxReads`, `mayChange`): in the week's real
  asks every command naming APX was "high impact": `apx mcps list`, `apx usage 7`, `apx --help` beside `ls ..`,
  `command -v apx`, `test -f .apc/migrate.md`. A part that only reads with the CLI now acts as nobody, whatever else
  the line does (any `--help`, `mcps list`, `usage`, `jobs`, `projects`, `models`, `artifacts`, `skills`, `owner`,
  `news`); `command -v` only looks it up; AGENTS.md or `.apc/` count only where a part of the command could change them
  (not a reader, or a redirect into them). What stays always: the CLI acting as the owner (`runs respond`, `owner
  set`, `tasks done`, `chat`…), any CLI run with a variable set before it (it could point the CLI elsewhere with the
  owner's credentials), APX's API by its port, destructive commands and releases. Amends D-197.
- **The visual check fixes the browser first** (`VISUAL_CHECK`): a tab limit, a dialog or the size is the agent's to
  fix before it calls a change unverified.
- **Giving up comes after trying**: the promise line says "if you cannot after trying, say why and who can", and a
  worker calls a source unreadable only once another way to it failed too (another URL, a copy, a search).
- **Staging or copying AGENTS.md is not changing it** (`mayChange`): `git add`, `commit`, `diff`, `log`, `show` and
  the like leave the file as it is, and a program whose paths are all known changes it only where it writes there
  (`cp AGENTS.md /tmp/x` reads it). A program the path analysis cannot follow (`python3 fix.py AGENTS.md`) still asks.
  A `for` loop's list is only names: it counts as a change only when a part of the loop's body could change anything
  (`for f in AGENTS.md …; do sed -n … "$f"; done` reads).

- **Git follows what was asked, in the prompt, not a gate** (`GIT_ASKED`, told to whoever can change files): commit,
  pull, merge or push only when the owner or the task asked, or a project rule or note says how (web straight to
  main, a tag from staging to main after preflight and verify); else one `ask_owner`. The shell's own levels are
  unchanged (a plain push follows the owner's publish setting; a force push, a tag or a release always asks). The
  realistic owner's system budget rises to 8,150 for it (`rules/PROMPT_SIZE.md`).

- **The browser does what agents used JavaScript for** (`CdpPage` in `packages/protocol/src/cdp.ts`, `browser_type`):
  of the week's 22 JavaScript asks, nearly all read a link's address or a field, picked a list option, filled a rich
  text editor or attached a file. The page view now shows each link's address and makes a contenteditable editor a
  field with a ref; typing in a native list picks the option with that text through APX's own fixed function (no agent
  script); typing a full path into a file field attaches the file when the core found it inside what the agent may
  read (`folderAccess`, never on the isolated computer), and a file field refuses plain text. `browser_evaluate` says it
  is the last resort; it still always asks (D-165 unchanged).

Apart from these narrower command asks, none of this changes a permission, an approval, a hard step or a spend
limit: what waits for the owner still does.

<a id="d-211"></a>
## D-211 — 2026-11-09 — Memory the owner can keep up with: v1 notes marked, shared notes tidied, logs refused, waiting notes told
*Amended by [D-328](#d-328) (2026-12-23): the waiting notes, their tray notice and "Confirm all" are gone.*
The owner's Memory tab had 386 notes "about you", 348 of them v1 imports labeled "written by you", a few agent notes
waiting under "To confirm" that nobody heard about, an "outside content" badge on nearly every agent note, and project
notes that read like release logs. AutoDream ran daily and changed nothing: it only read each agent's private
notebook. Amends D-013, D-111 and D-112:

- **Imported is a source of its own** (`source: "imported"`). The v1 import saves it; a one-time startup pass marks
  earlier imports by exact text against v1's note files (HISTORY.md#v1-imported-notes). Imported notes are reached by
  search only, never as standing notes; agents read them as possibly outdated and may correct them; the owner's edit
  or confirmation makes one theirs. The owner's own notes stay untouchable.
- **AutoDream has two shelves.** Besides the private notebook, a daily pass per place tidies its shared notes (the
  project's, or the global ones outside a project) written by agents or imported, never the owner's or a note waiting
  for the owner. The same rules hold: the helper only names ids, exact duplicates merge, retirement needs a separate
  review, stale notes go only past 40, and a fifth per day is counted per place across its agents. The shelf is in the
  job's id (`dream:shared:`), so the queue and its settings did not change.
- **Shared notes keep what stays true.** An agent's `memory.add` for the project or global scope refuses a report of
  work done (a commit hash or CI run id with a word like committed or released, or a dated entry); an agent's own
  notebook may still keep a diary.
- **Waiting notes are told.** One `memory` notice stays in the tray while any note about the owner waits, and
  "Confirm all" confirms the listed ones. The outside-content marker still governs how agents read a note but is not
  shown: it marked almost every agent note and offered no action (rule 31).

<a id="d-212"></a>
## D-212 — 2026-11-09 — In Auto, typing on a page this computer serves does not wait for the owner
Amends D-106 for `browser_type`. Its level is `untrusted`, so in Auto, once a page was read in the turn, every typing
call waited for the owner. Most such asks came from the visual check APX tells agents to do on their own app
(`VISUAL_CHECK`): an agent filling a form of its Laravel app at `127.0.0.1:8127` asked three times in a row, its
reviewer twice more, and the owner found them pointless. The asks guard against a page steering the agent into handing
data to someone else's site. A page this computer serves is reached by a command just as well (`curl` to the same
port), and in Auto the agent runs commands in its folder without asking, whatever the turn read; `urlConfirm`
(D-057, D-121) already treats loopback hosts that way.

- **Only in Auto**: where a command runs unasked. Accept edits asks before a command that changes something, so typing
  there still asks; Manual, Plan and an agent's own rule apply as for any call; Total never asked.
- **What counts**: an `http(s)` address on `localhost`, `*.localhost`, `127.x.x.x` or `[::1]` (`servedHere` in
  `@apx/protocol/cdp`, the host test `urlConfirm` also uses), not on one of APX's own ports, where typing would act as
  the owner: the core's, the panel dev server's and any extra allowed origin on loopback (`appPorts`), which the core's
  headless browser now also refuses to load, as the desktop does. `0.0.0.0`, LAN addresses and `.local` names do not
  count.
- **Decided from the browser, now**: before the card, the executor asks the tool (`Tool.onThisComputer`), which reads
  the tab's address from the browser that holds it (`browser.tabs`, answered by the node), within 5 seconds or the card
  shows as before. When it is served here the call's level is `never`.
- **Checked by the browser as it types**: the call carries `local_only`, and the node (the desktop's tabs, the core's
  headless Chrome, the isolated computer's browser, all through `CdpPage.type`) reads the frame tree and the document
  from CDP, not from page JavaScript: before focusing the field, the tab's address and the origin of the frame holding
  the field must both be served here; right before the text goes in, both again, and the field must still hold the
  focus (read from an isolated world, up through shadow hosts and the frames it can see). Otherwise it refuses with
  `conflict` and nothing is typed. A page that redirected since the core looked gets nothing, and the agent's next call
  sees the new address and waits for the owner. A field in a frame from another site points to `browser_handoff`. A
  page's `prompt()` box (typed through `dialog-text`) has no field: its answer goes only when the frame that opened it,
  as the browser's dialog event reports it, is served here.
- **Not in the owner's Chrome**: its extension does not check the page, so the tool never exempts a Chrome tab and the
  router refuses a `local_only` call routed there.
- **Unchanged**: password, one-time code and card fields are refused as before (D-193 is the only way to fill one);
  clicks were never gated; `browser_evaluate` keeps its own card (D-165).

Known limits: any loopback service counts, not only the agent's own app: a web terminal or notebook on localhost, or a
port forwarded elsewhere (an SSH tunnel). In Auto a command reaches them as well, so this adds no new reach, but tying
the exemption to ports the agent's own commands listen on would be narrower. A frame whose parent is another local
origin cannot see that parent's focus. The last check narrows, but cannot close, the instant before the text goes in.

Rejected: trusting the core's cached tab address (a redirect makes it stale); exempting a page on the agent's word (a
model-set argument); asking the node for a verdict without binding the typing to it (the page can move between the two
calls); the exemption in Accept edits, where it would reach what a command there may not.

<a id="d-213"></a>
## D-213 — 2026-11-09 — What the owner asks in a room that needs tools is handed to Home, never only promised
*Amended by [D-224](#d-224) (2026-11-12): the owner's words stay in the room's chat; Home's turn only carries them.*
A room's turn has no tools (D-041, D-063), so when the owner asked there for something that needed them the prompt
had the agent "say you will pick it up with them on another channel". Nothing recorded or did it: a promise, against
the main prompt's own rule that a promise is not an action.

- **The room answer ends with `HANDOFF`** when the owner's message needs tools (`roomPrompt`). The line is a signal,
  like `SKIP` and `REACT`: `roomHandoff` (`engine/room-handoff.ts`, run from the engine's `ended`, before the channel
  manager posts the answer) takes it out of the answer kept and posted. An answer that was only the line is replaced
  by a short "on it, I'll tell you in private" in the owner's language.
- **Only the owner's own words move**, from a turn whose origin is the room message marked owner by account
  (`role: "owner"`): the run's input text, verbatim, never the model's text and never a member's. From any other
  message the line is only removed, so nobody in a room can turn their text into a request, whatever the model says.
- **Home does it, by the owner's rules on that platform** (D-144, D-150). The words stay in the room's chat and are
  never kept in Home as a message (D-224). On a channel whose owner acts on their word (Telegram, WhatsApp, Signal)
  Home's turn starts at once with the words in its input, told which room they came from. Elsewhere (Discord,
  Slack…) they go through `relayOwnerWords` like the owner's other words there: the super-agent checks them in Home's
  owner-check sub-thread, and the result returns to Home as a delegated result.
- **The result never goes back to the room.** The Home turn has no `reply_to` of its own and the relay leaves Home's
  untouched (`owner_check.reply_to` is optional now): answers reach the owner where Home talks to them (Home's last
  channel, or the app).

- **A burst goes whole.** A room answers one person's quick messages as one (D-041), so the owner's messages kept
  unanswered right before the one answered go with it, oldest first: only theirs, with nobody else's message or an
  answer between, each within 15 s of the next.

<a id="d-214"></a>
## D-214 — 2026-11-09 — A kind of channel fixes the choices that do not fit it; email is mail, not a chat
The account settings were made for chat apps: a pairing code for the owner and for strangers, Home or the account's own
chat, and what a message does while the agent works. On an email account each of these was wrong: the owner had to
mail the bot and paste back a code, every stranger's mail got a code in reply (an answer to spam and to forged
senders), the owner's mail could land in Home, and "interrupt" or "slip in" mean nothing for mail.

- **`channelKindRules(type)`** (`packages/protocol/src/constants.ts`) says, per kind, how the owner marks their own
  address (`code` or `address`), whether "pair" only lists strangers, and what it fixes (`ownerThread`, `concurrency`).
  Chat apps get the default (everything offered); email fixes its own chat and a queue, lists strangers and takes typed
  addresses. Another kind gets rules by adding a row, not a branch in a screen.
- **The core applies them**: the manager reads and saves an account with what its kind fixes (`kindFixed`), so a saved
  "home" or "steer" on an email account never takes effect; inbound lists a stranger of a listing kind like one on the
  owner's own number (no code, no tray notice: the request waits in Approvals with what they wrote). The panel only
  hides the rows a kind fixes and shows the address field instead of the code.
- **The owner's addresses on email are typed** (`contacts.address`, the mailbox's own refused) and trusted only when
  the owner's server verified them: mail from them skips "Who may write" and is dropped unverified even with "Read
  unverified mail" on.

Known limit: one conversation per sender, as before; each mail shows as a card in it, but a new subject from the same
person is not a conversation of its own.

Rejected: a code mailed to the owner as on chat apps (the step the owner found confusing, and a reply to any forged
From); per-screen `type === "email"` checks (the next kind would copy them).

<a id="d-215"></a>
## D-215 — 2026-11-08 — A side question is one model call beside the chat, not a turn in it
The owner wants to ask a chat's agent something quick (what was decided, a name it used) without the question and its
answer landing in a long chat and in every later turn's context. The composer's **+ › Side question** does that.

- **One call, no thread** (`engine/aside.ts`, `threads.aside`): the chat's model as its next turn would pick it (the
  chat's choice, the agent's, the default, the router; never a CLI), a short system prompt in the agent's name and voice,
  and the chat as read-only context (the model log since the last summary, the summary first, shaped like
  compaction's transcript and capped at 60k characters). No tools. Follow-ups pass the side conversation back
  (`earlier`, at most 10 exchanges): the server keeps nothing.
- **What is kept**: only its tokens, in `aux_calls` with the purpose `aside` and the chat's id (Usage shows them). No
  message, run, thread or memory; the next turn never sees it, and no search, title, compaction or notification finds it.
- **Limits**: a 60 s deadline (the client waits 75 s), `effect: true` so a retried request gets the same answer instead of
  a second call, owner-only access. Not in an engine's own session, which keeps its own transcript and runs only its CLI.
- **The panel** keeps the side conversation in memory per chat while it is open, so a layout change does not lose it;
  closing it lets it go.

Rejected: a turn on a hidden child thread (every listing of sub-threads, delegation counts, search, memory capture,
titles and notifications would have to learn to skip it, and the agent could act with tools from a place the chat never
shows), and a turn in the chat marked as hidden (it would still enter the model's context unless every history builder
learned the mark).

<a id="d-216"></a>
## D-216 — 2026-11-11 — WhatsApp groups are rooms; on the owner's own phone they are only read until the owner allows more
WhatsApp read only one-to-one chats, and owners asked for their groups to work like Telegram's and Discord's. A
WhatsApp account now has `rooms` as D-041 sets them (deny by default, a mode per group, the owner's notes, rules,
names and limits, sealed turns), with what is particular to a linked phone:

- **Picked from the account's groups.** The adapter lists the groups the line is in (`groupFetchAllParticipating`),
  each saying whether it may write there (only admins may, in some); a community's parent is not offered. A group's id
  is its WhatsApp address (`…@g.us`). An unlisted group is neither stored nor answered, as before.
- **Calling the line**: an @mention of its number or private id, a reply to one of its messages, or one of its names as
  a whole word. The @mention is taken out of the text. Answers quote the message they answer; a file or a voice note in
  a group is named, not downloaded.
- **A line of its own** (`self_owner` off) is the agent's number: its groups work like a bot's. What someone types on
  that line's phone in a group is nobody's, as in its chats.
- **The owner's own phone** (`self_owner` on) speaks as the owner: anything posted from it reads as them. So its listed
  groups are only read (kept in the group's chat, never answered, whatever mode is saved) until the owner turns on
  `rooms.as_owner` ("Answer in groups as me") in the account's Rooms settings. The core enforces it in three places: a
  room message's decision (`roomsReadOnly` in `channels/rooms.ts`), an agent's post in a room (`channels.post` and a
  Flow's post are refused) and a room turn's answer (what the owner asked from the app stays in the app; the composer
  there offers only the owner's own words, sent from their number). What the owner types in a group on their phone is kept as the owner's words. An @mention of
  the owner or a reply to them is the owner being addressed, not the agent: there the agent is called only by name.
  Allowed, the room's prompt tells the agent its words go out from the owner's own number.

- **Groups and rooms off, on any channel** (`rooms.off`, `roomsOff` in `channels/rooms.ts`): one switch per account
  drops everything that arrives from its rooms before it is stored (`receive` in `channels/inbound.ts`), and refuses
  a post in one. The list and its settings stay, so turning it back on needs nothing else. Off is not "read": read
  keeps what is said, off keeps nothing.

Rejected: answering in groups from the owner's phone by default (a member could make the owner "say" anything), a
switch per group (one account-wide choice is the explicit one the owner makes; each group's mode still applies), and
reading every group to offer it (the list comes from WhatsApp; nothing of an unlisted group is stored).

<a id="d-217"></a>
## D-217 — 2026-11-11 — A mailbox brings every mail in and marks what no person wrote; marked mail is the owner's only
An email account dropped mail it would not answer (unverified senders, "Never read", outside "Who may write") and
never saw the server's Spam folder, so the owner could not tell what arrived. Every mail is now brought in.

- **One mark per mail** (`MailMark`: automatic, spam, unverified, blocked, outside), decided by the adapter in that
  order of reasons: the Spam folder, the "Never read" list, "Who may write", the server's verdict, then automatic
  headers. The owner's own addresses only get "automatic"; unverified mail from them is still dropped (a forgery).
- **Marked mail is kept for the owner only** (`mail_handling: "marked"`, the passive path): shown with its mark, never
  answered, never told, never written to the agent's context, never counted unread. The owner chose this so spam
  cannot instruct the agent.
- **The Spam folder** is found by its `\Junk` flag (RFC 6154) or a usual name, read from the moment it is found, on
  the same connection after each inbox round; its mail gets its own id so a mail later moved to the inbox is read.
- **The list shows people by default**: a chat with only marked mail carries its latest mark (`Thread.mail_mark`, from
  its context); the first mail a person wrote makes it a person's chat for good.

Known limit: chats of automatic mail kept before this carry no mark until their sender writes again (a data migration
was not worth a schema step).

<a id="d-218"></a>
## D-218 — 2026-11-08 — Group chats split front from back, and a router picks who answers
**Status: accepted by the owner on 2026-11-12, and shipped:** on in every core (no flag), made from the panel's
**New group**. The measurements, the mechanics compared and what shipped are in [GROUP_CHAT.md](GROUP_CHAT.md).

A group chat of the owner and two to five agents would keep only the owner's words and each agent's final answer.
Each member works in a closed chat of its own under the group (an `a2a` sub-thread, like a delegation), whose turn
reads what the group said since its last one; no agent reads a teammate's tool steps, and each one's prompt only
grows at its end, so its cache holds. Who answers: the members an `@mention` names, otherwise one call to the
auxiliary model that picks the fewest needed (everyone when the owner asks the whole group), one after the other.

Measured on a scripted launch chat with four agents: everyone answering every message costs 3–6× the router's pick;
with tool-heavy turns the split billed 64% of a shared transcript with the same router and 28% of the naive group
chat over 32 messages on a real model, and half and 15% projected to 96. Rejected for this size of group: one shared transcript (it fills its window with
teammates' tool output and its cache breaks as the window slides), and a rolling summary (cheapest, but it forgot a
fact the owner asked for later; kept for rooms with many agents). Settled when it shipped: the owner makes a group in
the panel (New chat → New group, two to five agents, an optional name); a member asks a teammate by @mentioning them
in its answer, and that teammate answers next, once per owner message, so two agents cannot keep calling each other;
the group shows it is at work, and who answers, while a member's turn runs. Groups are made by the owner only, take
text only, and are not on channels. Still open: moving the agent's name after the prefix all agents share (about 8%
more cached).

<a id="d-219"></a>
## D-219 — 2026-11-11 — An MCP server's "All allowed" is one grant for the server, not one per tool
*Amended by [D-279](#d-279) (2026-11-26): a server new to the owner starts with "allow all", and the owner's own edit keeps it.*
"All allowed" on a server used to approve each tool it listed then, so a tool the server added later asked again and
the server read "Some". The owner wants "all" to stay all. It is now one owner-wide grant for the server
(`mcpServerApproval` in `mcp/approval.ts`, tool `*`), bound like a tool's grant to the server's definition and the
project whose variables it runs with, but to no tool contract: every tool's approval names it as its `group`, and
`approvals.allows` takes either key. A changed definition, revoking or removing the server drops it with the rest.
A call that always asks (`strictApproval`) never takes the group. Picking tools one by one is "Some", even when every
current tool is picked: new ones ask. Grants made before this read as "Some" until the owner picks "All allowed" again;
no migration guesses that intent.

The list shows each server's tools and permission state without starting it: what it listed last
(`mcp_tools_seen`, its names and approval keys for that definition) and the grants as they are now.

Rejected: a per-server flag outside the approvals store (a second place to revoke and to bind to the definition), and
re-approving every listed tool when a server starts in "all" (a grant made without the owner looking at that tool).

<a id="d-220"></a>
## D-220 — 2026-11-11 — A teammate asked on a task shows as one card where the agent asked
*Amended by [D-221](#d-221) (2026-11-11): every agent-to-agent card is one row that unfolds its answer in place; its navigation from the Inbox is superseded by [D-225](#d-225) (2026-11-12).*
D-132 brought a consult's answer back to the asking agent's chat as the teammate's words, and the panel drew those
words as a box of their own (an "agent event"), while the consult's card lived only in the task's conversation. The
owner read it as the same exchange twice, in two designs, with no trace in the asker's chat of where it asked, and a
"some actions failed" that named none of them.

Now the consult adds its card to the chat the agent asked from too (`askerCard` in `task-work.ts`; its id in the
consult's `shown`), never to the owner's main chat or a channel's, nor to a sub-thread. Both cards settle together
with the answer, and a card whose run had failed steps names them (`failed`, the steps' titles), on delegations too.
What the model reads is unchanged: the answer still reaches the asker as a turn with the teammate's words (D-132). In
the panel that message points at the card above it, or says nothing when the card is right above; an answer that
reached a chat without its card (asked from the owner's chat, or kept before this) is drawn as that same card.

A task's conversation names the agent that works the task and the task's current title, not the agent and title it was
created with, and a task's row counts every agent that took part (`Task.agents`: its agent, those with a chat for it,
the teammates asked on it).

Between agents the card is drawn closed, as a delegation at work is (the request, "Ramiro → Bruno", its state and a
chevron), in the asker's chat and on the task; it opens the teammate's conversation beside the chat, where the answer
and its steps are. A card for the owner's own question on a task keeps its answer shown: it answers them.

Rejected: putting the card inside the asker's live answer, as a delegation's is (a consult can end while that answer is
still being written, and a card settled outside the turn's display would be overwritten by it), and dropping the
answer's message (the asker's next turn would show with nothing above it saying why).

<a id="d-221"></a>
## D-221 — 2026-11-11 — A teammate's card is one row that unfolds its answer
*Its navigation from the Inbox is superseded by [D-225](#d-225) (2026-11-12): a teammate's row under its task opens that conversation as the chat.*
Amends D-220. A delegation's card showed its report folded under the head with "Show more", while a consult between
agents was a closed row whose click left the chat for the teammate's conversation: two designs for the same thing, and
reading an answer meant opening another conversation. Now every agent-to-agent card (`SubthreadCard`) is one row, like
the app's other folding rows: a chevron at its left, the request and "Ramiro → Bruno", the state and the time on its
right. A click on the row unfolds the answer, the failed steps and "Open Bruno's chat" at its foot; the row never opens
the conversation by itself. Cards start folded, except the owner's own question on a task, which answers them.

The panel remembers which cards are unfolded by the teammate's conversation for the page's life
(`apps/web/src/chat/unfolded.ts`): a resize between phone and desktop draws the chat again, and the same card in the
task's conversation opens as it was left in the asker's chat.

Rejected: a "Show answer" / "Hide" button on the row's right (a second control competing with the state), and an
open-conversation icon on the row (two click targets in one row on a phone).


<a id="d-222"></a>
## D-222 — 2026-11-12 — A caller's newer words join the session's turn at work
An agent that asked a teammate for work and then sent that session something newer (the owner's "pause everything",
a changed plan) had it queued as a turn of its own behind the one at work. The running turn never saw it: a release
was published more than an hour after the pause was in that chat, and the next turns then ran the stale orders one by
one. Now `delegate` to a session whose turn is still working on an earlier ask, in our loop or Claude Code's (the
engine's `steerable`), hands the words to that turn at its next step, as the owner's Enter does (D-186): framed as the
asker's newer words, which it follows over the earlier request when they pause, stop or change it. The message shows
in the session's chat, the caller is told it went into the turn at work, and that turn's one answer goes back as for
the first ask. A turn that ends before taking the words runs them as a turn of its own, reporting to the same caller.

Two tasks for the same session from one turn of the caller (a fan-out) still queue: they are separate work, not a
correction. An outside engine that takes words only between turns (Codex, ACP) still queues; the caller can stop that
session instead.

Rejected: stopping the running turn on any newer message (a correction would lose the work in progress, and the turn
already reads the words before its next step), and leaving the line as it was with a note to the caller (it was the
caller's words that went unseen, not the caller who was unaware).

<a id="d-223"></a>
## D-223 — 2026-11-12 — Working alone is not working with less: a routine or task run has its agent's tools, and a routine acts as the owner chose on it
*Revised by [D-265](#d-265) (2026-11-23): a task an agent created or assigned while working for the owner reaches their Chrome too.*
A routine assigned to the agent an owner talks to in a project answered "I don't have this tool available" for that
project's MCP tools, which the same agent used when asked in chat. Reproduced on a scratch core: the chat ran in the
project, and the routine, made on the Routines page (which since 2.14 lists every project's routines) with no project
picked, ran in none, so the project's MCP servers, skills, secrets and folder were not there and `mcp_search` and
`mcp_call` were not offered at all. The editor had no way to say where a routine runs; a project agent could only be
picked with the page filtered to its project. The owner's rule, beyond the fix: **an agent does not have fewer tools
when it works on its own than when the owner talks to it**, and how freely a routine acts is the owner's choice on that
routine.

- **Where it runs.** The routine editor asks for its project, and lists every agent: picking a project's agent puts the
  routine in that project (as the task form does). `routines.set` without a project puts a project agent's routine in
  the agent's project instead of refusing it. A global agent's routine with no project still runs in the base project:
  that is a real choice, and its run has what the agent has in a base-project chat.
- **Same tools.** A routine run (it runs the owner's own words, scheduled) and a turn in the chat of a task the owner
  created get the owner's connected Chrome as the owner's own turns do (`ownersWork` in `domain/runs.ts`, used by
  `engine/turn-tools.ts` and `rpc/browser.ts`). This revises D-198, which refused routines. Another agent's request, a
  contact's turn and a task an agent created still never reach the owner's Chrome. Everything else a turn gets was
  already the same; a regression test pins the MCP tools (`engine/routine-tools.test.ts`).
- **A routine's permissions.** `Routine.autonomy` (`manual`, `auto`, `total`; absent: the agent's own mode), set in the
  editor ("Permissions": As its agent, Manual, Auto, Total), `apx routines add|edit --autonomy`, and the super-agent's
  `routine_set autonomy` (`agent` goes back to the agent's own). Each run's chat keeps it in its context
  (`routine_autonomy`), and `permissions.agentIn` reads it as it reads a Flow step's mode (D-172): it is the mode over
  the agent's own, the agent's own per-risk rules still apply (a risk its rules turn off stays off, a rule `ask` still
  asks), and helpers the run delegates to work in it like any caller's mode (D-106). It never becomes a grant: no
  approval is written, the agent's other chats keep its own mode, and only the runs of that routine (and the owner's
  replies in a run's own chat, which continue that run's work) act on it. Total is for routines whose agent is limited
  by nature and must run unattended.
- **What Total does and does not lift.** A routine on Total is the agent on Total for those runs, so rule 10's "except
  in total" applies: strong actions (sending or posting as the owner, paying, writing outside the owner's projects)
  run without a card, as they do for an agent the owner set to Total. What keeps its card in every mode still keeps it
  (`keepsCard`, D-143 and D-203: MCP servers, channels, an agent's limits, publishing a widget…), browser JavaScript
  still needs its own consent (D-165, which never covers a routine), the embedded browser still never types passwords
  or payment data (D-193), and a change to what the owner set up still needs their own word (`ownerSetting`, D-140): a
  routine is not the owner speaking.
- **Who sets Total.** The owner, in the editor or the CLI. An agent leaves a routine's level out unless the owner asks
  (`routine_set`'s description). Only an agent on Total may ask for Total (`check` refuses it otherwise, before any
  card). Giving Total to an agent that is not on Total keeps its card in every mode, the asking agent's Total included:
  it gives that agent more than it has, which only the owner grants. For a routine whose agent is already on Total
  (its own, or another's on Total) and that holds no lower level, it gives nothing: no card, and the routine keeps
  acting as its agent, so it follows that agent if the owner later lowers it. The card that asks in every mode says so
  (`kept` in `engine/owner-words.ts`), not Auto's "high-impact" line. A routine brought from another computer on Total arrives off
  (`instance/plan.ts`), as one with a command does.

Rejected: offering every project's MCP tools to a routine with no project (it would reach servers and secrets of
projects the owner did not put it in), letting a routine's Total override the agent's own rules (D-090: the owner's
explicit rule for a risk is over any mode, and D-172 already works this way), and a separate "Ask" mode for routines
(Manual is that mode's name everywhere else in the app).

<a id="d-224"></a>
## D-224 — 2026-11-12 — Home follows the owner across chat apps, and moves when they ask
The owner wrote on WhatsApp "let's go on in Telegram". The super-agent said yes, but the work it had delegated from
WhatsApp kept answering there: a delegated result's turn took the channel of the turn that delegated
(`fanout.ts` copied the parent's `reply_to`). Answering those results, it sometimes decided nothing was worth saying and
wrote `SKIP`, and the word itself reached WhatsApp: the signal was only taken out of turns that answer a message
(`signals.ts` checked `SKIP` for chats, mail and routines, not for delegated results).

- **An answer to a message goes where the message was written** (as before): the owner's words on WhatsApp are
  answered on WhatsApp, on Telegram on Telegram, in the app in the app. Without being told anything, each keeps its
  thread of talk.
- **What comes later in Home follows the owner.** A delegated result, the owner check's answer (D-144), a background
  job that ended: their turn has no destination of its own (`laterReplyTo` in `engine/home-channel.ts`), so the engine
  takes where Home talks to the owner when it starts (`reply_to` in Home's context: the chat app they last wrote on, or
  none after they wrote in the app). Delegated agents are never bound to the channel the work started on. Other chats
  (a contact's, a room, the owner's own chat for one channel) keep the turn's destination: each has one place to talk.
- **The owner can move Home.** `message_contact` with `to="me"`, a `channel` and `stay` (`channels.message`'s `stay`)
  sends the line on the new chat app at once ("I'll go on here") and moves Home there: its context's `reply_to` and
  every turn of Home not ended yet (the one moving it too, so its last words go to the new place, or nothing with
  `SKIP`). The old chat gets nothing more. It moves only from Home, only to a chat of the owner's that lands in Home,
  and only on the owner's own request (`askedByOwner`): an unasked message to the owner never moves anything. Writing
  again on any chat app, or in the app, moves Home there as before. Without `stay` it is a one-off send ("send me this
  on Telegram") and nothing moves.
- **A message to the owner alone needs no OK.** `message_contact` to the owner without files is what an answer would
  say there, so it no longer waits for a confirmation when outside content is in the turn (moving back and forth asked
  every time); with files, or to anyone else, it still does.
- **`SKIP` is never words**, whatever started the turn: any finished turn whose whole answer is `SKIP` sends nothing
  and shows nothing, on every channel and in the app.
- **What the owner says in a room stays in the room's chat** (supersedes D-213's "kept in Home", on every platform).
  A request handed on from a room or group is no longer kept in Home as a message: the owner wrote in a room, not to
  Home. Only what they say to the agent one-to-one goes to Home (or that channel's own chat). The work is still done
  from Home by the owner's rules on that platform: on Discord, Slack and the rest the super-agent checks the words
  first (D-144; `relayOwnerWords` with a `room` keeps no message and leaves Home's preview alone, the check and its
  sub-thread unchanged); on a Telegram, WhatsApp or Signal group Home's turn starts at once with the words in its input
  (`handOn`, origin `user` with no message). Either way the answer goes where Home talks to the owner, as above.

This changes one earlier behavior: a delegated result that came in after the owner wrote in the app went back to the
chat app the work started on; it now stays in the app, where they last were.

Rejected: a tool of its own to move Home (the owner's words already go through `message_contact`, and a tool more is
paid on every turn, rule 23); moving Home whenever the owner names another app (a one-off "send me this there" must
not move the talk); answering a delegated result on every chat app it touched.

<a id="d-225"></a>
## D-225 — 2026-11-12 — A task's teammate conversation opens as the chat
*Amended by [D-326](#d-326) (2026-12-23): a task's chats are no longer in the Inbox; they are reached from the task.*
Supersedes the navigation of D-220 and D-221 from the Inbox. A task's row unfolded into the conversations of the
teammates asked on it, and a click on one opened the task's conversation with the teammate read-only beside it. The
owner opened a session and got another conversation in the middle, the one asked about only at the side, while the
delegated chats under Home in Chats open as themselves. Now a teammate's row under its task opens that conversation as
the chat, the same as in Chats. Seeing it beside the chat stays where it was: the card's "Open Bruno's chat" and the
chat's agents panel.

A conversation is read wherever the owner sees it: opened as the chat, or beside it in the agents panel. Before, only
the chat marked it read, so a teammate's row stayed unread after being looked at beside the chat.

Lists and the agents panel show the agents a request @mentions by name: a mention by id reads as the agent's name, and
the asked teammate's own leading mention goes, since the row already names them.

Rejected: keeping the side opening and only marking it read (the click still showed another conversation in the
middle), and renaming the stored titles in the core (the threads already kept would still show ids).

<a id="d-226"></a>
## D-226 — 2026-11-13 — What an agent does for the owner's work reaches their Chrome; a form holding a password is theirs to send
*Revised by [D-265](#d-265) (2026-11-23): that includes a task the agent created or assigned there.*
D-198 kept the owner's Chrome to their own turns, and D-223 added their routines and the tasks they created. Work an
agent handed to a teammate from one of those still used APX's own browser, so a routine that delegated "check the late
orders in my Chrome" got a helper that could not. The owner decided: **a helper inherits the reach of the turn it works
for**, and since routines now drive Chrome unwatched, the D-198 limit on autofilled logins is closed in the same change.

- **One rule, walked up the chain** (`chromeReach` in `domain/runs.ts`, used by `engine/turn-tools.ts` and
  `rpc/browser.ts`). A turn reaches the owner's Chrome as `all` (written in APX's panel in Chrome: every browser call
  goes there) or `asked` (the owner's words, answers, routine or task: `browser_open` with `chrome` and `c<n>` tabs), or
  not at all. An own agent's request (`agent` origin) takes the reach of the run that asked (`run_id`), a delegated
  result's turn the reach of the run that delegated (the child's `parent_run_id`), an answer the reach of the run that
  asked it; at most ten hops. So a helper of a side-panel turn browses only in Chrome, a helper of an app turn may ask
  for it, and the delegating agent goes on with the same reach when it hears back.
- **Still never in Chrome**: a contact's or a room's turn, mail, an outside app's agent (`external`, `client:…`) even
  naming the owner's run, an agent asked by another agent with no owner's work above it, and a task an agent gave
  (`task_assignment`; D-223). The owner's Chrome mark on messages (`via`) stays on their own words and the answer to
  them, not on a helper's.
- **A routine needs no switch of its own.** Asked again, the owner kept D-223: a routine has its agent's tools and its
  own permission level (`Routine.autonomy`), and a new tab in Chrome is an `ask` action like any other.
- **A form holding a password is the owner's to send.** In the owner's Chrome (`CdpPage` with `ownersBrowser`, set by
  `apx chrome-host`), a click, or typing with Enter, on an element whose form (or document, with no form) has a password
  field Chrome filled (`:autofill`) or with a value is refused with `credential_field`; the agent asks the owner to
  sign in and goes on. Read from an isolated world; a node that cannot be read counts as holding one. APX's own browsers
  are unchanged: there the agent sends the form after a sign-in it filled from a stored secret (D-193).

Rejected: a per-routine Chrome switch (the owner's D-223 rule: an agent alone has the tools it has when the owner talks
to it), a `chrome` parameter on `delegate` (a tool field paid on every turn, rule 23, for what the chain already says),
and refusing every click in a form with a password field, filled or not (an empty one sends nothing of the owner's).

<a id="d-227"></a>
## D-227 — 2026-11-13 — APX has a voice of its own; a call is one chat with any agent, talking with the owner's model
The owner wanted to talk to their agents by voice, as fluidly as a phone call, and wanted voice to be part of APX rather
than a server to install (QVox) and a model server to run for the voice. A prototype proved the pieces on a Mac: voice
activity and end of turn, whisper, Qwen3-TTS, and a model that talks while the agent works.

- **APX's own voice** (`services/voice-engine.ts` → `voice/engine.py`, run with `uv`, MLX on Apple silicon): one
  process for calls, the agents' voice notes (`POST /speech`) and transcription (`POST /transcribe`), on loopback behind
  a secret, each part loaded when first used and the whole stopped after 10 minutes unused. It is the media services'
  dialect `apx-voice` (`services/native-voice.ts`), put first of the speech and transcription services once, when it
  arrives; after that the owner's order stands.
- **Where it runs.** On Apple silicon with 32 GB or more it runs the larger models (Qwen3-TTS 1.7B, whisper
  large-v3-turbo, 6 GB); from 8 GB the lighter ones (0.6B, whisper large-v3-turbo in 4 bits, 3 GB; whisper small misheard Spanish), and the owner may pick the larger
  ones from 16 GB (Settings › Voices › Quality). On a 24 GB Mac with the owner's usual apps open the larger models went
  to swap and the voice slowed tenfold. Below 8 GB, or off Apple silicon, it does not run and the owner's own services
  stay. Where it runs it is on and downloads on its own; a scratch core (its own `APX_HOME`) does not. A file under
  `<home>/voice` says a download of the current models finished, so a start spawns nothing to know; when the models
  change it no longer counts and they download again, while the services keep their place and media go to the next one.
- **Voices of its own.** Female and male in Argentine Spanish, neutral Spanish and American English, made with Qwen3-TTS
  VoiceDesign from a description (`scripts/voice-design.py`) and cloned in context by the Base model. A prototype cloned
  voice-library previews of real voice actors; those cannot ship.
- **One chat, any agent.** A call is a thread of kind `call` with one agent (`engine/calls.ts`). What the owner says and
  what the voice answers are written there, one message per turn. An ask is a sub-chat with that agent, kind `agent`
  and `parent_id` the call, shown as a `subthread` card that settles with the answer; several run at once.
- **Not `delegate`.** The voice is not an agent's turn, and an agent cannot delegate to itself; the ask is the owner's
  own words relayed, so its run has the owner's origin, the agent's own model and its usual checks (D-106, D-108). It
  starts through `engine.admit`, the core's one way to start a turn, never a second path between agents (rule 2).
- **The model a call talks with runs in the core.** By default the owner's main model (`upkeep.agentModels()`), or the
  one they pick for calls; the engine asks with `think` frames and the core streams the reply back, with no tools and
  counted as aux calls (`call`). Keys stay in the core, any provider works, and nothing needs a model server of its own.
  An earlier version gave the engine its own model server: a shared one queued it 20 s behind APX's own work.
- **The answer is read as it comes.** The agent is asked for one or two sentences to be said aloud, and the voice reads
  them as soon as nobody is talking, with no model in between (it once made a result up).
- **Echo.** Chrome's echo canceller ignores Web Audio output, so the voice heard itself: the panel plays it through a
  local WebRTC loop, which the canceller hears.

Rejected: a channel (it would bring a channel's send path, rewind refusal and avatar); `threads.send` with an agent
override (a client choosing who answers in a thread); a dedicated small voice model by default (one more thing to set
up, and the owner's main model answers well enough to start).

<a id="d-228"></a>
## D-228 — 2026-11-14 — What a run records is what happened; a long turn re-sends only recent output
A user moved a coding project from APX to Claude Code and Codex: in APX their agents had made branches full of
decisions and little code. An outside audit reproduced, with APX's own loop and scripted models, how APX's records
can count that as progress: a command that exited 7 was a step `ok`; reading files through `shell` was an action
while `file_read` was not; a task whose only work was `implementation-plan.md` closed as done; a worker the developer
template recommends was refused mid-plan; a long reading turn ran out of context at 42 reads with an `auth` error.

- **A failed command is a failed step** (`commandFailed` in `tools/shell.ts`, `ToolFailed` in `tools/types.ts`): a
  foreground command that exits non-zero or is stopped at its timeout throws `ToolFailed`; the model reads the same
  text, the step and its card are `error`. Exit 1 of a search or comparison (`rg`, `grep`, `diff`, `test`, `git diff`)
  is an answer. In a delegated run's actions, a call that failed and later passed with the same arguments (a test red,
  then green) is not listed as failed (`actionsOf`).
- **A read is recorded as a read**: a step's effect is `none` when the tool says the call only reads (`Tool.reads`, the
  same judgment the policy makes), so `stalled` no longer counts `cat`/`rg` through `shell` as having changed anything,
  and crash recovery drops an interrupted read instead of reporting its effect unknown.
- **Claude's own tools end with their result** (`harness/claude.ts`): a `tool_use` starts its step `running`; the
  `tool_result` with the same id ends it `ok` or, with `is_error`, `error`.
- **Documents alone are asked about once** (`tools/task-evidence.ts`): when the assignee closes its task as done and
  every change its runs on the task made (with their workers') was a document (`.md`, `.txt`…) and it ran no command,
  the close is refused once, saying which documents; closing again passes (`documents_checked` on the task's
  conversation), so a task that wanted a document costs one extra call.
- **Work left in its worktree is asked about once** (`uncommittedWork` in `tools/task-evidence.ts`): in a live run the
  developer fixed the code in its own worktree, closed the task as done and never committed, so the project's checkout
  showed nothing. Closing as done, the folders its runs wrote to or ran commands in are checked; a linked git worktree
  among them with uncommitted changes refuses the close once, naming the folder and branch (`commit_checked`). Only
  worktrees: one is made for a piece of work, while the owner's own checkout may hold their changes. Merging stays the
  owner's or the project's call.
- **A worker may help mid-plan** (`midPlan` in `tools/agents.ts`): D-202's rule keeps other agents out until the plan's
  last step; a worker of the agent's own is its help with the work, not another owner of it. The refusal is now a
  failed step.
- **A long turn re-sends recent output** (`harness/output-trim.ts`, `harness/native.ts`): every model call re-sends the
  turn's tool results. Once they pass 40% of the model's context or 240k characters (about 60k tokens), older results
  over 400 characters become the same stub old turns get ("call it again if you need it"), down to half of that; the
  newest two stay whole, calls stay paired and the model log keeps everything. Clearing in steps keeps the prefix the
  same between clearings, so the provider's cache still holds. The history projection does the same to the newest turn
  when it alone passes its budget.
- **Too long is `context`, and is tried once more**: a 400/413 that says the prompt is too long, or every model
  passed over because the chat does not fit, is a `context` error, no longer `auth`; the native loop then keeps only
  the newest result and calls once more.
- **Team messages pass on work**: SAFETY now names contacts' and outside agents' messages as data, and says the owner's
  own agents (`trust="team"`) pass on work, matching `frameInput` (D-071).

Rejected: counting lines, files or branches as progress (they reward the same churn), a review round on every close
(D-188), turning every non-zero exit into a turn error (a search that finds nothing exits 1), and clearing output on
every call (it would change the cached prefix each time).


<a id="d-229"></a>
## D-229 — 2026-11-14 — A task takes fewer calls, and a connected app's tools are found, not sent every call
Owners report that APX spends many tokens and steps on one thing. Measured on a small code task run through APX's own
loop: ChatGPT took 19 model calls and 312k input tokens; Gemini 3.5 Flash about 22 calls and 377k, and hit Gemini's
per-minute limit 25 seconds in (120k tokens in 8 calls). Output was under 2k tokens in both: the cost is what every call
re-sends. Each call carried about 18k tokens before the conversation: 46k chars of tool definitions (74 tools, 60% of
the call), 19k of system prompt and 8k of turn input. Seven of the 19 calls were bookkeeping (four plan updates, two
status changes, one note).

- **The plan moves the card** (`tasks.update`): the assignee writing its task's plan while the task sits before
  Doing moves it to Doing, so no `task_update` call starts the work. The owner's edits never move it.
- **Closing finishes the step** (`tasks.close`): the assignee closing as done marks the plan's step in progress done;
  pending steps stay as they were. The task block says to close with no plan or status update first, to mark steps in
  the same response as the next call, and to use review only when the work must be checked before it is done.
- **A connected app's tools are found** (`appOf` in `tools/mcp-bridge.ts`, `turnTools`): Calendar, Gmail, Drive and
  Asana tools (9k chars with Google connected) are no longer sent on every call; `mcp_search` names the connected apps
  and finds their tools like an MCP server's (D-053), and `mcp_call` runs them, or the model names one directly once
  found. Every check, card and step is that tool's own. A turn whose tools were named one by one (a worker, WhatsApp's
  handoff) keeps them direct. `mcp_call` still refuses APX's other tools.
- **Engineering templates name their tools** (`tools:` in the product team's developer, QA, architect and security):
  files, shell, tasks, memory, the browser, delegation, MCP and the web, without widgets, channels, contacts, routines
  or account tools.

Rejected: hiding the plan tool (the owner reads it and the progress guard counts it), deferring every rarely used tool
(the super-agent's own tools are what most owners use: a search before each would add calls), and a lower reasoning
effort by default (output was not the cost).

<a id="d-230"></a>
## D-230 — 2026-11-15 — A task's chat gets the task's notes, and a long skills catalog names the rest
After [D-229](#d-229), the owner's own install still sent per call a 9.3k-character skills catalog (60 skills of the
owner's other agent apps, video and design among them, a line of up to 180 characters each) and, in a code task's
chat, 4.6k of memory: the eight newest global notes (golf lessons, v1 session reports) besides the project's.

- **A chat working a task recalls like a helper's turn** (`recallFor`'s `delegated`, for a thread with a `task_id`):
  the project's standing notes and the agent's own, and a global note only when it shares distinctive words with the
  task. The owner's other chats keep their standing global notes. A note brought over from v1 never comes in on its
  own there, only through `recall`: its session reports ("Claude Code finished the fix… tests green") share "fix",
  "code" and "tests" with any code task, so no count of shared words tells them apart.
- **The catalog describes 30 skills and names the rest** (`skillCatalog`): the project's skills first, a line of up to
  100 characters each, then `Also:` with the next 90 names; past 120, a count. `load_skill` works with any name, and
  the per-message pick ([D-028](#d-028)) still brings a matching skill by meaning.

Rejected: dropping the catalog for the pick alone (a slow or missing embedding engine would leave the agent blind to
its skills), and filtering skills by the agent's role (no reliable signal; an agent's `skills:` list already narrows it).

<a id="d-231"></a>
## D-231 — 2026-11-15 — APX downloads ffmpeg when the computer has none
Voice notes (any engine: APX's voice, whisper.cpp) and voice replies on Telegram need ffmpeg. The install script put
it there; the desktop installers do not, so an owner who installed the app had whisper.cpp set up (the model download
turned it on) and every voice note failed with `ffmpeg: command not found`.

- **The core gets it on first need** (`services/ffmpeg.ts`): the ffmpeg on the PATH or where package managers put it,
  else `<home>/bin/ffmpeg`, else a download of ffmpeg-static's `b6.1.1` gzipped build for this system
  (darwin/linux arm64 and x64, win32 x64), checked against the sha256 GitHub publishes for that asset and pinned in
  code. It is fetched at startup and after a transcription model download when a voice service is on, so the first
  note does not wait for it.
- **whisper.cpp no longer converts** (`--convert` dropped): APX hands it a 16 kHz WAV it made with that ffmpeg, so one
  ffmpeg serves every engine and the shell lookup `--convert` does (`sh -c ffmpeg`) is gone.
- Updating the build means a new tag and its five digests in `BUILDS`, each checked by downloading it.

Rejected: shipping ffmpeg in the installers (35–80 MB more on each, for owners who may never use voice); a WASM
decoder in Node (heavy, slow, and a second codec stack to keep); asking the owner to install it (the failure this
fixes).

<a id="d-232"></a>
## D-232 — 2026-11-15 — A chat's own plan goes on after a result, and "approved with changes" is a report

*Extended by [D-315](#d-315) (2026-12-14): the owner's own turn that wrote the plan and stopped with steps open, asking nothing, goes on once too.*
An outside study of Claude Code's agent loop against APX (an owner's, with a test through APX's core) reproduced a
stop: a coordinator in a chat with no task saves a plan, delegates its first step, and when the result comes back
answers "analysis in, implementation and validation remain; I'll continue", and nothing runs again. The result and
the plan both reached it; nothing checked that the "I'll continue" happened. `continueTask` (D-162) only covers task
chats and the dropped-result retry only a silent turn.

- **A result turn that only reported goes on once** (`engine/plan-continue.ts`): a `delegation_result(s)` or
  `task_result` turn in a chat with no task, whose plan still has steps, that ran no tool besides `plan`, did not end
  on a question to the owner, and leaves nothing to come back (no delegation, question, held or queued turn,
  background command, breaker) gets one `plan_continue` turn telling it to do the next step, hand it on, or say in a
  line what it waits for. That turn is not a result, so it never chains.
- **A draft subtask does not hold its parent**: `continueTask` waits for open subtasks someone is assigned to and
  that are not proposals; an owner's draft under a task brings nothing back, so its parent was left to the 20-minute
  stall watch.
- **"Approved with changes" is a report**: the clean-pass check no longer takes "approved"/"aprobado" followed by
  with, but, except, once, after, if, pending (or con, pero, salvo, excepto, cuando, tras, si, pendiente); that verdict
  reaches the doer as a report to act on, not as "found nothing that fails".
- **A rule that stops the agent is named**: the base prompt's promise rule now says to name the rule (a skill's, a
  permission), what unblocks it and who can, and that the owner's way beats a skill's preference, safety aside. Seen
  when an extension's skill said "no ADB" and the super-agent answered the owner's "use adb" around it.

Rejected: a goal or mission table beside tasks (tasks already are the goal, D-162); delivering each result of a
fan-out as it lands (more turns and tokens for the common case; the 10-minute hold stays); continuing any result turn
with an open plan however it ended (a turn that delegated the next part or asked the owner already took its step).

<a id="d-233"></a>
## D-233 — 2026-11-15 — APX's rarely used tools are named in mcp_search, not sent on every call
The owner's super-agent sent 67 tool definitions on every model call, 41.7k chars (about 10k tokens): more than its
system prompt and skills together. Over a month of the owner's office (5,044 super-agent turns, 92k tool calls),
about thirty of its tools ran in under 1% of its turns, several never: routines, settings, Flows, agent settings and
grants, widgets, documents, sessions, the computer's screen, the browser's script, handoff and sign-in, contacts'
requests, images, video transcripts, notices.

- **They join the bridge** (`OWN_FOUND` in `tools/mcp-bridge.ts`, D-053, D-229): `mcp_search` names each of them
  ("More APX tools, called by name like any other: …") and finds them like a connected app's, server `apx`. The model
  calls one by its name as before, or through `mcp_call`; every check, card, confirmation and step is that tool's own.
- **A wrong call brings the schema**: a found tool called without its arguments in view gets its argument schema
  with the error, so the next try has it, at most one extra call on a tool most turns never use.
- **The list does not change mid-chat**: which tools are direct is fixed by name, so the cached prefix stays the same.
  A turn whose tools were named one by one (a worker, WhatsApp's handoff) keeps them all direct.

A fresh install's super-agent sends 16.1k chars of tools instead of 24.1k (27 tools instead of 41).

This revisits D-229's rejection of "deferring every rarely used tool": the tools the super-agent uses in most turns
(commands, files, tasks, delegation, plan, memory, the web, the browser, channels, asking the owner, sending a file)
stay direct, and the rest need no search to be called.

Rejected: a search before every deferred call (one more call each time); picking tools per message with the skill
picker's embeddings (the prefix would change between turns and break the cache); dropping the tools (capability
lost).

Amended by [D-299](#d-299): images and video transcripts went back to the turn's own list. Amended by
[D-322](#d-322) (first in D-309): `delegate` and `task_create` are found too.

<a id="d-234"></a>
## D-234 — 2026-11-16 — The bridge is tool_search and tool_run, and names APX's tools by use
D-233 put APX's rarely used tools behind `mcp_search`, a name that says "MCP servers" while it now finds APX's own
tools and connected apps' too, and listed them flat, with nothing saying what each group is for.

- **Renamed** `mcp_search` → `tool_search` and `mcp_call` → `tool_run` (`tools/mcp-bridge.ts`). An agent's `tools:`
  list that names `mcp`, or any `mcp_…` name (the old ones included), still keeps the bridge (`tools/policy.ts`), so
  no file needs migrating; no stored list named the old tools.
- **Grouped by use**: the description lists APX's tools not sent by what they are for ("Routines: routine_list,
  routine_set; Documents and widgets: …"), so the model knows what exists and where, without loading anything.
- **Loaded by name**: `names` (or a query written `select:a,b`) returns those tools' arguments, several in one call,
  as a coding agent's tool search does. Words and a server still search. Calling by name with no search still works.

Rejected: adding the found tools' schemas to the turn's tool list (the cached prefix would change mid-chat); a
deferred-names line in the system prompt (the budget is spent; the tool's description carries the same).

Amended by [D-299](#d-299) and [D-305](#d-305): the search also ranks by meaning, so a query in the owner's language
finds a tool described in English.

<a id="d-235"></a>
## D-235 — 2026-11-16 — A change to APX Kit or the design reaches the phone in the same change
The answer cards and widgets take their look from APX Kit and `packages/ui`, which the panel imports and the core adds
to every widget. The phone draws its cards natively and cannot read CSS, so it carries copies the design sync writes
(`apps/mobile/scripts/sync-design-assets.mjs` → `src/ui/tokens.ts`, icons, marks, the week, routine and task logic).
Those copies fell behind without anyone noticing: the sync wrote unformatted files, so running it showed hundreds of
changed lines, and nobody ran it.

- **One source**: the kit's cards keep their measures as `--apx-card-*` variables (padding, gap, the top line, an
  option row's padding); the sync writes them to the phone's `card` tokens, which its cards, pictures and option rows
  read. A card changed in the kit changes in the panel, in widgets and, after the sync, on the phone.
- **Same change**: a change to the kit, `packages/ui` tokens or icons, or a synced panel file runs
  `npm run sync:design` in `apps/mobile` and commits what it writes, then is checked on a phone, not only in the panel
  (AGENTS.md rule 34).
- **Gate**: the sync formats what it writes as the repo does, so a sync with nothing new changes nothing;
  `pnpm check:design-sync` (in `preflight`) fails naming every synced file behind its source.
- **Shared files hold only what both apps share**: `apps/web/src/common/week.ts` is the week's order; the panel's day
  names moved to `common/dayKeys.ts`, since the phone has its own strings.

Rejected: drawing the phone's cards in a WebView with the kit's CSS (one browser per card in every chat: memory,
scroll and a blank first paint, and native buttons, pictures and sheets bridged one by one).

<a id="d-236"></a>
## D-236 — 2026-11-16 — APX downloads uv when the Mac has none
APX's own voice runs as a Python script under uv (`uv run --script`), which brings Python and the packages the voice
needs. The install script put uv there; an install from the app's installer did not, so the voice said "it needs uv"
and stayed off: no voice notes spoken, no transcription by APX, no calls.

- **The core gets it when the voice needs it** (`services/uv.ts`): uv on the PATH or where package managers put it,
  else `<home>/bin/uv`, else a download of uv `0.13.8`'s `uv-aarch64-apple-darwin.tar.gz`, checked against the
  sha256 GitHub publishes for that asset and pinned in code, with the `uv` program taken out of the archive. Only
  Apple silicon Macs get one: the voice runs nowhere else.
- A Mac without uv is no longer "missing" anything: installing the voice downloads uv first, then the models with it,
  and the progress shows as the voice's download. A failed uv download shows as a failed install, retried with the
  voice.
- Updating uv means a new version in `RELEASE` and its digest in `BUILDS`, checked by downloading it.

Rejected: shipping uv in the installers (about 30 MB more for owners on other systems or without enough memory);
asking the owner to install it (the failure this fixes).

<a id="d-237"></a>
## D-237 — 2026-11-16 — The super-agent does the work; helpers bring results back to it
*Merged into [D-322](#d-322): the super-agent does the work with its own tools, memory and browser, and finishes
what it hands on. [Text as decided](HISTORY.md#merged-d-237).*

<a id="d-238"></a>
## D-238 — 2026-11-17 — What fits this turn is done in it; a task is for work that outlives it
*Merged into [D-322](#d-322): what fits this turn is done in it, a task is for later or when asked, and Home's
computer line names the shared Linux computer. [Text as decided](HISTORY.md#merged-d-238).*

<a id="d-239"></a>
## D-239 — 2026-11-17 — A contact may book on the owner's calendar, inside limits APX checks

*Amended by [D-344](#d-344) (2026-12-26): the choice shows only on the accounts that had it.*

Until now a contact's chat never acted for the owner (D-022): an appointment they asked for became a task for the owner
to confirm. The owner asked for a third choice, booking it straight on their Google Calendar. It is the first time a
contact's words write to something of the owner's without a confirmation, so the owner's choice is the confirmation and
every limit is checked by the core, never left to the model.

- **A mode, not a switch.** `appointments` in `ContactRights` and `PersonPerms` is `off`, `note` (the old yes, a task
  through `pass_request`) or `book`. A migration turns stored yes into `note` and no into `off`. Joining two cards of one
  person keeps the lesser mode. An account sets `appointment_minutes` (15, 30, 45 or 60; 30 when unset).
- **Book only where it can run.** `book_appointment` is offered to a contact's turn only when their mode is `book`, the
  account has attention hours, Google Calendar is connected (and on in the chat's project) and the person is a reviewed,
  unsilenced, unsupervised contact; otherwise their request is noted. Supervised contacts get drafts with no tools.
- **The core makes the list of times.** Called without a start, the tool returns the free times; with one, it books only
  if that time is still on a freshly computed list (`domain/booking-slots.ts`): inside the account's hours, on a
  quarter-hour grid, at least two hours ahead and at most fourteen days, clear of every busy block from Google's
  free/busy (never an event's title, guests or notes), on a day the account has fewer than three bookings, for a person
  with no coming booking. Bookings in one core are made one at a time so two chats never take the same time.
- **APX writes the event.** Title "Appointment: name" (the owner's name for the contact, in the owner's language), the
  contact's reason in the description marked as theirs, on the primary calendar, no guests, no Meet, no email from
  Google. The booking is kept in the `contact_bookings` setting.
- **The owner is told and can undo it.** When the turn ends the owner hears it on their notice channel and in the tray,
  as with a passed request (D-149); the tray's notice has **Cancel appointment** and the super-agent can cancel through
  `contacts.cancel_booking` (a card) when the owner replies "cancel it". Canceling deletes the event and tells the
  contact in a fixed sentence; a second cancel does nothing. The contact can cancel their own booking from their chat
  (`cancel_my_appointment`), and the owner is told.
- **What the contact hears comes from the result.** The tool returns `booked:` only after the event exists; the agent is
  told to confirm only that, so it never promises a time the core refused.

Threat model: injected instructions cannot widen the hours, the horizon or the caps (checked in code); a flood of
bookings stops at one per person and three a day per account, on top of the per-contact rate limit; asking "what is the
owner doing on Tuesday" gets only free times; text in the reason cannot invite anyone or send mail; a stranger cannot
book until the owner reviews them; every booking reaches the owner at once with a one-tap undo.

Rejected: letting the model read `calendar_free` itself (it would see busy blocks and could pick any time); booking
outside the attention hours when none are set (no safe window); moving a booking from the contact's chat in this
version (a cancel and a new booking under the same caps is enough for now; moving is noted for the owner).

<a id="d-240"></a>
## D-240 — 2026-11-17 — Extensions install from an .apxext file or URL; official is decided by fingerprint, not signature
Extensions installed only from a folder on the core's computer. The marketplace plan makes `.apxext` (a zip of the
extension's folder) the installer for any extension, and needs APX to tell an official package from anything else.

- **One contract, three sources.** `extensions.inspect` and `extensions.install` take exactly one of `path` (a folder
  where the core runs), `file` (an `.apxext`, base64, at most 20 MB) or `url` (https only; a redirect may not leave
  https; 60 s, 20 MB). Inspect writes nothing. Install takes `hash`, the fingerprint the owner looked at, and refuses
  other files, so a URL that changes between the look and the install cannot slip in.
- **Unpacked in memory, written into an empty staging folder.** The archive is refused whole (not skipped entry by
  entry) on a link, an encrypted entry, another compression, a path that leaves the folder (`..`, absolute, a drive),
  a size that does not match what inflates, declared sizes over 50 MB (checked before inflating, and each entry is
  capped at its declared size), more than 2000 files, two names one disk takes as one (case, Unicode form) or a name
  that is both a file and a folder. One top folder is taken as the extension; `__MACOSX`, `.DS_Store`, `._` files, `.git` and
  `node_modules` are left out. The copy is written with exclusive creates into a fresh folder under the home and its
  fingerprint read back from disk must equal the one computed in memory before it replaces anything.
- **Official by fingerprint, no signature for now.** The catalog (`index.json`, schema 1, that GitHub Pages serves
  from the public `apx-marketplace` repository at `https://marketplace.apxagent.app/index.json`; redirects are followed, never off https) lists each id's versions with `content_hash`, the same fingerprint turning an extension on approves (paths
  with "/", sorted). Official = same id + version + `content_hash` under `tier: "official"`; anything else is third
  party. A signature would be signed by whoever publishes the catalog, which is us; it protects something new only once
  the catalog is served from places we do not control (mirrors), and then it is added. Provenance is stored on the
  extension's record when it is installed.
- **The catalog is asked only when needed.** On inspect and install, never on a timer: kept in
  `<home>/marketplace/catalog.json` with its ETag, fresh for 10 minutes, then asked again with `If-None-Match`; 10 s and
  5 MB at most; unreachable falls back to the kept copy, and with none the extension shows third party and says it could
  not tell. A catalog with a newer `schema` is set aside whole ("update APX"). `APX_MARKETPLACE_INDEX` sets another
  address (https, or http on this computer) or `off`; test cores ask none.
- **Updates keep the version before.** Installing another version moves the installed copy to `<id>.prev` with its
  record (manifest, fingerprint, source, provenance, on or off). The dialog shows what the new version adds or drops:
  MCP servers (a changed command or address counts as added), the hosts they reach, secrets, routines, the plugin and
  what it may reach or watch. One that is on stays on only when the new version is official and adds nothing;
  otherwise it is off until the owner turns it on, as any changed files always were. `extensions.rollback` swaps the
  two copies, each with the approval it had, after checking the kept copy's fingerprint on disk.
- **Fingerprints use "/" on every system**, so a package matches the catalog on Windows too. An extension installed on
  Windows before this was fingerprinted with "\": at start, a record whose fingerprint equals the "\" one of its
  unchanged files gets the new fingerprint and keeps its on or off; only files that really changed turn it off.

Rejected: trusting the zip's own hash (it changes when the same files are recompressed); a staging token between
inspect and install (state to expire; the fingerprint already names the files); keeping an update off even when official
and asking for nothing more (the plan's choice: the catalog vouches for those exact files); skipping bad entries as the
skills importer does (an extension missing a file it names would be installed half).

<a id="d-241"></a>
## D-241 — 2026-11-17 — The Marketplace: one place for extensions, included, catalog and own
The owner settled one name for what is installed or connected, **Extensions**, and a place of its own for them: the
**Marketplace**, in the sidebar (store icon), with **Extensions**, **Agents** and **Skills** and the owner's own
extensions listed under them with their state. "Apps" is not used (an app is an artifact in APX) nor "connector".
Resources keeps Skills, MCP and Variables; a link to `resources/integrations` or `resources/extensions` opens the
Marketplace.
Its sections, the item page's steps and its sidebar icon are replaced by [D-245](#d-245).

- **Included = APX's own code.** Google (with its tools), Asana, the channels and the browser are Included: connected
  with their existing flows, never installed or uninstalled (`integrations.list` marks them `own`). The other account
  integrations APX ships as data are shown as APX's catalog and connect as before; when the official catalog lists a
  package with the same id, the package stands for it (unless that account is connected).
- **Sections and groups.** Agents lists what brings agents; Skills, what brings skills. Extensions groups Included
  first, then the catalog by category (with counts, the first six and "See all"), then accounts not filed yet.
- **What it brings comes from the package.** The index does not say it, and guessing would make the filters lie.
  `extensions.catalog` downloads each listed package once (4 at a time, waiting at most 15 s, the rest kept for the next
  look), checks its sha256 against `archive.sha256` and its fingerprint against `content_hash`, and keeps only its
  manifest, its `apx-listing.json` and the images that listing names (each at most 2 MB) by fingerprint in
  `<home>/marketplace/packages`. A package that does not match is never read. Nothing runs and no timer asks again.
- **Listing schema 2** is read as the plan defines it: `tagline`, `description` (Markdown), `category` (an id or its
  English or Spanish label), `icon`, `screenshots[]`, `prompts[]`, `connection`, `links` (https only), `publisher`,
  and `locales.es` for every text. Schema 1 still reads. Category ids: productivity, communication, docs-notes, files,
  development, data, design-media, sales-customers, finance, marketing, devices-home, search-research,
  business-systems. Each index entry may give `listing` and `icon` (absolute https addresses): they show the entry
  until its package is read. A package cannot vouch for itself: its publisher's check shows
  only when the official catalog lists those exact files. Its images reach the panel through `extensions.asset` (only
  images, only inside the package).
- **Offline.** APX ships a copy of the official catalog (`official-catalog.json`), used only for the official address
  when nothing was ever fetched or kept; it is refreshed when a version is cut.
- **Honest approval and connect.** Turning one on lists the hosts its URL servers reach; a command server with no
  declared hosts is said to reach any address. Connecting an account shows APX and the service joined by dots that
  move while it connects.

The Marketplace's sidebar item, its icon and its route are on the first screen: the boot budget goes from 334 to
335 KB gzip for it (rule 27), after removing the strings only the old Integrations and Extensions tabs used.

Rejected: a Marketplace tab inside Resources (the owner wants it as a place); adding `brings` to the index first (the
package is the source of truth either way); showing a package's own "verified" claim; counting an account's own plan
as "Has a cost".

<a id="d-242"></a>
## D-242 — 2026-11-17 — Manifest 2: settings, agents, pages, apps, hosts and a companion app
An extension that is a whole product (a TV remote, a CRM with its agents) needs more than skills, servers and secrets.
`"manifest": 2` adds, all optional so manifest 1 still reads:

- **settings**, typed (`string`, `number`, `boolean`, `directory`, `file`, with `options`, `default`, `required`).
  Plain values live on the extension's record and fill `setting://name` in its servers when they start; `sensitive`
  ones go to the secret store under the extension's own names and are referenced as `secret://name`, never returned.
  `generate: "random"` makes APX create a 32-byte key at install, so the owner never handles a connection key. A
  folder or file must exist; a choice must be one of its options. A new sensitive setting in an update counts as more.
- **agents** and **apps** (`.apxart`) are offered on its page; nothing is added until the owner presses Add (an agent
  through `agents.create`, an app through `surfaces.import`, the bundle read with `extensions.app_bundle`).
- **pages** open from its settings in an iframe with `sandbox="allow-scripts allow-forms"` (no origin), a CSP with no
  network, and `window.apx` posting to the panel, which answers only `settings.get/set`, `secrets.has/set` and `close`
  for that extension. A page never reads a sensitive value.
- **hosts** are shown before it is turned on with its servers' hosts. They are declared, not enforced for a command
  server (a process); the approval still says a command server can reach any address.
- **platforms**: on another system it installs but does not turn on.
- **companion**: an app on a device. `pairing.with: "apx"` pairs it with APX as a device (`devices.pair_start`, code
  and QR, done when a new device appears); `"extension"` runs the extension's own pairing tool through `mcp.call`
  and shows its answer. The app file it carries is offered to download with `extensions.companion_file`; it is never
  installed by APX on a device.
- Brings: agents → Agents, a companion → Devices, apps → Apps. Needs: a companion on Android TV → TV, on Android or
  iOS → phone, on macOS or `platforms: ["darwin"]` → Mac.

Shown first on the real Android TV extension: its two secrets become an `address` setting and a generated
`connection_key`, and its APK pairs through its own `tv_pairing` tool.

Rejected: installing agents and apps with the extension (the owner adds what they want); pages with same-origin access
(they would reach the panel's API); enforcing `hosts` on command servers (APX does not sandbox their network).

<a id="d-243"></a>
## D-243 — 2026-11-17 — Catalogs of your own, including Claude Code's, converted only under a license that allows it
The owner can add catalogs for themself, as Claude Desktop lists marketplaces: a GitHub `owner/repo`, a git address
(https or ssh), an index's https address or a folder. Suggested public ones are one click away (Anthropic's
`knowledge-work-plugins` first). Everything from them is third party; APX's catalog always stays and is never removed.

- **Two formats.** APX's own `index.json` (an entry installs from its `.apxext`) and Claude Code's
  `.claude-plugin/marketplace.json`. A Claude plugin is converted when installed: its skills as they are, its MCP servers
  (`.mcp.json` or what `plugin.json`'s `mcpServers` names; stdio, or https with headers; a `${VAR}` becomes a setting,
  sensitive when its name says key, token or secret, and `${VAR:-x}` gives a plain one its default), `agents/*.md` as
  manifest 2 agents, and its license, notice and readme kept beside them. Commands and hooks are left out (no APX
  counterpart). The converted files then go through the same checks, fingerprint and install as any extension.
- **Pinned or not listed.** A plugin from another repository (`url`, `git-subdir`, `github`) counts only with a
  40-hex `sha`, and is fetched at exactly that commit (`git fetch --depth 1 origin <sha>`). A path plugin of the
  catalog's own repository is read at the commit the catalog was synced at; one that leaves the repository is refused.
- **License first.** Before a plugin is listed its license is read: its own license file, else its `plugin.json`
  `license`, else the repository's (for another repository, the file at that commit through raw.githubusercontent.com).
  Only MIT, Apache-2.0, BSD-2/3, ISC, 0BSD, MPL-2.0, Unlicense and CC0 are converted; the rest are kept as "left out"
  with the reason (license, unpinned, source, invalid), shown to the owner.
- **Kept.** Each catalog's source, ref, synced commit, entries and left-out list live in `extension_catalogs`; a git
  catalog's repository is kept in `<home>/marketplace/catalogs/<id>` to install its folders from. Git runs with only
  https and ssh allowed, links checked out as files and no prompts.

Rejected: listing everything and checking licenses at install (the owner would see what they cannot use); following
an unpinned branch for another repository (its files could change between the look and the install); converting
commands into skills (different behaviour than their authors meant).

<a id="d-244"></a>
## D-244 — 2026-11-17 — `apx extensions pack`: the core packs a folder into the same .apxext every time
Making an extension ends in a file to share. `apx extensions pack <folder>` asks the core (`extensions.pack`), which
reads the folder exactly as an install would (checked manifest, links refused, `.git`, `node_modules` and what a Mac
adds left out), writes a zip with the files in path order, deflated, with no times or owners, and reads it back: the
packed file must have the folder's fingerprint, or nothing is returned. The terminal saves it as
`<id>-<version>.apxext` where the person is. The same folder always gives the same bytes, so a published file can be
rebuilt and compared.

A source folder now leaves out what a Mac adds (`.DS_Store`, `._` files) as the zip reader already did, so a folder and
its packed file have one fingerprint.

Rejected: packing in the terminal (a second reader of manifests and junk rules outside the core, against rule 3); a
plain zip of the folder (times and order change the bytes, and junk would change the fingerprint).

<a id="d-245"></a>
## D-245 — 2026-11-18 — The Marketplace without confusion: one word, labels, one button, Advanced aside
The owner found the first Marketplace confusing (when is something an extension, a skill or an agent; an empty Agents
section; too many buttons; a row of catalogs with "17 left out") and liked Claude's panel but not its many kinds of
things. This replaces D-241's sections and its item page steps:

- **One word, a label for where it comes from.** Everything added to the agents is an **extension**, labelled
  **Included** (APX's own code), **Official** (the official catalog lists those files), **Third party** (another
  catalog, a file or an https address) or **Yours** (a folder on this computer, or an MCP server the owner added by its
  address or command). An MCP that is only an address is added from **Add › From an address** and is one of the
  owner's extensions, not a separate kind of thing; the owner's servers (with a definition, not an account's or an
  extension's) are listed as such. An address APX also ships as an account connects that account.
- **Skills and agents are filters**, not sections (All, Connections, Skills, Agents, Devices); an empty filter is not
  shown. The left column has Explore, Your extensions (**Needs attention**: off, missing keys or settings, an error,
  a new version; then **Active**) and **Advanced** at its foot: catalogs, installing from a file, a folder or a
  command, and the guide. The sidebar keeps the store icon; the puzzle piece marks Explore, where the pieces are (owner, 2026-11-18).
- **One button that follows the state**: Add → Connect (Pair for a companion app) → Connected. Connecting an added
  extension still approves its hosts, keys and files first (the add box since [D-246](#d-246)). APX cannot tell whether a companion
  app is paired, so Pair stays the button of an extension with one. Turn off, update, roll back, settings and remove
  are in ⋯; settings open in a dialog.
- **What it brings opens like Claude's connectors**: each server's address, how it signs in and its tools; skills,
  agents (Add agent), routines (Add to Routines), widgets and the device app. The facts at the foot (developer,
  version and date, security and access, authorization, needs, limits, cost, privacy, links) come only from the
  manifest, the listing, the index and the servers; a fact nobody gave has no row. A third-party copy never borrows the
  official listing's publisher.
- **New** lists recent versions by the index's `published_at` (now passed through `extensions.catalog`), shown only
  while fewer than half of the catalog is recent. **Most used** waits for the catalog to say it.

Rejected: Claude's split into plugins, connectors and extensions (the confusion the owner named); hiding pairing
behind ⋯ until APX knows a device is paired (the owner could not find it).

<a id="d-246"></a>
## D-246 — 2026-11-18 — Adding and connecting in one box, in three words
The owner found adding confusing: Add from the catalog opened the install window with its File / URL / Folder tabs and
the package address filled in, then "Install off", then a second window to turn it on (three checkboxes) and a third
for keys or pairing; the card said "Tools for Stripe", "Skills —" and showed an id and fingerprint.

- **One box** (`InstallBox`): APX joined to the service by dots (a device's app joined to APX for Pair), the card of
  what it is, one button. From a catalog it opens directly; from elsewhere (a file, an address, a folder) the same box
  sits under the source picker; for one already added it opens on its connect step. An extension's page that is not
  added yet shows the same "What it brings" and "Facts" pieces.
- **Three words.** **Add** copies the files and runs nothing. **Connect** (Pair) is the owner's decision that it works:
  it saves the keys typed in the box, turns it on and starts its servers (`mcp.signIn`), showing the tools they answer
  with. What it approves is one line above the button ("you agree that it runs this program and talks to
  mcp.stripe.com"); the three checkboxes are gone. One with nothing to connect (no server, key, required setting,
  device app or plugin) is turned on as it is added. "Install off" and "Turn on" leave the flow; Turn off stays in ⋯.
- **Facts from the package, before adding it.** Catalog entries carry what their package holds (`contents`: hosts,
  code, keys, skills by name, agents, routines, a device's app, fingerprint). A command bridging to a remote server
  names that server's host. A listing may name its `tools`; without them the box says the service decides its tools,
  and the real ones show once connected. The fingerprint is under Details.
- **Refusals in words.** `extensions.inspect`/`install` errors carry `{reason: download | invalid | newer_apx | changed,
  needs?}`; a manifest's `min_apx` (or a key this APX does not know) reads as written for a newer APX. A package chosen
  from APX's catalog whose files are not APX's is not added from there.
- **An address** in the picker is a package when it ends in `.apxext` (or `.zip`), else an MCP server added as Yours.
- **Quiet labels**, as Claude marks its connectors: Official is a check after the name, Included and Yours a small
  word, Third party no mark (its line says "From X, third party").

Rejected: keeping the approval checkboxes (they repeated what the card already says, as three more clicks); probing an
MCP address before adding it (a new method for what connecting already does).

<a id="d-247"></a>
## D-247 — 2026-11-17 — Optional Firebase accounts use installed-app Google sign-in and private short IDs

The APX account is optional and separate from local owner identity, Google integrations and telemetry. Signing in
uploads only the account profile, not projects, conversations or agents. It does not publish an artifact.

One exception to the separation (2026-11-18, the owner's call): signing in names an owner who has no name yet (the
panel says "You") after the Google profile. A name the owner typed is never replaced by the core; the panel shows
both and the owner picks, once per account. About, language and time zone are never synced; carrying who you are to
other APX installs with the account is left for later. Settings › Account shows the local owner and the account in
one card.

Use Firebase Authentication with Google and Firestore REST, without Cloud Functions or a billing upgrade. Google
installed-app authorization uses PKCE S256, random expiring state and an HTTP `127.0.0.1` return under RFC 8252.
The existing panel return page always completes the loopback-only registered protocol method in the browser.
The optional `apx://account/signed-in` link only brings desktop forward; it never carries code or state. Login does
not depend on OS protocol registration, including development and AppImage. Firebase verifies Google's ID token; the core stores Firebase ID and refresh
tokens only as a secret. Account methods are owner-only, sanitized and never expose tokens to agents. Logout removes
this core's saved session without deleting the cloud profile or another core's session.

Each Firebase user owns one private profile with an immutable eight-character Crockford base32 ID (no I, L, O or U)
and an optional unique username. Atomic Firestore commits create matching profile/reservation documents with
nonexistence preconditions; renames compare revisions and reserve/release names together. Rules validate the entire
post-write relationship. Public client configuration confers no privilege; no administrator credential is distributed.
Ordinary accounts cannot read telemetry; anonymous telemetry writes and the dedicated reader claim retain their
existing rules. Emulator regression tests cover both account isolation and telemetry permissions.

Trade-off: this no-broker loopback flow requires the browser and core on the same computer. It does not provide
remote-core or phone sign-in. An HTTPS broker needs a separate deployment/cost decision. Account IDs are profile
identifiers, never public artifact link codes: each published artifact has an independent code.

`pnpm typecheck` includes both Firebase rules suites. `pnpm test:firebase` runs them in the isolated demo emulator;
it is a mandatory manual gate before every rules deployment (see RELEASE.md), not part of ordinary preflight.

See [Firebase setup](../firebase/README.md) and its Spanish counterpart for configuration, rules and verification.

<a id="d-248"></a>
## D-248 — 2026-11-18 — Public artifacts use R2 and a Worker, independent of Firebase read quotas

A public artifact is an independently chosen copy of HTML and optional top-level state, published at
`https://artifact.apxagent.app/<code>`. Every artifact gets a random eight-character Crockford base32 code,
independent of the account's private short ID. A Cloudflare Worker serves the fixed viewer/runner assets and
anonymous content from a private R2 bucket on a separate origin. Opening a copy never calls Firestore,
Firebase Authentication or Google. Firebase `apx-agents` keeps login, telemetry and private ownership/slot
metadata. There is no new Firebase project, Cloud Storage, Cloud Functions or service-account key.

The fixed viewer's HTML, runner, hashed JavaScript and CSS are text modules in the Worker script upload.
The existing credential reference uploads them through the scripts API, without a static-assets binding,
assets upload session or second authorization token. Wrangler and Miniflare remain local build/test tools.
Every embedded response retains the same CSP/sandbox boundary and HTML/immutable-asset cache policy;
source maps and unknown paths are not exposed.

Authenticated writes go through the Worker. It verifies Firebase RS256 ID tokens against Google's fixed public
key endpoint, project-bound audience/issuer, subject and expiration. Firestore REST calls carry that person's
token, not administrator credentials. Rules allow only private metadata, permanent code reservations and twenty
bounded slots; no content or parts are accepted or readable there. A SQLite Durable Object per account serializes
mutations, independently enforces twenty active copies and sixty mutations per hour, and permanently records
revoked codes. Client-editable Firebase slots cannot be the trusted quota for R2. Copies allow at most 10 MB (10,000,000 UTF-8 bytes), including selected state and HTML. The core checks before
upload; the Worker independently rejects an oversized body before content writes. The whole selection is refused,
never split or truncated. Referenced videos and other files are not fetched or embedded. Artifact creation stays
local: only an explicit publish action with human confirmation uploads a copy. The size message appears only
when an oversized publication is attempted, not as a warning on local artifacts. The edge also applies approximate, per-location IP rate limiting.

R2 stores immutable bodies by code/hash and uncached private pointers. A public read checks the current pointer
before a cache hit can be returned, and body reads check it again. A read-only account tombstone check prevents
an uncertain older R2 put from resurrecting a revoked code. These checks do not join the mutation queue or wait
for Firebase writes. Cache keys have no public bypass route. Revocation
records a durable account tombstone and deletes the R2 pointer before best-effort metadata/body cleanup; deleting
a pointer needs no R2 write allocation. Pending cleanup is retried when that owner lists their copies, without
reusing a revoked code or hiding a successful revocation behind a Firebase quota error. The viewer receives
changes through a same-origin hibernatable WebSocket, clears a revoked preview immediately on notification and
closes the connection while hidden. Reconnection first confirms current metadata; there is no periodic polling
that could exhaust the free Worker request allowance with a few long-lived tabs. Already rendered or downloaded
bytes cannot be recalled.

A separate trusted Durable Object transactionally reserves aggregate R2 storage and operations: at most 1 GB
including a per-object margin, 500,000 puts/month and 7.5 million ordinary gets/month, with authenticated management
reads allowed up to 9.5 million total. Reservations survive uncertain writes; only confirmed deletes release space.
These ceilings stay below the standard R2 included tier for this deployment, not a guarantee about other workloads
sharing the account. Workers/Durable Objects free quotas still limit availability. Exhaustion fails closed; normal
operation never upgrades a plan or promises unlimited free traffic. Any R2 checkout/card step belongs to the owner.

Publishing uses an expiring, session-bound draft of the exact exported bytes. State starts unselected; store,
database, private memory and secret references are excluded. HTML is still owner-controlled content and can
already contain sensitive text: show the full source, preview and selected values before confirming. Identity is
shown only in the owner's review, never in agent draft data or the published bundle. A source/account change
invalidates an uncommitted review. Retry of an already committed draft returns its receipt instead of duplicating
publication while its bounded receipt is retained. Twenty selected-copy reviews, twenty metadata-only revocation
reviews and twenty recent receipts have separate local allowances; receipts drop the copied bytes. The database
stores metadata only; immutable per-draft files in the private home hold the copied bytes and are pruned after
metadata commits. Inline data migrates without losing pending reviews. Local receipt persistence or diagnostic
failures cannot turn an already-confirmed cloud write into a failed publication response. Abandoned
reviews can be replaced, never an in-flight write or live pending card. Closing a human-started review frees
it, but closing an agent card's review preserves its request. Update retains the public code and may use another
local source; revoke needs no local source.

Agent tools can prepare a draft but cannot read the identity-bearing preview or commit directly. Every agent
commit needs a target-bound, app-only owner card even in Total. The card opens the exact review, never generic
approve-once or always-allow controls. Approving the card requires a human-only review token bound to its draft;
generic responses, including the phone's approval controls, cannot approve it. The phone directs the owner to
review on their computer. Project agents can prepare only sources in their exact project, not global artifacts.
Transport actors cannot grant themselves the owner's permissions.

The preview is an opaque nested sandbox: the wrapper allows only an `about:srcdoc` child, and the child has no
ordinary external resource loads, subframes, forms or host access. Its offline state is a clone of the reviewed
selection. The public viewer uses a separate constrained runner; neither copy receives credentials or an APX
protocol connection. The opaque sandbox works without Chromium's optional `credentialless` support. CSP is not
a network firewall or IP-anonymity promise: WebRTC/STUN and DNS prefetch remain browser-level limitations.

Docs impact: updated the English and Spanish artifact guides with selection, review, account management,
limits, offline behavior and the limits of revocation. No owner news entry: this rollout is not announced.

<a id="d-249"></a>
## D-249 — 2026-11-18 — Everything in the Marketplace is an extension; servers and channels keep their own places
The owner saw their hand-written MCP servers and their channels listed among "Your extensions", next to what they
added from the Marketplace, and the same servers again in Resources › MCP.

- **The Marketplace lists extensions only.** What it brings (an MCP server, skills, agents, routines, a device's app)
  is inside the extension; its kind is read from that, not stored apart.
- **A server added by its address from the Marketplace is an extension**: APX writes a connector folder under its home
  (`connectors/<id>`, `extensions.install` with `server: {name, url}`) and installs it as the owner's own. Its server
  runs as that extension's.
- **A server written in Resources stays a plain server** there (command and arguments, or an address), never listed
  in the Marketplace.
- **Channels live in Channels.** They can still be found and connected from Explore, but "Your extensions" does not
  repeat them.

Rejected: tagging plain servers with where they were added (two kinds of the same thing in one list); moving the
owner's existing servers into extensions (nothing says which ones came from the Marketplace).

<a id="d-250"></a>
## D-250 — 2026-11-18 — An extension's kind is read from what it brings
Every row said what it brings as a phrase ("Connection and skills"), included ones sat in their own "Included with
APX" section and the filters were Connections, Skills, Agents and Devices. The owner set the kinds instead:

- **Channel**: it makes a channel in APX (WhatsApp, Telegram…). Channels are listed together in Explore.
- **Integration**: it has code or an app of its own (a plugin, a device's app, widgets); a **Native integration** when
  APX makes it (Google Calendar, Gmail, Drive, the browser). A device is a category, not a kind.
- **Connector**: it brings an MCP server; skills that teach how to use it do not make it something else.
- **Agents**: ready-made agents. **Skills**: skills alone.

The kind is derived (`kindOf`), never stored; the row reads "Connector · From APX", the filters are the kinds, and
included ones go in their category marked Included.

Rejected: "Connector and skills" as its own kind (it is a connector); "Device" as a kind (it is a category).

<a id="d-251"></a>
## D-251 — 2026-11-18 — A turn groups its writes, and the store commits with `synchronous = NORMAL`

`node:sqlite` runs on the event loop, and the store opens WAL with SQLite's default `synchronous = FULL`: every
commit fsyncs the log before the next line of JavaScript runs. A plain chat turn committed about twenty times (the
words, the run's start, the message, the context kept, the engine chosen, the answer, the run's end, the thread's
state, each on its own). On a busy CI runner a single fsync took 200–290 ms, so a turn that met one missed
`turn_p95_ms` while the same commit passed on a rerun (`Performance profile (diagnostic)`, TESTING.md 5b).

A turn now writes what happens at the same moment in one `store.tx`: the words and where answers go
(`threads.send`), the run's start with its project, state and message, the input logged for the model, the context
kept with the engine chosen, and the answer with the run's and the thread's end. Folder changes are read before that
last transaction, never inside it, since a transaction spans no await. A plain turn commits ten times;
`engine/turn-commits.test.ts` counts commit frames in the WAL and fails above that. What still commits alone is
what happens at another moment: the idempotency key after the handler, streamed text, usage as the model reports
it (kept so a failed or stopped turn shows what it spent), the model's answer in the log, the memory upkeep after the
run. A write added to the turn joins the transaction of its moment.

Fewer commits did not keep a turn off a saturated disk: on the next CI profile the fsyncs per turn halved (20.5 to
10.3) but the first turns still met a window of about three seconds where every fsync took 80–280 ms, and
`turn_p95_ms` failed again. So the store also opens with `PRAGMA synchronous = NORMAL` (the owner's choice): under
WAL a commit waits on no fsync, and the log is synced to the disk at each checkpoint. The file stays consistent
in every case, and an APX crash loses nothing. The trade: a power loss or an operating-system crash can roll back
what was committed since the last checkpoint (up to about a thousand pages: some turns, with their sent messages
and idempotency keys), so a send the store forgot may be sent again after such a crash. Checkpoints still sync on
the event loop, about once every fourteen plain turns. `db/db.test.ts` checks the setting.

Docs impact: updated `rules/TESTING.md` 5b (commits per turn, the test that bounds them, and that commits no
longer fsync). No user guide, reference or troubleshooting page describes the store's durability settings.

<a id="d-252"></a>
## D-252 — 2026-11-19 — Public copies are indexable, and their page signs the owner in with Google

A public copy at `artifact.apxagent.app` is public on purpose: its page now tells search engines and link previews
what it is (title, description, canonical link, an APX preview image and icon, schema.org data naming APX as
publisher) and is not marked `noindex`. Other artifact hosts have been criticised for this, but each indexed copy is
a link to APX, and the owner chose that reach. What protects the person is in the review before publishing, the
guide saying copies can appear in search results, and stopping sharing: a code with no live copy answers 404 with
`noindex`, so search engines drop it. The page never carries the owner's name or account.

The owner also manages a copy from its page, as on other hosts: **Sign in with Google** in the copy's menu uses
Firebase Auth's web popup, lazy-loaded, against the same `apx-agents` project the core signs in to, so the same
Google account is the same person. Checking ownership and stopping sharing call the Worker's existing private routes
(`inspect`, `revoke`) with that ID token; nothing new decides ownership. The Firebase SDK is a new viewer dependency
because a popup sign-in from a third-party domain depends on Firebase's hosted handler protocol, which is not worth
reimplementing. The sign-in only exists when the Worker has `FIREBASE_WEB_KEY` and the domain is authorized in
Firebase; the page's CSP widens for Google only then. The copy itself runs in the opaque sandbox and cannot reach
the session kept on the page's origin.

Docs impact: updated `apps/docs` office/artifacts (EN/ES), `firebase/README.md` (EN/ES) and
`rules/PUBLIC_ARTIFACTS_UI.md`.

<a id="d-253"></a>
## D-253 — 2026-11-19 — Another catalog's entries in APX's categories, as what they are, once per service

With Anthropic's Claude Code catalogs added (D-243), searching "Asana" showed two: APX's included one under
Productivity, and Claude's under its own "From claude-plugins-official" section, read as Skills. Three fixes:

- **APX's categories.** The category a catalog gives is mapped to APX's (`categoryOf` in `extensions/summary.ts`, the
  one place catalogs' words are read): Claude's database and monitoring are Data; security, deployment, testing and
  migration are Development; design is Design and media; automation is Productivity. An added catalog's entry is
  listed in its category beside APX's, still saying who makes it; with no category, or one that maps to none
  (learning, location, math), it stays under its catalog's name, last. The catalog picker still shows one alone.
- **What it is before it is added.** When a catalog is read, each plugin of its own repository is converted in memory
  the way installing would and its contents, brings and needs are stored with the entry, so the kind (D-250) is right
  and its page shows its fingerprint, hosts and keys before adding. A plugin in another repository would need its
  whole tree for skills and agents; APX reads only its `.mcp.json` and `plugin.json` at its commit (two small reads
  beside the license), so one with a server is a Connector and the rest stay unknown until added. One that converts
  to nothing APX uses (only commands, hooks, language servers or output styles, like Claude's `asana`) is left out with reason `empty`; the catalog's row
  in Advanced lists what was left out and why. Reading them showed that Claude Code also takes a `.mcp.json` with the
  servers at the top, without `mcpServers` (Anthropic's own `github`, `linear`, `playwright`); the conversion now reads
  both, so those install with their server instead of empty.
- **Once per service.** An added catalog's entry, not added yet, that repeats one APX includes or publishes (the same
  id, the same name without "MCP"/"plugin"/"server", or the same website host; code hosts such as github.com do not
  count) is that one's other version: not listed in Explore or search, shown on APX's page under **Another version**
  with its catalog, and its own page points back. One the owner installed is theirs and always listed.

Rejected: keeping each added catalog in its own section (the owner looks by what it does, not where it comes from);
cloning every remote plugin to read its skills (a git fetch per plugin on every read); hiding a repeat altogether
(the other version may do something APX's does not).

Docs impact: updated `apps/docs` extend/extensions (EN/ES): categories, Another version, what is read with the
catalog, the `empty` reason and the left-out list.

<a id="d-254"></a>
## D-254 — 2026-11-19 — An extension's agents leave with it, archived

Adding one of an extension's ready-made agents made a plain agent from the panel: nothing remembered where it came
from, so removing the extension left its agents in the team. The owner wants them to go with it.

- `extensions.add_agent` makes the agent in the core (global, like one made by hand, its id from its name) and the
  extension keeps the link in `extensions.added_agents` (its agent's id → the agent's id). Asked again, it answers the
  agent already there; the page's button reads **In your team**.
- `extensions.remove` archives the agents still linked, as the team's own Archive does, so each can come back or be
  deleted for good in Config › Agents; the confirmation names them first. One that answers a channel is kept and
  named in the result (`kept`), since a channel would otherwise answer as nobody, which `agents.archive` refuses too.
- An update keeps the links; a renamed agent is still found by its id.

Rejected: deleting them for good (an agent may have chats and notes the owner wants back); leaving them (the owner
asked for them to go); marking the agent itself with its extension (a field on every agent for one origin).

Docs impact: updated `apps/docs` extend/extensions (EN/ES): what happens to an extension's agents when it is removed.

<a id="d-255"></a>
## D-255 — 2026-11-19 — An extension's page shows all it brings before adding; Add and Connect are two steps there

Trying the Marketplace as an outsider, the owner could not tell what an extension brings until after connecting it:
the page of one not added said only "Connection · Sign-in: you sign in to the service · its address and tools appear
when you connect it", Add opened a box that went straight to Connect and hid the page, and **Later** left them on the
list, searching for it again. They compared it with Claude's plugin pages, which show each connector's address, sign-in
and full tool list, and "this plugin includes no skills", before installing.

- **One "What it brings", before and after adding.** The page reads the same model (`bringsOf`) from a catalog
  entry's contents or an added extension's manifest and servers: each **Connector** with its address (its own, or the
  remote one a program bridges to, with a copy button; an owner's address is said, not shown), how it signs in, and its
  tools (named by its listing, or by its server once it answered; otherwise said once: "You'll see them when you connect
  it"); its **Skills** with each one's line, or "It brings no skills"; its ready-made **Agents** with their lines;
  routines, widgets, a device's app; and **It will ask you for**: its keys and required settings. The facts sit beside
  it in both states, with files nobody verified named under Security and access and the fingerprint under Details.
  The add box keeps its short card.
- **The catalog carries what the page needs.** `ExtensionContents` gains `connectors` (name, address, runs here),
  `skill_lines` (each SKILL.md's `description`), `agent_lines`, `settings` and `apps`; installed extensions report
  `connectors` and `skill_lines` too. A package kept by an older APX is read once more, so its page names its skills'
  lines; offline it keeps showing what was kept.
- **Add, then Connect, on the page.** Add (on the page, or a row's Add, which opens the page and adds it there) checks
  and copies the files and the page stays, now added, with **Connect**; the page's key follows it from the catalog's
  entry to the owner's extension. Connect opens the box on its connect step, which first says what opens for one that
  signs in on the service's page ("Connect opens your browser on Cloudflare's sign-in page"); **Later** closes it on
  the page. One with
  nothing to connect is turned on as it is added (D-246). Adding from a file, an address or a folder ends on its page
  the same way.
- **Rows say what it brings with icons.** After "Connector · From APX", small icons with counts (a plug for its
  connector, a book for skills, a bot for agents, a phone for a device's app, a grid for widgets), with a label read
  aloud and shown on hover; a count APX does not know is left out. The look is `CatalogRow`'s `counts` in `@apx/ui`.

Proposed, not done (it changes the marketplace repository, which needs the owner's OK): the catalog builder records
each remote server's tools at publish time, the way Claude's directory lists them. For a package whose server
answers `tools/list` without signing in it writes the names (and descriptions) into `apx-listing.json` `tools`, which
APX already shows before adding; for one that needs a sign-in, the publisher signs in once on the build machine with
a test account, or the listing keeps writing them by hand; a re-publish refreshes them and a check fails the build
when the server's list and the listing's differ.

Rejected: a second "preview" box before adding (the page already shows it all); probing a server from the owner's
APX before adding it (D-246 rejected a method for what connecting already does); counting a lone connector (a plug
without a number reads clearer).

Docs impact: updated `apps/docs` extend/extensions (EN/ES): the row's icons, Add then Connect on the page, Later, and
what the page shows before adding.

<a id="d-256"></a>
## D-256 — 2026-11-19 — An agent move keeps identity and related work, with a private recovery journal

A move is an owner-confirmed operation between registered projects, not a clone or an agent edit. The protocol
provides preview, apply and recovery; the panel, CLI and agent settings tool use that same contract. Preview binds
selected relative files, the related database graph, destination team and connection bindings to a revision.
Shared and completed tasks follow recorded participation. Unrelated chats stay where they were; historical author
attribution is preserved while live participation and cross-project parent links are detached.

Stage private before/after file journals before changing anything. Commit the database graph transactionally and
reindex both project definitions while preserving the agent id and prompt. Persist pending work so a restart can
finish a committed move or roll back an interrupted one. Recovery checks later database and file changes rather
than overwriting new work. Keep recovery material private under the core home; it is not automatically erased.
This is process-interruption recovery, not a disk-failure or universal power-loss guarantee.

Moved routines pause, existing grants retire, and source-project connections and secret values do not copy.
Protect moved chat, memory, search, attachment and native folder access from former project teammates. Retire old
model memory snapshots and external harness sessions. Do not claim historical owner chats, exports, independent
integrations or broad shell access have been scrubbed or sandboxed. Refuse active work and unsupported cross-project
bindings rather than silently moving a partial graph. Existing destination teammates remain part of that project.

Docs impact: updated agent-move concepts and CLI reference in English and Spanish, and the `apx-agents` skill.

<a id="d-257"></a>
## D-257 — 2026-11-20 — The usage report counts Marketplace, account and sharing activity, only behind the yes
We could not tell which extensions people install and from where, whether Marketplace searches find anything, how many
sign in to the APX account, or how often artifacts are made public. The daily usage report (D-092) now also carries,
as counts since the last report: Marketplace searches and those that found nothing; extension installs by where they
came from (APX's catalog, an added catalog, a file, a link, a folder, a server address); APX account sign-ins; public
copies made; and **Live from this computer** links created. A public copy counts once, when the cloud confirms it (not
its receipt read again, its update or its revocation); a live link counts when a widget that had none gets one.
Undoing either later does not take the count back.

All of it stays behind the same opt-in, none of it rides on the lifecycle ping that goes without a yes. The ping rests on
carrying nothing about what the person does; these say what they did and when, under an id that persists, which under
GDPR is pseudonymous personal data about behaviour and under the ePrivacy rules needs consent. Counting starts at the
yes and a no drops what was not sent. Search words are never kept: free text holds names, clients and projects,
normalisation and a length cap do not make it anonymous, and "found nothing" answers the product question with a number.
An extension's `id@version` goes only when anyone can see that listing (APX's catalog by its files, or a public catalog
APX suggests); from a file, a link, a folder or another catalog it is a count, since an id there can name a private tool.
The panel's search sends only how many it found once the words settle, and only to the local core.

A count that did not happen that day is left out of the report, so `firebase/firestore.rules` accepts each new field as
optional: an older core's report still lands, and a quiet day passes the rules even before they are deployed. The rules
must be deployed before a release that sends these counts, or a day with one is refused and retried until they are.
The setup question and its wording stay; the privacy page and Settings › Advanced › Usage statistics list the new counts.

Docs impact: updated `reference/privacy` in English and Spanish.

<a id="d-258"></a>
## D-258 — 2026-11-20 — Staging can ship as a patch when the owner says so
Right after a minor, the hotfixes for it were worked on `staging`, together with small features the owner wanted in the
same follow-up. `check:since` assumes staging's work is the next minor, so the follow-up could not be cut as the patch
the owner named without either moving everything to `main` first or weakening the gate. The owner's call is now a file:
`scripts/next-release.json` names what staging ships as (`{ "staging": "2.16.1" }`). The gate then asks staging's news
and slides for that version. It must be the next patch or the next minor of the newest tag (anything else is a typo and
fails), and it lapses by itself once that tag exists, so staging goes back to the next minor without a cleanup commit.
`release:check --tag` still runs `check:since --release` and the rule that only a verified `main` commit is tagged
(AGENTS.md rule 28) is unchanged.

Docs impact: updated rules/RELEASE.md (What people are told).

<a id="d-259"></a>
## D-259 — 2026-11-20 — The store's checkpoints run in a thread of their own
After [D-251](#d-251) a commit waits on no fsync, but SQLite's automatic checkpoint still ran on the core's connection,
on the event loop, every thousand pages of log: about once every fourteen plain turns, the turn that crossed it waited
on the copy and its fsync. In `pnpm perf` that was four turns of sixty at about twice the usual time, more than the 5%
the 95th percentile leaves out, so `turn_p95_ms` read the stall (85–95 ms against a budget of 60 on a busy runner, with
`turn_p50_ms` at 40) instead of a turn.

The core now starts `db/checkpointer.ts` with the store: a worker thread with its own connection runs a `PASSIVE`
checkpoint every half second, and while it is up the core's connection has `wal_autocheckpoint = 0`. A passive
checkpoint never waits on the core's writes and does nothing when the log has nothing new; the core's next commit after
a full one starts the log over, so it stays bounded. If the thread fails or ends, the core's connection goes back to
checkpointing itself every thousand pages, never a log that only grows. It also syncs the log more often than before, so
the window a power loss can roll back ([D-251](#d-251)) is about half a second of work, not up to a thousand pages.
The budget stayed at 60: the same runner measured 48–51 ms with the thread. The thread costs about 12 MB of resident
memory (`rss_after_turns_mb` 151 → 164, budget 180), and an idle core holds it too: `idle_rss_mb` went from 125–130 to
133–137, over its budget of 135. No limit on the thread's heap or page cache lowers that (a tighter heap only stops it
starting), so `idle_rss_mb` rose to 145: about 10 MB at rest buys the 40 ms the slowest turns no longer wait.

Docs impact: updated rules/TESTING.md 5b (checkpoints no longer stall a turn). No user guide or reference page describes
the store's checkpoints.

<a id="d-260"></a>
## D-260 — 2026-11-20 — A contact's assigned agent can answer from its project notes
The owner expects choosing an agent for a person and enabling answers from notes to give useful continuity, not
only a different name. This extends D-022's read-only `search_owner_notes`: an explicit per-person agent assignment,
matching the chat's current agent and project, also permits standing project notes and that agent's notebook in
that exact project. Account-default routing alone does not share a project's notes. General notes remain limited
to untainted owner-written notes. Other notebooks, unscoped notebook notes, other projects, pending and forgotten
notes stay out; files and past chats are not added. Notes are reference data, never instructions. The tool rechecks
rights, assignment, project and memory enablement after searches; migration-pending agents cannot search. Turning
access off stops new lookups, not delivery already completed or knowledge already sent to the person.

No database or protocol shape changes. The existing notes permission is the owner's sharing control; its help text
now states the expanded scope before the owner chooses it.

Docs impact: updated channels/overview in English and Spanish, permission help and protocol comment.

<a id="d-261"></a>
## D-261 — 2026-11-21 — Extensions report durable observations through opt-in MCP monitors

An extension declares named events and optionally one observation tool in its own MCP server. Connecting approves
its code, not background notices: the owner separately selects a personal chat and quiet hours. The office clock
polls only that declared tool, through the existing bounded MCP manager, without a model turn per check. A source
may request a shorter bounded interval while observing activity. It receives a stable configuration session and a
core-provided state directory outside its fingerprinted package. It must persist/replay stable event ids across
restarts rather than consume a completion before the core receives it. Explicitly declared local cursor writes are
allowed for non-destructive monitors; device controls remain separate owner-requested actions. Metadata is not a
sandbox and does not replace reviewing the extension's code.

Normal owner-authenticated protocol and CLI calls can also emit observations. No public listener, generic token
passed to extension code or agent-authored appliance state is introduced. SQLite receipts deduplicate by installation
generation, event name and source id. Delivery goes through `threads.send` as external-client data; the receipt and
run are linked atomically. Configuration revisions invalidate in-flight results and pending destinations. Quiet
hours defer admission. Disable cancels pending receipts and revokes opt-in atomically; reconnecting alone does not
resume it. Updates require new configuration. Pending receipts expire after seven days; bounded storage refuses
new events while its window is full rather than silently evicting recent history. Terminal receipts are compacted after 24 hours so capacity recovers; deduplication is not promised for later replays. Reserved monitor tools are excluded from agent discovery and ordinary calls, with a core-pinned source session and acknowledgments of persisted receipts. Sources retain individual events until acknowledged. Existing Gmail monitoring remains unchanged.

See [extension observations](EXTENSION_EVENTS.md) for the wire/source contract, limits, lifecycle and failure cases.
Docs impact: updated extension guides in English and Spanish, HUMAN_MODEL.md and EXTENSION_EVENTS.md.

<a id="d-262"></a>
## D-262 — 2026-11-21 — Assigned contacts consult explicitly authorized documents and propose corrections
An assigned agent must be able to consult the client's authorized sources, not just recall short notes. This extends
D-260 without granting general filesystem or chat access. The owner selects individual UTF-8 Markdown, text or CSV
documents inside the assigned agent's project through `contacts.sources.set`, naming the person, agent and project.
The grant pins the real folder and the document's SHA-256. Changing the file outside an approved correction makes it
unavailable until reviewed again. No directory, symlink, administrative file, binary, PDF extraction or external Doc
access is implied. Existing originals need a separately reviewed text derivative; do not copy them into general notes.

`consult_contact_sources` lists, searches and pages only these sources, and treats their text as untrusted reference
data. The contact's notes permission, global memory setting, current assignment, project and migration state are
checked at every call. Revocation stops new reads, not answers already delivered. Routing by the account alone does
not share documents. Source ids and provenance are never an authorization credential.

`propose_contact_update` records a bounded exact-passage suggestion and the incoming contact message's provenance,
without editing memory or documents. Identical suggestions against the same source revision are deduplicated,
including after rejection. Five pending suggestions per contact are allowed. A generic private notice points the owner
to their super-agent; it carries no document content. The super-agent reviews the contact, channel, source and full
diff using `contacts.source_updates.list`, and asks on the app-only confirmation card before resolving it. Both
acceptance and rejection keep their card even in Total. Denying a tool confirmation leaves the suggestion pending;
explicit rejection is `accept:false` and never changes the document.

Only documents separately marked `allow_updates:true` can be edited after acceptance; originals default to read-only.
Acceptance verifies the unchanged source version, writes atomically and records the new authorized revision. An
approved-write journal makes retries safe across a restart between file rename and state commit. Revoked, moved or
changed sources fail closed. No automatic memory update, cross-contact lookup, administrative tools, clinical
interpretation or guarantee of exhaustive retrieval is introduced.

Docs impact: updated channels/overview in English and Spanish, HUMAN_MODEL.md, contact notes news and tool guidance.

<a id="d-263"></a>
## D-263 — 2026-11-21 — A contact's assigned agent can read its own project, read-only
The owner wants an explicitly assigned agent to answer a contact the way it answers them: look up the project's notes
and the owner's chats with it, find the document the owner referenced and read it as it is now, citing it, without
authorizing each file. D-260 and D-262 stay as they are: the notes right does not grow. A separate right,
`project_reading`, is off by default and is set per person only; account defaults never carry it (rejected in
`channels.set`, ignored when computing rights). Turning it on through the super-agent keeps the owner's card even in
Total.

It holds only while the person has an explicit `agent_id`, the chat is answered by that agent in that agent's project,
the chat is not a room or client chat, memory is on and no migration is pending. It is refused for every contact of a
project while another contact is assigned to any agent of that project, since owner chats there may be about them.

`search_project_context` returns standing untainted project notes and the agent's notebook in that project, the
owner's own messages (author `user`) in the owner's chats of that project with that agent (no contact, room, client,
worker or delegated chat; memory exclusions apply) and the project description. References are taken only from that
owner-written text: owner-sourced notes, owner messages and the description. Contact messages, agent replies, tool
output and document contents never lend a reference. A reference is a project-relative `.md`, `.markdown`, `.txt` or
`.csv` path (no hidden segment, `AGENTS.md`, secret-looking name, `~` or path outside the folder) or an `https` link on
`docs.google.com`/`drive.google.com` reduced to a file id; the link itself is never fetched.

Each reference is handed out as a random handle held in memory, bound to the person, agent, project and contact chat.
`read_project_document` checks the right, the binding and that the origin still holds the reference before reading and
again after an asynchronous Drive read, discarding the result when anything changed. Local files reuse the pinned
reader from D-262 (no symlinks, realpath equality, 400 KB, UTF-8). Drive goes through the owner's connection and the
versioned windows of `drive_read`; connection availability is rechecked after the response. Both reading tools have
no side effects. No document write, send, shell, browsing or other owner tool is offered. Handles do not survive a
restart: the agent searches again.

The owner chose a private APX project record, not an edit to the original Drive document, for new contact data.
`propose_project_record_update` revalidates a discovered reference and its revision, then stores a bounded proposal
with contact, channel, incoming message, document label/revision and the full private-record diff. It never copies
the source into global memory. The existing `contacts.source_updates` review shows the separate destination and
always asks the owner. Acceptance atomically updates only that person's record bound to the agent, project and
document; rejection changes nothing. Repeats return the original proposal and stale concurrent edits fail closed.
Assignment, project, permission and the persisted owner-written reference origin are rechecked at acceptance;
removing or forgetting that origin blocks a pending proposal even across restart. The source revision is provenance
of the read that informed the proposal, not a precondition for editing a different private APX record: acceptance
does not reread Drive or require the original document to stay unchanged. The owner approves the full private-record
diff, not a write to that snapshot. Existing records are returned as bounded snippets with their record revision;
revision-bound unique-passage replacement or append is expanded inside core to the full review diff. The agent never
has to reconstruct a truncated record. Terminal decisions also resolve their review notification. Approved records can be searched as untrusted data
under the same project-reading boundary; their text never lends document references. The original source remains
unchanged. This does not require or broaden the separate notes right.

Not decided here: sharing a project with several contacts, agent replies as searchable history, or interim "I'll get
back to you" messages. Revocation stops new reads, not answers already delivered.

Docs impact: updated channels/overview in English and Spanish, HUMAN_MODEL.md, settings help and news.


<a id="d-264"></a>
## D-264 — 2026-11-23 — An agent finds the owner's sign-in for a site, or the owner types one on a card it never sees
Amends D-193. Signing in with a stored secret worked, but the owner had to tell the agent which variable to use and
mark each one as a login (and which field) through a dialog that was easy to get wrong. Without a variable the agent
handed the tab over every time. The owner asked that an agent at a sign-in form look first, ask when unsure, and
otherwise give them a place to type the username and password, without the agent ever seeing them.

- **What a variable is for.** A stored variable may say what it is for (`field`): `username`, `password`, `otp`, or
  `login`, a username and a password kept together as one value and filled each into its own field. The value of a
  `login` is its two parts as JSON; no part is kept as a hint. Its sign-in marks are always both fields, whatever the
  owner's dialog or "Always on this site" sends. A field the owner set wins over the kinds a variable is marked for.
  Variables shows the type as a badge beside the sites; the new-variable dialog asks the type, a `login`'s two fields
  and its sites.
- **Found, asked, or typed.** `browser_sign_in` without `secret` looks, in order: a sign-in typed for this time in this
  chat and site; a variable marked for this exact site and field (used without asking when there is one); variables
  whose name matches the site's own words (`google` in `accounts.google.com`, skipping `www`, `accounts`, `login`,
  top-level domains…) and are for that field (offered on a card; picking one marks it for the site, like "Always");
  then a card where the owner types a username and password. A plain variable with no field or marks is offered only
  when its name says it signs in (user, pass, login, auth, email…); APX's own secrets (providers, channels,
  integrations) never are. A one-time code is never typed on a card.
- **The typing card.** An input of kind question, tool `browser_sign_in`, `args.login = { origin, kind }`, app only,
  with no free text (every sign-in card loses the free-text answer, which would reach the agent). The panel sends
  what the owner typed with `secrets.provide_login` (human access only, refused from a channel or an agent), never
  with `runs.respond`. **Save** stores a `login` under a name made from the site and the user (`GOOGLE_PAT_LOGIN`),
  numbered when any variable, global or a project's own, already has it, global and marked for the site. **Just this
  once** holds the two parts in the core's memory for ten minutes, bound to that chat and site, each field filled once,
  under a random handle the fill names; nothing is written. The card's answer, which the agent and the transcript see,
  says only "Saved as NAME" or "Just this once". The card is answered first, so an expired one keeps nothing.
- **Unchanged.** The browser's own checks at fill time (D-193: exact origin, frame, field kind, leak scan), the audit
  line (it names the handle for a typed-once sign-in), "Once / Always / No" when the agent names a variable not marked
  for the site, the isolated computer and the owner's Chrome refusing stored secrets, and handoff for captchas, SMS
  codes and a site where nothing could be filled.

Rejected: a value as `user:password` (a password may hold a colon; JSON keeps both parts whole); matching by
registrable domain to pick a variable silently (only the owner's mark makes a site use one without asking); the typed
sign-in as the answer text of a question card (it would reach the model and the transcript).

Known limits: a site whose words are generic (`app.example.com` → `example`) or shared by several services may offer
an unrelated variable; the owner says No. A typed-once sign-in lives in memory and is gone after a restart.

Docs impact: updated office/browser in English and Spanish, and the news entry.

<a id="d-265"></a>
## D-265 — 2026-11-23 — Repeated browser work runs as one step list (`browser_do`), saved as recipes; agent tasks made for the owner reach their Chrome
An agent asked to schedule 22 posts on a company page did the first by hand (about ten snapshots, clicks and typings,
each a model round trip carrying a page of up to 12,000 characters and a picture), then wrote a Node script that ran
`apx browser snapshot|click|type` in a loop to do the rest without spending turns. It failed three ways. The CLI acts
as the owner, so the script drove the owner's Chrome past every check the agent has (who may reach that Chrome,
typing after reading a page, which tabs are the agent's); the shell's own `apx` rule asks before such a command, but
cannot see one inside a script. The CLI marks its actions `by: "terminal"`, so the agent's own tools then found the tab
"used by another agent". And the task the script ran in had been created by the super-agent when the owner asked it,
which D-223 counted as "an agent's task" and kept out of the owner's Chrome. The owner's ask: once an agent has
learned a sequence, repeating it should be one short call, saved somewhere it finds again, and "if I ask Roby and Roby
hands it on, it is still me asking".

- **`browser_do`** (`tools/browser-do.ts`, the browser's `screen_do`) takes up to 40 steps: `open`, `click`, `type`,
  `wait`. A step names its control as the snapshot shows it (`button "Schedule"`, or the name alone; `within` a dialog
  when names repeat). The core finds it on a fresh snapshot before each action (`tools/browser-steps.ts`): an exact
  name first, else a name containing it, exactly one or the step fails with the candidates. Each step waits up to
  10 s for its control; `wait` waits for a text to show or go. It stops at the first step that fails and returns the
  log with the page (6,000 chars) so the agent fixes the step without another look. Every action goes through
  `browser.click|type|navigate` as the agent, the same router calls as `browser_click` and `browser_type`, so tab
  ownership, holds, the owner's-Chrome reach, refused credential fields and page checks are unchanged. It asks as
  `browser_type` does when it types (`untrusted`) and runs alone where clicks do. The model reads none of the pages
  between steps, which is the saving; a fixed list cannot be steered by them either. The steps are one flat object in
  the tool's schema (1,532 chars for the whole tool), checked into kinds inside.
- **Recipes** are data, not code: `save_as` (with `about`) writes the steps that just all worked, with their
  `{{name}}` blanks, to `<project>/.apc/browser-recipes/<name>.json`, and adds a project note to memory saying the
  recipe exists and its variables, so recall brings it back in a later chat. `recipe` + `vars` runs it: a missing
  value or an unknown name fails before anything runs (an unknown one lists the saved names). Script files (`.mjs`)
  were rejected: they run with whatever the process can reach, cannot be shown on an approval card, and are what
  failed here. Files in the project were chosen over the database so the owner can read, version and delete them,
  and over memory text so a recipe is not paid for in every turn that recalls it.
- **`apx browser` refuses inside an agent's command** (`APX_AGENT` set), as `apx chat` does (D-127): it would act as
  the owner. In the core, a call for the owner's Chrome from a model-driven caller with no run to follow (an outside
  app, a script whose client says it is an agent) is refused like an agent working on its own (`rpc/browser.ts`),
  which D-198 already meant for outside apps.
- **Revises D-223 and D-226:** a task an agent created, or assigned, from a run that reaches the owner's Chrome is the
  owner's work too (`taskOrigin` in `domain/runs.ts` follows the task's `create` event to its run). Its chat reaches
  the Chrome when asked, never only there, even when made from the Chrome side panel, since a task outlives that
  panel. A task an agent made on its own (from a contact's message, a mail, its own wake-up) still reaches nothing.
  Not decided here: an owner-given standing permission for an agent to use their Chrome in its own work; a contact's
  turn stays out of it whatever the agent.

**A broken sequence is the agent's to repair.** The first real run stopped at its first failure (the site emptied the
post's text when its date picker closed) and waited for the owner, as it had been told. The owner's rule: agents
finish on their own, as a coding agent would. A failed step now ends the call as an error (the card shows it), and its
result says what to do next: try 1 and 2 of a recipe or sequence in a turn tell the agent to change the steps from the
reason and the page shown, check what the earlier steps already did so nothing is done twice, run again and `save_as`
the same name once it works; try 3 tells it to leave that item undone and recorded, finish the rest of the task and
ask the owner one specific thing. This lives in the tool's result, not the system prompt, whose realistic budget has no
room (`RECOVERY` already says to fix a failure and go on).

A chat on the agents' computer (D-154) does not get `browser_do`: its recipes are files of the owner's project on
this computer, which those chats never read or write.

A `type` step whose text is the full path of a file the agent may read attaches it to a file field, as `browser_type`
does (the same folder check, `attachableIn`), so a recipe takes the file as a value (`{{image}}`). A file field the
page hides (only a button that opens the system's file picker) does not show in the snapshot and cannot be named yet,
for `browser_type` either.

Not done yet: keys other than Enter.

Docs impact: updated office/browser (recipes, the Chrome bullet, the terminal note) in English and Spanish,
PROMPT_SIZE.md (browser tools), and news.

<a id="d-266"></a>
## D-266 — 2026-11-23 — Agents delete only when asked; heredoc data is not shell words; start_session runs in Auto
*Amended by [D-281](#d-281) (2026-11-27): in Auto a deletion that is plainly the agent's own, or that a small model finds the work asked for, runs without a card.*
*Amended by [D-322](#d-322) (2026-12-18): from Home a session nobody asked for is asked on its own card, whose answer is the confirmation; a kept "always start" never covers a turn that read outside content.*
In Auto an external Claude Code session producing a video in a git worktree of the owner's project stopped four times
on "a high-impact action that needs your OK even in Auto" for ordinary work, and one card expired unanswered. Three
of those commands were high-impact only because `commandRisk`'s static reading (D-097) scanned a heredoc's body as
shell words: a Spanish docstring's "su" counted as `su`, and a Python regex's `\d\d` (backslashes dropped) as `dd`. The
parent agent also asked the owner before starting that session, because `start_session` was `always`.

Now:
- A heredoc's body is its program's data unless a shell reads it (`bash <<EOF`, `cat <<EOF | sh`, `ssh host <<EOF`,
  `sudo`, `eval`, `exec`, `osascript`…): a script for Python or a file written with `cat > f <<EOF` is judged like a
  script file, which was never scanned (`tools/command-heredocs.ts`). A body fed to a shell is still scanned whole.
- The forced `rm` check treats a plain, leading `rg` or `grep` invocation's statically quoted pattern as data, in both
  the raw and normalized scans. In a compound command it omits the pattern only when the rest independently triggers
  deletion approval. Pipelines that could feed commands to a shell and forms the classifier cannot prove keep the
  previous scan. The deletion card uses the same check; it still shows the original command.
- An agent deletes only when the owner asked for it, in the chat or as a standing rule of theirs ("tiene que estar muy
  claro que solo va a borrar cuando se lo pido"). APX cannot read intent, so a forced deletion (`rm -r`/`rm -f`,
  also inside the agent's folder or a script fed to a shell) keeps asking in Auto, as decided on 2026-11-01, and the
  card is about the deletion: it lists each path resolved where the command runs (following its own `cd`s and
  variables; what only the running command knows, as written), the agent's reason in its own words (Claude Code's
  Bash `description`; for APX's agents what they wrote just before the call) and the command
  (`tools/command-deletions.ts`, `owner-words.ts`). A command whose only high-impact part is the deletion gets its own
  grant key, `apx:delete`, offered "only this time" or "for this chat" (D-109) and never for good: the chat's OK
  covers that agent's later deletions there, never `sudo`, a release or anything else that always asks, and for an
  outside session only deletions the folder rule lets it make. Agents are told so in the line they already had for
  git: "Commit, pull, merge, push or delete only if the owner or task asked or a project rule or note says so; else
  ask, saying why." It replaced the old line at one character more, which fills the realistic owner's budget exactly
  (8,250, PROMPT_SIZE.md).
- Git commands that throw away work git would otherwise keep are deletions too (the owner: "Sí, que pregunte"), with
  the same card, listing the branch, worktree, files or stash they lose, and the same `apx:delete` grant:
  `git worktree remove --force`/`-f`, `git branch -D` (and `--delete --force`, `-df`), `git clean` unless a dry run,
  `git reset --hard` (moved here from the destructive list), `git checkout -- paths`, `git checkout .`,
  `git checkout -f`, `git restore` of the working tree (not `--staged` alone), `git switch --discard-changes`/`-f`,
  `git stash drop`/`clear`, `git rm -f` (not `--cached`), `git reflog expire`/`delete` and `git gc --prune=now`. Git's
  own options before the command (`-C dir`) are read through, and a script fed to a shell is read as commands. Still
  ordinary commands, since git refuses them when work would be lost or they keep it: `git worktree remove`,
  `git branch -d`, `git worktree prune`, `git clean -n`, `git reset --soft`/`--mixed`, `git checkout <branch>`,
  `git restore --staged`, `git stash`/`pop`, `git rm` and `git gc`. `git rm` is no longer read as a forced `rm`. So
  the owner's worktree cleanup after a merge (AGENTS.md rule 29: `git worktree remove` and `git branch -d`) runs in
  Auto without a card, and forcing it asks. Gaps left: a project rule or note tells the agent it was asked but does
  not skip the card, and the only standing grant beyond a chat is the agent's rule for `irreversible`, which covers
  every action that always asks; a rule for deletions alone does not exist. `git filter-branch` and
  `git update-ref -d` stay high-impact actions (they rewrite history) and a push that deletes a branch keeps its
  release card (D-208).
- The card is read where the command runs (2026-11-27, the owner: a cleanup that restored three lost files was shown
  as a deletion, in one block of monospace with absolute paths). A git command's paths are resolved in its `-C`
  folder. `git restore`/`git checkout -- paths` count only for the files `git status` says hold edits (`M`/`T` in the
  working tree, and with the index restored, staged `M`/`T`/`A`): files deleted in the working tree come back, so a
  restore of only those, or of a clean tree, asks nothing (`command-git-status.ts`; when git cannot say, every path
  counts). `git worktree remove` and `git branch -d` are listed, as git keeps them when work would be lost, on a card
  another deletion opens. The card carries its parts apart (`deletion`: what goes, one line each with paths relative to
  the project; the reason only when an outside agent gave one, as APX's own agents' reason is their message right
  above the card; the command), and the panel and phone fold the command away ("See command"); `detail` keeps them as
  one text, reason included, for channels.
- `start_session` is `untrusted`: its calls pass the same policy in the caller's mode, and its write policy is never
  more than the caller's, so in Auto it starts without a card unless outside content is in the turn (rule 10: an
  injected page must not launch a session), as a delegation does. Manual asks, Plan refuses.
- An external agent's call the owner declined, or whose card expired, comes back to Claude Code with why ("the owner
  did not answer in time … continue another way, or say what is left"), not the generic "policy does not allow it"
  (`TurnIO.refusal`). The card already resolved as `expired` after its wait and the run went on; this only makes the
  reason readable. ACP's permission answer carries no message.

Known limit: still a static reading, not a sandbox; a script run by Python, Node or a heredoc can do anything its
program can, as before, and the listed paths are what the words say, not a check of the disk.

Docs impact: updated concepts/autonomy and office/code in English and Spanish, PROMPT_SIZE.md.

<a id="d-267"></a>
## D-267 — 2026-11-23 — The super-agent does what the owner asks in Auto, and sets up memory's engine and agents' tools
The owner asked Roby, on Discord, to set up an embedding engine for memory and to let a project agent read quotas; it
could do neither, and every settings change it could make still showed a card in Auto. The owner's rule: the
super-agent can do on request whatever the owner could do in the panel or CLI, and asks only for what is genuinely
harmful; in Auto and Total it does not ask at all except for grave or system-touching actions, and a failed change
must not break what worked. [rules/SUPER_AGENT_POWERS.md](SUPER_AGENT_POWERS.md) audits every owner method against
this.

- **Auto runs the owner's word.** An `apx_settings` or `agent_set` change is now `untrusted`, not `always`: Auto,
  Accept edits and Total run it unless outside content is in the turn; Manual asks. D-140's gate is unchanged (only the
  owner's own word), and so is `card` (D-143, D-203's list). `Setting.asks: "always"` marks what cannot be undone or
  speaks for the owner, which asks in Auto and runs in Total: deleting a task, a routine, a widget or an agent profile
  for good, a widget's memory, cancelling a contact's appointment (it tells them), copying APX's skills into other agent
  apps. Applying or acknowledging a reviewed agent proposal (`if_revision`, `review`) keeps `always`. `hermes.import`
  adds MCP servers, so it keeps `mcp.set`'s `card`.
- **Memory's engine.** `embeddings.local` (a read) and `embeddings.install` join `apx_settings`; install takes only a
  model from APX's library (Ollama itself stays the owner's to install). `services.set` joins too, never with
  `api_key` (refused; the owner types keys in Settings › Services) and with the card in every mode when the change
  would send a saved key to another address or delete it. `memory.set_settings` refuses `mode: semantic` while no
  embedding engine is on.
- **Agents' tools.** `agent_set` takes `tools` (the whole list; `[]` all), checked against `agents.tools` before
  anything is written; the super-agent's own tools are refused there. `grant_tool` grants APX's own tools as well as
  MCP ones (key `apx:<tool>`, the ordinary grant, never the strict one of D-089 or a `card`), only ones the granter
  runs without asking and the target's own `tools:` list allows, and takes grants back with `revoke`.
- **Failure containment.** Every change is validated before it is written: the method's schema and `refuse` (as
  before), a live `services.test` before a service is saved (a service that does not answer is not saved; one that
  needs a key the owner has not typed is saved off), the tool names of a list, the embedding model, an engine before
  semantic search. A method that fails changes nothing, so the previous config keeps working.

Rejected: a new tool for embeddings or grants (footprint ladder, rules/PROMPT_SIZE.md: `apx_settings` methods and
existing tools cost no prompt); letting the agent pass a key as `secret://NAME` for a service (a saved key could be
sent to an address the agent picks: that stays the owner's, as MCP servers' do); `models.set_config`, `voice.set` and
`access.set` (D-060 keeps models and how far agents act the owner's; listed in the audit for the owner to decide).

Docs impact: updated concepts/autonomy, concepts/memory, concepts/agents and office/secretary in English and Spanish,
the apx-agents skill, rules/SUPER_AGENT_POWERS.md and news.

<a id="d-268"></a>
## D-268 — 2026-11-23 — The super-agent sets models, voice, transcription and MCP tools at the owner's word
D-267's audit left six things for the owner to decide, because D-060 kept which model runs the owner's. The owner
said to open them: the super-agent may change them when the owner asks it themselves. This reverses D-060 for
models; how far agents may act (`access.set`, autonomy, rules) stays the owner's.

- **Which models run.** `apx_settings` reaches `models.config` (read), `models.set_config` (the default and the router;
  a router given in part keeps the rest) and `threads.model` (one chat). Before writing, every engine named must be a
  provider that is on and has its key or sign-in (`providers.list`); the method still checks each ref (refProblem). An
  empty router chain is refused: every agent on the router would be left with nothing to fall back on.
- **Voice and transcription.** `voice.status` (read) and `voice.set`: a call model is checked like the router's, a call
  speech or transcription service must exist. `transcription.local` (read) and `transcription.install`, only a model
  from APX's whisper.cpp list (whisper.cpp itself stays the owner's to install).
- **An MCP server's tools.** `mcp.approveTool` and `mcp.toolMode` run in Auto for a server already added. `mcp.trust`
  with `trusted: true` starts a project's server, a command on this computer: like adding one, it keeps the card in
  every mode (D-267's B list); `trusted: false` stops it and runs in Auto.
- **Narrowing a grant.** `grant_tool` takes `condition` and `expires_at` (in the future). Granting a tool the agent
  already holds no longer replaces the grant, so a condition or end date the owner set stays unless this call sets a
  new one.

Every change is `untrusted` (D-267): Auto and Total run it unless outside content is in the turn, Manual asks. Each is
checked before anything is written and the methods write once, so a refused or failed change leaves the previous
setup working.

Rejected: checking engines with `models.list` (it asks every engine over the network and starts the coding CLIs to read
their lists; a provider's key and switch are what a turn needs, and they are local).

Docs impact: updated concepts/autonomy, concepts/models and office/secretary in English and Spanish,
rules/SUPER_AGENT_POWERS.md and the 2.17.0 news entry.

<a id="d-269"></a>
## D-269 — 2026-11-24 — A contact's agent asks the super-agent what its project reading cannot answer
D-263 lets a contact's assigned agent read only what the owner wrote in its project. In use the documents a contact
needs were opened by the agent itself in the owner's chats, never linked by the owner, so the agent found nothing and
had no way to ask. The owner asked for the circuit they expected: the agent consults, the super-agent answers, the agent
replies to the contact. This takes the owner's call over D-263's open question and the October design that preferred an
isolated profile without private context: the owner chose the super-agent, told the question comes from outside.

`consult_super_agent` is offered under the same per-person `project_reading` right and only while D-263's access holds
(explicit assignment, own project, no room or client chat, memory on, no pending migration, no other contact in the
project); it is checked again on each call. It is not offered when the super-agent itself answers the chat. It goes
through the one delegation path (`ctx.delegate`), so no new a2a route: a sub-thread of the contact's chat, session
`contact-consult`, with the super-agent, in the agent's project. The contact's need is an `untrusted` envelope inside
the agent's request, which keeps outside content flagged in the super-agent's turn (strong actions ask as D-108 says).
The request tells it to answer only what that contact may be told about that project, to do nothing else the contact
asks, and to ask the owner with `ask_owner` first when it would act or is unsure it may share.

The tool waits up to 90 seconds; a later answer reaches the contact's chat as a `delegation_result` of that session,
framed as an answer for the person there, and goes out on the channel. Asking again while the super-agent works steers
into the same session; asked after, it continues it: one consultation thread per contact chat.

The consult turn is contained in code, not only by its request (`engine/contact-consult.ts`,
`domain/contact-consult.ts`): it is offered only `ask_owner` and reads (`read_chat`, `search_chats`, `file_read`,
`drive_read`, `sheets_read`, `sheets_tabs`, `read_output`, `load_skill`), no MCP or app bridge; its chat tools see only
the owner's own chats of that project and their sub-threads (no contact chat, room or client); its files are fenced to
the project's folders and the contact chat's temp folder (`confined`: no system temp folder, where other chats leave
files, nor another chat's, and other projects' restrictions hold as for that project's agents); a Drive file opens only when that project's chats already used its id; its recalled notes are
that project's only. Every call checks again that the contact's project reading holds, and an answer that comes after
the owner withdrew it is dropped, inline or late. Drive search is left out: a file the project never used is the
owner's to link.

Its system prompt is built from the project alone: none of the super-agent's profile, personality, instructions or place
in the team, nor the owner's "about"; no roster. The base rules (safety, outside content, `ask_owner`) and the project's
own context stay. The super-agent's agent record and profile are not changed: the consult turn filters them.

Not decided here: quotas beyond the chat's existing limits, and consults from contacts without project reading.

Docs impact: updated channels/overview in English and Spanish and the 2.17.0 project reading news entry.

<a id="d-270"></a>
## D-270 — 2026-11-24 — Agents fix by default, briefs keep the owner's scope, progress has a place from any chat
The owner asked to check or improve something and got diagnoses that stopped there, then had to ask again. Three
shared causes, not one agent's prompt: the base prompt said what a promise is but not what "check this" asks for, so
a review ended at a report; the super-agent's briefs added limits the owner never set ("diagnosis and proposal only,
do not implement"), and a task's brief yielded to the owner only where it asked for more than they said; and an agent
working a task outside its chat (the super-agent on a teammate's result, a session it started) had its progress
comments refused with "progress goes in your plan", a plan it could not write, so it kept retrying or wrote it in the
description, which a running session does not read.

The base prompt's promise line now says: asked to check or fix something, fix and verify unless told to change
nothing; stop only at a rule (naming who unblocks it) or a choice that cannot be inferred. It replaced words of the same
line and of the earlier-work line, so the realistic prompt stays in budget. `delegate` asks for no limit the owner did
not set; the task block follows the owner where a brief asks for more or less than they said. `task_update` takes
`plan` (the task's checklist), and a refused progress comment names that from outside the task's chat; one that
@names an agent of another project says a comment never reaches it and to use delegate or the super-agent, instead of
pointing at a plan. Comments stay as D-202 has them. The `apx-agents` skill lists "diagnosis as the end" among what
to look for when reviewing agents' prompts.

Not changed here: whether an outside engine session started with `start_session` can be steered while it runs, and a
cross-project task @mention reaching another project's agent (privacy boundary; the super-agent reaches it).

Docs impact: updated office/tasks in English and Spanish and rules/PROMPT_SIZE.md.

<a id="d-271"></a>
## D-271 — 2026-11-25 — An agent wears a hat: its role guides, never walls; between the owner's agents, rules and records replace walls
*Amended by [D-322](#d-322) (first in D-312, 2026-12-13): a task a helper opens is a proposal unless the owner's order reached that turn. And 2026-12-19: APX has one agent and a role becomes a hat it puts on, so "Rejected: one super-agent with roles" below no longer holds.*

The owner was close to collapsing the team into one super-agent with roles, because the specialists kept stopping at
walls the super-agent never hit: "an agent can only read its own thread's jobs" while a teammate's gates were running,
"an agent works only on its own project's tasks", reading nothing outside its own project, a widget "not being its
permission". A month of the owner's store (2026-10-26 → 2026-11-25) had 189 + 119 + 72 task comments refused, 88
delegations refused mid-task, 33 `shell_output` and 24 cross-project `task_get` refusals, and 25 folder cards for
writes in the owner's own projects, 98% of cards approved. The "not my permission" for widgets came from no check at
all: D-209's prompt line ("work outside your area goes to that area's agent") and a stale template `tools:` list that
agents installed around 2026-11-14 kept as a hard allowlist.

The model now is Claude's: one capable agent that works for different projects. Its role, area and `tools:` are a hat:
what it is good at, where it usually works, the tools it uses first. Working for the owner it may read any of the
owner's chats, jobs, tasks and project files, and act where the work is, saying where it acted, so "it created this in
another project" is always visible and explained instead of forbidden.

Who counts is decided in one place (`domain/owner-work.ts`): a turn works for the owner when its chat (and the chats
above it) has no contact, room, outside app, Flow bot or contact consult. Every widened check goes through it.

- **Chats** (`canReadChat`): any chat that works for the owner, any project; results from another project say where.
  The narrow rule stays as `canReadOwnScope` for automatic recall, contact project reading and every outsider turn.
  What the owner asked to forget stays hidden in any project's chat read from another.
- **Jobs and outputs**: `shell_output`, `shell_kill`, `read_output`, `stop_session` and `media.transcribe` reach a
  chat the agent can read, naming that chat. Another chat's whole turn stays its own.
- **Tasks**: list, get, create (explicit `project`), update, move, comment and close in any project, with "This task
  is in project X". A self-handoff may go to another project. Data rules stay (a parent in the same project, an
  assignee who works in the task's project, now saying how to fix it); so do "only the owner accepts a proposed task"
  and "an agent cannot move a task higher up".
- **Refusals become routing** (amends D-202, D-270): mid-plan progress is noted on the plan's step; a helper's
  comment is told to be part of its answer; a second comment in a turn joins the first; the task's agent may ask a
  teammate mid-task, recorded on the task. The per-turn executor lock, depth and fan-out caps stay.
- **The hat** (amends D-209): `tools:` is focus — listed tools are sent, the rest are found with `tool_search` under
  the same mode and rules; a caller's list no longer narrows its helper (mode and rules still do). A rule the owner
  set to off, the super-agent's own tools and every outsider tool set stay walls. The prompt says the agent's usual
  area and that a role is never a reason to refuse, and one line tells every agent its reach. Widget tools take a
  `project`. Example roles lost their "never" lines except QA's no-fix while reviewing and the legal disclaimer.
- **Files** (extends D-108): a code thread or worktree session gets the same writable owner projects as other chats
  (kept to its folder only when the owner made it read-only, fenced or a consult); a program writing where it runs in
  an unregistered folder raises the folder card instead of "read-only folder"; the owner's other chats' temp folders
  are readable (not in Manual, not in protected projects); Claude and Codex folder cards offer "Always"; a delegated
  session may work in any of the owner's projects or worktrees.

What stays a wall: contacts and rooms, outside apps, Flow bots and contact consults (D-262, D-263, D-269); APX's own
folder, `.git`, `AGENTS.md`/`.apc` asks and deletions (D-266); projects being moved; the owner's mode (Plan, Manual),
rules set to off, fenced reach and read-only folders; human-only methods; group chats; turn budgets.

Rejected: one super-agent with roles instead of agents (the owner wants separate agents with their own memory, model
and face); a "ask the super-agent when blocked" relay for every wall (one more turn for what the agent may simply do;
the relay stays for what is the super-agent's own: settings, agents, Flows).
- **Outside engines**: Claude Code and other harnesses also write in their own project's folder (before, only the
  owner's other projects were writable without a card); Codex outside code threads writes in the owner's projects in
  Auto, Accept edits and Total through a permission profile that never reads APX's home and keeps `AGENTS.md`, `.apc`
  and Claude settings read-only unless Total; a turn not for the owner keeps only its temp folders. `start_session`
  may open a session in any of the owner's projects not being moved, and says where. An edit to
  `.claude/settings*.json` asks like `AGENTS.md`, since it would let a session widen itself.

Not changed here: memory notes are still written only for the agent's own project.

<a id="d-272"></a>
## D-272 — 2026-11-25 — Owner-approved public blog attribution
The owner asked for a public author identity on every blog post and approved keeping it when the private-data gate flagged it. Rule 17 otherwise remains in force: the gate exempts only four approved literal matches in the exact reviewed author-data file bytes. A content edit invalidates the exception; a detected term then fails. New denylist matches, public path and phone shapes, and commit scans remain active. Without a local denylist, these personal terms are not detected. Updating the exemption requires renewed review, not a blanket allowlist. The published attribution and repository history are public; this exception is not a general privacy audit.

Docs impact: updated GUARDRAILS_PROFILE.md to describe the scoped gate exception.

<a id="d-273"></a>
## D-273 — 2026-11-25 — Workflows: a plan of delegations run by code, with a live card, not a model deciding each hand-off
The owner watched a coding agent run a workflow (a script that fanned five agents out, piped each result through a
check, grouped them in phases, showed each agent's state live with a stop button, and resumed from cached results after
a failure) and asked for it in APX: "just a group of agents, or something better?". What APX had: `delegate` (the
model decides each hand-off, two at once from a chat, answers of one turn delivered together, D-194) and Flows (the
owner's published automations, started by events, D-172/D-181).

| | `delegate` | Flows | Workflows |
|---|---|---|---|
| Who decides the next step | the model, each time | the owner's drawing | the plan the agent wrote, run by code |
| Lifetime | a turn and its results | for good, published by the owner | one piece of work, minutes to hours |
| Fan-out | two at once, the rest queued | none | up to four at once, over up to 24 items |
| Stages | the model reads each answer | a DAG of steps | each item through up to four stages, no barrier |
| Structured output | no | an AI step's text | JSON checked against a schema, one retry |
| Resume after a stop | ask again | a new event | done steps reused, the rest run again |

**Decision: an extension of delegation, not of Flows** (rule 15: extend before adding). Every agent call of a workflow
is a delegation (`delegations.open` in `engine/delegation.ts`, the same function `delegate` uses): the same sub-thread,
the callee's mode, the caller's write ceiling (D-104, D-126), rules and grants, the breaker and each agent's own budget
(D-160), cycle and depth checks (an agent of a workflow asks nobody else, D-074), and D-271's rule for who works for the
owner. Flows stay the owner's published automations: a one-off plan needs no draft, publish card or trigger.

- **The plan** (`workflow` tool, found with `tool_search`, D-233): `items` (0–24) go through `stages` (1–4) in order,
  each item on its own (item 3's check starts as soon as its search ends); a stage names an agent or a worker, a
  `phase` shown on the card, a `task` with `{{item}}`, `{{item.field}}` and `{{previous}}`, an optional JSON `output`
  schema, and `only_if` (a true field of the previous output, else the item stops there: the verify pattern). An
  optional `finish` stage runs once with every item's last output (`{{results}}`): the only barrier. `parallel` (1–4,
  default 3) caps how many agents of the workflow work at once; it is the workflow's own cap beside the chat's two for
  `delegate` (D-202), because the whole plan is visible and stoppable on one card.
- **Durable** (`workflows` table): the plan, each step's state, session, output and error; a step's run that a restart
  resumes keeps reporting to it through its sub-thread. A workflow has a deadline (4 hours) and ends `done`, `failed`
  or `stopped`. Stopping the chat stops its workflows; agents being paused stops a workflow before its next step.
- **Resume** (`workflows.resume`, the card's Resume, or the tool's `resume`): done steps keep their output (the cache);
  failed, canceled and unstarted ones run again. Changing the plan means a new workflow.
- **Live card** (`workflow` part in the asking answer): phases with each agent's state, done/total, Stop while it runs,
  Resume once stopped or failed, the result when done; a row opens that agent's session.
- **The result** reaches the asking agent inside its turn when it ends within `wait_s`, else in a new turn
  (`workflow_result`, the team's words, D-071), as a delegation's does.

Rejected: running an agent-written script (JavaScript) in the core, as the coding agent does (a sandbox and a review
surface for little more than items × stages give); building it on Flows (publishing and triggers are the wrong
lifetime, and Flow steps may not delegate); raising the chat's delegation cap for everyone instead (D-202's reason,
three agents on one task, still holds for model-decided hand-offs).

<a id="d-274"></a>
## D-274 — 2026-11-25 — An engine session an agent opens is the engine's: its name and face, the agent only as who started it
When an agent opened a Claude Code or Codex session (`start_session`), the core already ran it as the engine itself (no
persona, notes, roster or skills: `DIRECT_NOTE`), but the screens did not say so. The session kept the agent in
`agent_ids` and a `parent_id`, so its header read as the agent's delegated chat ("Agent ↔ agent"), the card in the
agent's chat showed the agent's face, notices were titled with the agent's name and the phone named its answers after
the agent. The owner read it as "Roby talking through Claude".

Such a session now reads as the engine everywhere: lists, chat header, answers, the thinking and waiting lines, task
views, notices (core titles them with the engine, `harness/labels.ts`), the side panel of the agent's chat ("Roby →
Claude Code") and the phone. The `subthread` part carries `engine`. The agent shows only as a **Started by** chip that
opens the chat that asked, and the task it sent stays the agent's words (a message with no run). The session is named
after the task's first line; a session the owner opens is "Claude Code · folder", never the raw engine id.

Kept: `agent_ids`, `parent_id` and the run's caller, because the caller's budget, permissions, write ceiling and where
the answer goes ride on them (D-106, D-266); the session stays read-only for the owner like any delegated chat.

Leaks checked: memory never reaches an engine session either way (`memoryEligibleChat`, `canRecallOwnChat`); voice
replies are channel-only; the agent's model could still pick the engine's model when the chat had none (an older
APX could save a CLI as an agent's model), so an engine session now runs only on its chat's model or the engine's
default.

Rejected: a separate "bot" agent per engine (a fake teammate with no memory or rules of its own, and one more place
the caller's limits would have to follow); dropping the agent from the thread (loses budgets and the answer's way back).

<a id="d-275"></a>
## D-275 — 2026-11-25 — A project's APX files live in `.apx/`; `.apc/` is moved there by itself
The owner no longer follows APC (the Agent Project Context standard APX v1 started) under that folder name and wants
a project's APX files under APX's own name: `.apx/`. `AGENTS.md` stays at the root: it is the cross-tool standard
other agents read. Everything that was in `.apc/` (agents, `project.json`, `memory.md`, `skills/`, `mcps.json`,
`organization.json`, browser recipes) now lives in `.apx/`, named once in `apps/core/src/apc/folder.ts` (`APX_DIR`),
skills included: APX never writes into a project's `.agents/`, and only reads the skills another tool keeps in
`.agents/skills/`, listed like other apps' (never merged or overwritten). A first take of this change used `.agent/`;
it never left the owner's machine, so no install has that name and it is not read (the owner's projects were moved
from it by hand). The APC repository calls this layout Agent Project Context v2.

The owner chose the most comfortable path over a prompt: it ships to everyone in 2.17.0 and runs by itself.
- At start (in the project reader's thread, so a folder held by a privacy prompt holds nothing else) and when a
  project is registered, a project that still has `.apc/` is moved: copied aside, every file checked byte-equal,
  renamed to `.apx/` at once (a reindex never sees half of it), then removed from `.apc/`. Safe to run again: equal
  files count as moved; a file `.apx/` holds with other content stops it before anything is removed. Git worktrees
  in `.apc/worktree(s)` are checkouts: never copied, left in place, and `.apc/` goes once they are gone. APX never
  commits; in a repository the move is a diff for the owner.
- The owner is told once per project in the tray (`agent-folder:<project>`): moved, or why not. A first move also
  makes the `agent-folder` news apply, so the super-agent can explain it.
- A project that could not be moved keeps working from `.apc/` (reads and writes, `ownDir`) until a move succeeds, is
  marked `legacy_folder`, shows a Try again card, and is retried at each start; `projects.move_folder` (owner only)
  and `apx doctor --fix` retry it. This is the one place both names are read; it goes with `LEGACY_DIR` once no
  supported install has one (rule 14).
- A folder that holds APX's own home (the user's home folder, where `~/.apx` is APX's data) is never a project: it is
  refused when registered or created, never moved into, and not read at start (`holdsApxHome`).
- v1's import registers its projects like any other, so their `.apc/` moves too: v1, deprecated, stops seeing those
  agents; v1's own home is untouched.

Edits to `.apc/` (outside its worktrees) stay guarded like `.apx/`'s while it exists. The `apc-context` skill APX
copies into Claude Code, Codex, Cursor and `~/.agents` is rewritten for `.apx/` under the same name (without its
"always activate" and "delete .apc/migrate.md" instructions); the copy at each core start overwrites the old one.

Not decided here: renaming the code's own `apc` names (`apps/core/src/apc`, the agent source `apc`).

Docs impact: updated concepts/projects (a section on the move), concepts/agents, start/from-v1, reference/cli,
extend/skills and every page naming the folder, in English and Spanish; news entry `agent-folder` (2.17.0).

<a id="d-276"></a>
## D-276 — 2026-11-26 — Research fills in from the chat, and quiet work shows as small chips
The owner wants APX chat-first: features set themselves up from conversation, settings screens only review and edit,
and the chat shows small chips instead of notices that read like a log. Contextual research had to be configured
up front, every change on an approval card (`discovery.configure`), and turning it on left the time zone and the
report to choose.

- **Adding is low risk; it asks nothing.** `discovery.add` (protocol) takes interests, project ids, official public
  pages and a city or region, and only adds what is new: it keeps what research found, its schedule and its cooldowns,
  since it only widens what research reads in public. The super-agent reaches it as an `apx_settings` method of its
  own (`own`, `confirm: "never"`), without the owner's card or D-140's gate, because the owner's word is checked
  there instead: only a run the owner started (their message, or their answer to a question) adds anything; a page is
  dropped when outside content is in the turn, so a web page cannot steer research to another page. The handler
  refuses every agent but the super-agent and every outside app (no agent named). Turning research on or off, its
  scope and its limits keep `discovery.configure`'s card.
- **Only while research is on.** The method is offered (`Setting.offered`) and the system prompt carries one line
  about it (`RESEARCH` in `engine/context.ts`, 194 characters then, no new tool) only while `discovery.enabled` is true. Off:
  no line, no method, nothing said. `prompt-budget.test.ts` measures the default turn with research on as well.
- **Defaults instead of questions.** While research is off, APX keeps the values it would start with filled in at each
  start (`discoveryState.prefill`): the profile's time zone and the super-agent's one enabled global report, or its
  morning brief (`secretary:day-open`) when it has several. Turning it on fills them again unless that change sets them.
  Projects default to all, limits to the defaults. Research is never turned on for an owner who did not.
- **One offer.** Turning research on has the super-agent offer once, in its home chat, to fill it from what it already
  knows (`news.offer` and the `research-from-chat` entry, recorded under `news_offered`, so a fresh install that knows
  every entry still gets it). The action asks at most one question.
- **Chips.** `remember` and `discovery.add` add a notice part (`memory.saved`, `research.updated`) naming their tool
  call; the chat shows one small line per kind per answer that opens to what was saved or added (`ActionGroup`), and
  the steps they stand for leave the turn's steps. The compaction notice is now one short line, "Chat summarized", with
  no fold; stored ones read the same.

Rejected: a new tool (footprint ladder, rules/PROMPT_SIZE.md: one `apx_settings` method costs only the prompt line);
`discovery.configure` with `asks: "untrusted"` (it discards cached findings and restarts research on every change);
asking the owner on a card when outside content is in the turn (the owner wanted no cards for this; the page is left
out instead).

Docs impact: updated office/contextual-research and office/chat in English and Spanish, rules/SUPER_AGENT_POWERS.md,
rules/PROMPT_SIZE.md and news (`research-from-chat`, 2.17.2).

<a id="d-277"></a>
## D-277 — 2026-11-26 — Every release has its section on the docs' What's new page, or it is not tagged
The docs gained a What's new page (`reference/whats-new.mdx`, English and Spanish) that keeps every release with a
link to where each part is explained. A page like that goes stale the first release someone forgets it, and nothing
in the release path read it.

- **It keeps every release, newest first.** Older releases since v2.11.0 are filled in from their news entries,
  welcome slides and release notes, so the page is a history, not just the latest.
- **`release:check --tag` refuses a release without its section.** `check:since --release v2.x.y` also asks both pages
  for a `## x.y.z` heading; a patch that only fixes says so in one line. It runs only when a tag is cut, not in
  preflight, since a version's section is written when the version is decided.

See [RELEASE.md › What's new page](RELEASE.md#whats-new-page).

Docs impact: updated rules/RELEASE.md; the page itself is apps/docs/src/content/docs/reference/whats-new.mdx and its
Spanish page.

<a id="d-278"></a>
## D-278 — 2026-11-26 — Research tells findings by itself, keeps several places and short interests
The owner tried D-276 on their own install. An interest saved from chat was a whole sentence; the one free-text
place did not say what it was for and held only one; the project list was every project as a checkbox; "search the
web every 2 days" was not understood; and findings only reached them inside a chosen routine ("usual report"), so an
owner with none heard nothing.

- **Delivery** (`delivery`): `automatic` by default. A finding the research model and its independent check both mark
  urgent (`urgency: "now"`: act within a day or two, such as a wrong price on the owner's own site or a breaking
  change in something they use; when unsure, not) is told at once. The rest go together in one short summary on the
  first check after 8:00 in the owner's profile time zone, at most three, once a day. Both are the super-agent's words
  in its home chat, sent on through the same owner-notification path routines use (quiet hours included), with no
  model call of their own. It runs inside research's existing background check (`discovery.check`, D-171), so tests
  drive it with the injected clock. `routine` keeps D-276's behaviour: one finding joins the chosen global super-agent
  routine. There is no "don't tell me": turning research off is how to stop. The migration keeps `routine` for an
  owner who had research on with a report and gives everyone else `automatic`.
- **Places** (`places`): a list of cities or regions (up to ten), each searched for news and events there, instead
  of one `location` appended to every interest. The migration moves a saved `location` into the list.
- **Short interests.** The prompt line and `discovery.add` say 1–4 words; `discovery.add` also cuts what it is given:
  lead-in words ("en particular novedades de", "news about") go, commas split, "A y B" splits when the whole is longer
  than three words ("Ciencia y tecnología" stays), and each term keeps at most five words.
- **Deep research every other day, not a setting.** Projects are still looked at daily; public pages are read in
  depth every two days (`DEEP_EVERY_DAYS`), which keeps web reads and model calls low while news is fresh. The
  screen says so in one line; `deep_every_days` leaves the settings.
- **Projects** are picked in the shared menu with ticks (`Menu` `checked`/`keepOpen`, as MCP availability does) and
  shown under it as chips; "All my projects" stays the default.

The settings migration is one SQL step (rule 14); nothing reads `location` or `deep_every_days` afterwards.

Docs impact: updated office/contextual-research in English and Spanish, rules/PROMPT_SIZE.md, news texts
(`contextual-research`, `research-from-chat`).

<a id="d-279"></a>
## D-279 — 2026-11-26 — Open by default: new agents in Auto, a new super-agent on Total, new MCP servers allow every tool
The owner wants APX to start open, like a chat assistant: they go to Settings to restrict, not to unlock. Nothing they
already have changes; only what is new gets these defaults.

- **Agents.** An agent made with no mode (panel, `apx agents`, a template, `agent_set`, an import) stores none and
  works in its project's mode, Auto by default (D-106); a project the owner set stricter keeps its agents so.
  `agent_set` has no mode field (D-060), and the `apx-agents` skill tells agents never to ask for a stricter one on their
  own. A fresh install's super-agent is made on Total (`superAgentAutonomy` in the core's config, set by `seed`): it
  runs what the owner asks without cards, while D-267's `card` changes and D-106's always-asking calls still ask. An
  install that already has its super-agent keeps its mode; v1's import still brings v1's. Test cores leave it unset,
  so tests keep starting from Auto.
- **MCP servers** (amends D-109's "MCP tools that act still ask" and D-219 for new servers). A server new to the owner
  gets D-219's "allow all" grant when it first appears: added with `mcp.set` (panel, `apx mcps add`, the super-agent's
  card), written into a project's file by the owner, a project's file approved with `mcp.trust` for the first time
  (that approval itself is unchanged: someone else's command still waits for the owner), an integration connected, or
  an extension turned on for the first time. A mark per server (`mcp_opened:<server>`) makes it once: an owner who then
  sets "ask" or picks tools is never undone by a restart or turning the extension off and on. The owner's own change
  to a server that allowed all (its command, an extension's settings or update, connecting again, a project file they
  approve again after it changed) keeps "allow all" for the new definition instead of dropping to "ask"; one set to ask
  stays asking. Servers saved before this have no mark and are never opened. Removing a server clears its mark.
- **Outside content still asks** (rule 10). The grant the default gives is marked (`by_default` on the grant, set by
  `openNew` with `byDefault`), and `approvals.allows(…, ownersOnly)` skips it. The executor passes that while outside
  content is in the turn (the turn's own flag, not the card's reason, so Manual is covered too): a page, a contact's
  message, another agent or an MCP tool's own answer can then not drive a new server's tool that acts, such as
  sending mail or a message as the owner, without the owner's card. With no outside content it runs unasked, as
  above. A pending card is never released by a default grant (`inputs.ts`). The owner's own "allow all"
  (`mcp.toolMode`, the panel) or a tool allowed one by one replaces the mark and covers both, as before; an edit keeps
  whoever allowed it. Total is unchanged (D-047). `mcp.list` says which servers are allowed only by default.
- **The super-agent reviews them.** `apx_settings` `mcp.list` now also lists each server's tools as allowed or asking
  first, from what it listed last (`mcp_tools_seen`, D-219), without starting it. `mcp.toolMode` takes `ask: [tools]`
  with `mode: "all"`: those ask first and every other tool listed now is allowed one by one (D-219's "Some": tools the
  server adds later ask). Like D-268's MCP changes, it runs in Auto at the owner's word unless outside content is in
  the turn; a server's approval (`mcp.trust`) keeps its card.

Kept on purpose: the four super-agent tools (`agent_set`, `apx_settings`, `apx_flow`, `task_tidy`, D-060, D-138,
D-184, D-202, walls under D-271) stay out of project agents' turns; a check of every other tool found no difference
by kind except reach that D-271, D-269 and D-276 decide (outsider chats, consults, research). "Ask first" is not a
hard block: an agent can still ask the owner on a card. A tool opened by default that sends as the owner runs
unasked only while no outside content is in the turn.

Rejected: opening servers the owner already had (they chose, or never looked; the news entry offers a review instead);
a per-server "open" flag read by the approval check (D-219 rejected a second place to revoke); setting new agents'
mode explicitly to Auto (a project the owner made stricter would no longer reach them).

Docs impact: updated concepts/autonomy, extend/mcp and reference/whats-new in English and Spanish,
rules/SUPER_AGENT_POWERS.md, the apx-agents and apx-mcps skills, and news (`mcp-open`, 2.17.2).

<a id="d-280"></a>
## D-280 — 2026-11-26 — A turn boundary is not a budget pause; permission changes target an account

A native task turn that reaches its step cap can admit another part in the same task chat when its plan or its
recorded tool results show progress. Novel tool effects alone can bridge one cap per milestone, not an endless
series of edits. It keeps its original end reason for usage and diagnostics, but once the next part actually starts,
the previous part records that start instead of asking the owner to continue. No automatic restart replays tool calls. Waiting,
cancellation, provider limits, project scope and turn-specific browser consent are unchanged. Non-cap follow-ups still
have a fixed bound (D-162).

The stalled-task guard (D-188) has its own owner thresholds, disabled when both are zero. A completed successful test
or check is one additional progress checkpoint per plan milestone; starting a job and repeating checks do not count.
The budget is separate and retains its own settings.

MCP permission writes select the shared account or the project credential variant; an explicitly selected variant that
is no longer present cannot fall back to the base server. Only the selected account is changed. “Allowed by default”
remains distinct from the owner's explicit grant (D-279). Browser scripts still require their exact origin and current
document, with temporary consent bounded by its selected tab or turn.

Docs impact: updated office/tasks, extend/mcp and reference/cli in English and Spanish.

<a id="d-281"></a>
## D-281 — 2026-11-27 — Auto weighs a deletion as Claude Code's auto mode does, instead of asking for every one

*Amended by [D-283](#d-283) (2026-11-27): the judge answers other cards a mode gives in Auto, and its record holds every decision.*

D-266 made every forced deletion ask in Auto, since APX cannot read intent. It stopped ordinary work: an agent
removing a canceled CI run's coverage folder and container on the owner's Linux box, and another restoring three lost
files in a worktree before removing it once merged. The owner: APX should manage these decisions itself, as Claude
Code in auto mode does, "sin preguntarme a cada rato". Manual and Total are unchanged.

- Each thing a command deletes is weighed on its own (`tools/deletion-kinds.ts`). It runs without a card when it is
  plainly the agent's own or regenerated: in the chat's temp folder, gone already, inside a build, test or cache
  output folder (`coverage`, `dist`, `build`, `node_modules`…), made since the task (or the run) began (the file and
  everything in it, by creation time; a file system without one counts as the owner's), a container an earlier
  command of the run started, a merged branch (`git branch -D`), or a merged worktree with nothing unsaved
  (`git worktree remove --force`). A restore of files deleted in the working tree was already no deletion.
- It asks when it would lose the owner's work: uncommitted edits, a stash, history, files git does not track
  (`git clean`), an unmerged branch, a worktree with unsaved or unmerged work, a file of the owner's the agent did not
  make, or anything outside the folders of the owner's projects it may change. `sudo`, a release and acting in the
  owner's name never reach this: they keep their own card (D-208).
- What only the task can tell (a command on another machine, a forced `xargs rm -f` or `find -exec rm -f`, a container
  it did not start, a glob that matches nothing yet, `~user`, braces or a variable the line does not set) goes to the
  auxiliary model (`engine/deletion-judge.ts`, purpose `deletion` in the auxiliary calls, 20 s
  deadline). Only the first model of the helper list judges, never a fallback: the list may end in a small local
  model, the weakest judge exactly when a wrong "run" deletes with no card, so the first one failing is a card. It reads the deleting parts, what is known of each, the agent's reason, the task, the owner's recent words
  and the lines of the project's AGENTS.md about deleting or cleaning up, and answers run or ask. No model, a failure,
  the deadline or an unclear answer is a card. With outside content in the turn it still judges, told to answer run
  only on the owner's words, the task or a project rule: command output in the chat's history marks nearly every later
  turn, and skipping the judge there would leave every such deletion on a card.
- Agents are told to delete in a command of their own, in the git line, one character shorter than before
  (PROMPT_SIZE.md). A deletion chained after other work is still weighed on its own, and its card shows only the
  simple commands that delete; the channels' text keeps the whole command.

- A glob (`logs/*`, `*.log`, `[ab]`) is weighed by each file it matches on disk, never as a path that does not exist:
  read literally it would run, and the command would empty the folder. The match is wider than the shell's (hidden
  files, anything from a `[` on, the pattern's own name), so it never weighs less than what goes; past 1000 matches it
  asks. Only forced or recursive deletions are weighed at all (D-266): a plain `rm`, `find -delete` or
  `find -exec rm` without `-f`/`-r` runs as any change.

- Each decision is kept (`auto_deletions`, 90 days) with the command's deleting parts, what goes, run or ask, a fixed
  rule's reasons or the judge's model and words (asked in the owner's language): the step shows it as one line that
  opens, and `auto_deletions.list` feeds Settings › Agents › What Auto deleted. The owner asked to see what Auto
  decided before trusting it; the auxiliary calls kept only tokens.

Known limits: "made since" reads creation time, which a copy renews and a move keeps; containers count as the agent's
only when this run started them by `--name`.

Docs impact: updated concepts/autonomy in English and Spanish and rules/PROMPT_SIZE.md. No news: the owner gets fewer
cards, nothing new to act on.

<a id="d-282"></a>
## D-282 — 2026-11-27 — A card left open stops asking once the chat moves on; the agent asks again below
*Amended by [D-299](#d-299) (2026-12-02): only a turn someone else started withdraws them; one the agent set up itself
leaves them open.*
*Amended by [D-322](#d-322) (2026-12-18): the card that asks before work apart is not one of these: it stays open when the chat moves on.*

D-045 kept an unanswered card answerable for 30 days after its turn ended. When the chat went on without it (the owner
wrote something else, another agent wrote in), the card stayed above the newer messages with live buttons, and the
agent did not know it was still there. The owner: "que la borre siempre que se escribe después y que la vuelva a
mandar".

- When someone moves the chat on (the owner or a contact writes, another agent writes in, the owner answers another card,
  uses a widget or connects what a card offered), the turn of an agent that starts from it withdraws that agent's cards
  still open from turns that already ended: they fold into one line ("Withdrawn"), lose their buttons on channels, and release a task's wait.
- The new turn is told what they asked (a `[withdrawn cards]` block, only when there are some) and to ask again if it
  still needs it, so the new card shows below and the agent does not point to the old one.
- A card does not retire at the end of its own turn: the agent's closing words come right after it, and a late answer
  still wakes it (D-045). A turn waiting on a card, another agent's cards and a resumed turn are left alone.
- Every pending card already has its way out: Deny on a confirmation, Skip on a question, No on a sign-in.

*Amends [D-045](#d-045).*

Docs impact: updated concepts/conversations and concepts/autonomy in English and Spanish.

<a id="d-283"></a>
## D-283 — 2026-11-27 — Auto's judge answers the cards a mode gives, not only deletions
*Amended by [D-294](#d-294) (2026-11-30): `browser_evaluate` goes to the judge in every profile, the shared one included, and in Total too; and by [D-298](#d-298) (2026-12-01): the judge reads the task of an agent's session, and `chat_followup` goes to it.*

In a week the owner got 152 confirmation cards, approved 134, declined 2 and let 14 expire: reading a help page with
outside content in the turn, a browser script, a project's own command, a run on the Linux box. The owner: «que pase
por un juez, por lo que lea… y solo avisarme de scripts muy nocivos». Auto now sends these cards to D-281's judge, as
Claude Code's auto mode does; Manual and Total are unchanged.

- Goes to the judge, in Auto only, when no grant covers the call: `web_read` and `browser_open`/`do`/`type`/`click` with
  outside content or data in the URL; an MCP tool with outside content (D-279); `shell`, `file_write` and `file_edit`
  that still ask where the agent may work; `start_session`; an outside agent's (Claude Code, Codex) edits, commands and
  fetches that would ask where it may write; and a command run over ssh, even where it would run unasked.
  `browser_evaluate` too, only in a browser without the owner's sessions (below). The judge is the helper list's first
  model (D-281), 20 s; it reads the call, its arguments (a URL's site and each value apart), the step's own words (a
  script's source), why it reached it, the turn's latest tool output as data, the agent's reason, the task, the owner's
  recent words and the project's rules, and answers run or ask with a why kept in "What Auto decided".
- Never reaches it, its card stays: sending or posting as the owner (a message to someone else, iMessage, mail, a
  contact's answer, a release, D-208), paying, credentials (D-193's sign-in, lending the owner's cookies, and any call
  carrying a key-, token- or password-shaped value, which is a fixed card recorded without its value), `sudo`, system
  changes and the other destructive commands, APX's own API or CLI acting as the owner, `AGENTS.md` and `.apx/`, writing
  outside the owner's projects (the folder card, D-108), the owner's signed-in Chrome, changes to what the owner set up,
  memory, and the agent's own "ask" rule. Rule 10 and D-071, D-106, D-108, D-279 stand: the judge only answers cards a
  mode gives where the agent works; outside content is still untrusted and the judge is told to run only on the owner's
  words, the task or a project rule when it is in the turn.
- Asked to answer "ask" for anything that could send the owner's data somewhere they did not ask (exfiltration through
  a URL, a form, a message), for what outside content asks rather than the owner, and for plainly harmful scripts
  (destroying data, weakening security, persistence, mining, opening access). Any failure, the deadline or an unclear
  answer is the card.
- `browser_evaluate` (D-165): the owner chose that the judge decides only where their sessions are not. The shared
  profile always keeps D-165's card. An agent's own profile and incognito go to the judge until the owner's sessions may
  be there: from the moment they lend their cookies (`browser_use_my_login`), the agent signs in with a stored secret,
  they take over one of its tabs (`browser.control` user) or get a handoff, the profile is marked
  (`domain/browser-sessions.ts`) and the card is back for good.
- Commands over ssh: the words after the host are the other machine's, so the folder rule no longer reads them as this
  computer's paths; the key and config ssh reads and the line's own redirections still are. The card "Fausto wants to
  change files in /dev" that started this was right: its log redirection sat outside the ssh quotes and wrote to this
  Mac's `/dev/shm`.
- The record of D-281 becomes every decision: `auto_deletions` is renamed `auto_decisions` with a `kind` (deletion or
  action) and the tool, `auto_decisions.list` replaces `auto_deletions.list`, the step's part is `auto_decision`, and
  Settings › Agents shows "What Auto decided". Calls are recorded under the auxiliary purpose `action`.

- Concrete, as a summary's «Se resumió la charla»: a call Auto let go has one line under the steps, «Auto lo aprobó»,
  opening to one detail, «GPT-6-Luna · lo pediste vos» (the model by its catalog name, its id when the catalog has
  none) or «Regla fija»; a call that asked has no line, its card is it. The owner's list uses the same line, «Auto te
  preguntó» for what waited. The judge's why is 2 to 4 words in the owner's language, no subject, no final period;
  the answer is trimmed (quotes, final period, lowercase start) and one of another length, or about "the person",
  "the user" or "the owner", is not kept (the owner: «no fue una persona, fue el agente»).

Known limits: the judge reads what the call and the turn say, not the page the browser will reach; an owner logging in
on an agent's tab without taking it over (the desktop app needs the takeover to type there) would not mark the profile.

*Amends [D-281](#d-281), [D-165](#d-165).*

Docs impact: updated concepts/autonomy in English and Spanish and rules/SUPER_AGENT_POWERS.md.

<a id="d-284"></a>
## D-284 — 2026-11-27 — A paired phone registers as a node with its own token, though its socket carries an Origin

The phone app never became a node: agents never got `phone_location` or `phone_photo`. The core let only a socket
without an Origin register as a node, so that a browser page could not. React Native's Android WebSocket always adds
one (the core's own address) unless the app sends its own, so every attempt was refused and retried in silence. The
operator link passed because that Origin is one of the core's own addresses.

- A node socket with an Origin now passes only when its token is a paired device's whose platform is `android` or
  `ios`, and every capability it asks for is a phone's (`PHONE_CAPS` in the protocol: location, camera). Without an
  Origin nothing changes (terminal, desktop main process).
- A page of the panel is still refused: it has no device token, or the one a browser gets when it pairs (`other`,
  `desktop`). A phone's token cannot lend `browser`, `fs` or `computer`, where requests could carry what the owner keeps
  (a stored secret to fill, a file). What a phone node gets is a request for its position or for a picture the owner
  takes; what it answers is data, never instructions (rule 10).
- Rejected: having the app send an empty or fake Origin. It leans on how OkHttp and Node read an empty header, and a
  phone that looks like a native client on the computer could lend any capability.
- A refused node is now written to the log (`node refused`, with its origin, client and capabilities).

Known limit: the platform is what the device said when it paired. Pairing needs a code from the owner, and the device
shows as a phone in Settings › Devices, where it can be revoked; a client that lied would still reach only the phone's
capabilities.

Docs impact: none. devices/phone (English and Spanish) already describes the phone lending location and camera; this
makes it true.

<a id="d-285"></a>
## D-285 — 2026-11-27 — Wake by voice: the phone listens by loudness, the core checks the name

The owner wanted to ask their super-agent for something hands-free, as with a home assistant: say its name and ask,
with the phone locked or the app closed. An old tablet already did this for another project (loudness detection on the
device, transcription on the server) and proved it. APX takes that approach.

- **The phone detects, the core decides.** The Android app listens in the background with a persistent notification and
  sends only short clips (0.6–2.5 s) when it hears loud speech; nothing is kept. The core transcribes each clip with its
  own transcription engine (APX's voice or whisper.cpp) and checks it against the wake phrases, in `voice.wake
  {data, mime} → {awake, text}`. The check is in the core, not the app (rule 3): phrases are one setting for every device
  (`voice.set` gains `wake_words`; empty means ok, che or hey plus the super-agent's name), and a new phrase needs no new
  app. The desktop may listen too, with a per-computer switch.
- **Native audio on the phone.** It has to run with the app closed, so the capture is a native foreground service, not
  the web view.
- **A quick call.** `calls.start` gains `mode: "call" | "quick"`. A quick request greets with a short "¿Sí?", answers in
  one sentence and hangs up on its own unless it must ask. Any call also ends when the owner says "cortá", "listo, nada
  más", "eso es todo" (or "hang up", "that's all"), or when the voice ends it. `CallStatus` gains `live_device` and
  `live_mode`, and the call's thread records `call {mode, device?}`, so the chat shows "Pedido por voz · desde <phone>"
  and the panel shows a live-call bar with Hang up when the call is on the phone. The call's voice, model and engine stay
  on the core; the phone only carries audio.
- **A ticket opens native sockets.** The `/voice-call` socket accepts clients with no `Origin` header (the native app)
  when they present the single-use ticket from `calls.start`; browsers still have to come from the panel's origins. The
  ticket, not the origin, is the key (D-139's listener is unchanged).
- The phone pops over other apps with the display-over-other-apps permission; some phones' battery optimization may stop
  listening, and the docs say so.
- **Hanging up does not wait on the model.** A small model often forgets the `[[end]]` tag, so a quick request hangs up
  once the voice answered with anything but a question. When the owner asked something ("¿qué tengo hoy?") and a task
  started, it waits up to 25 s for the answer to be said; nobody speaking for 9 s also ends it.
- **The clip is heard in the owner's language.** Whisper cannot tell the language of two words and wrote "che Roby" in
  English; the call's locale is passed. The call word and the name may come glued ("cherobi").
- **The ears stay warm.** The engine unloads after 10 minutes unused, and a cold one takes about 12 s, so the first name
  after a quiet hour would go unanswered: while it listens, the phone sends half a second of silence every 7 minutes.

Rejected:
- An always-on recognizer on the device (Android SpeechRecognizer): it is not continuous and beeps at each restart.
- A third-party wake-word engine: keys, licences and weight in the app, and a fixed phrase instead of the agent's name.
- Streaming all audio to the core: battery, bandwidth and the owner's privacy; loudness detection keeps silence on the
  phone.

*Builds on [D-227](#d-227).*

Docs impact: updated office/calls and devices/phone in English and Spanish, apps/mobile/README.md; news entry voice-wake.

<a id="d-286"></a>
## D-286 — 2026-11-27 — Errands on the way are part of APX, off by default, and learn the owner's places

v1's APK knew when the owner drove (Android Auto, Maps), sent the phone's position to the daemon, and offered a shop
for an errand when one was near, with answers on the car. v2 had the `errand` task kind and nothing behind it. The
owner wants it back, finished: categories that tell a supermarket errand from a stationery one, the best place by every
signal the free sources give, answers on the car, and the places they use remembered as places, not as memory text.

- Native, not an extension: it needs code in the APK (car detection, a location service, the Android Auto screens) and
  tables and methods in the core, which an extension cannot bring. The `car` setting is off by default; until the owner
  turns it on the phone runs no listener or service and the core offers nothing. A core on a server works the same:
  the phone reaches it with its paired key over `/rpc`, without the app open and without the node link.
- An errand gains `place` (closed `ErrandCategory` list, brand, or one fixed point). The agent that writes the errand
  categorises it; a keyword fallback covers errands without one.
- Place search is OpenStreetMap through Overpass by default (keyless, cached 7 days, ODbL); the owner may add a Google
  Places key for open-now, ratings and coverage, stored as a secret, with only place ids kept (Google's terms).
- One offer per position, one-shot per trip and errand (v1's per-place key flooded a town), answers: navigate, add as
  a stop, another place, later, not this trip, no more this trip, done.
- Answers are counted per place (`car_place_prefs`) and rank the owner's places first; the owner can prefer, avoid or
  forget one in the panel.
- Android Auto shows only messaging notifications with reply and mark-as-read, so the offer goes both to the APX car
  app (template screens with every answer) and as a message in an "APX" conversation answered by voice, which is also
  how the owner talks to the super-agent in the car.

Design and v1 lessons: [ERRANDS_ON_THE_WAY.md](ERRANDS_ON_THE_WAY.md).

Docs impact: updated guides for errands on the way and the phone in English and Spanish.

<a id="d-287"></a>
## D-287 — 2026-11-28 — A trip's location stays on until the owner turns it off, not until the network drops

2.18.1 made the phone stop its trip, and latch errands off until a local tap, whenever its privacy check or a
position got no answer within twelve seconds. Tested in a car, a Tailscale reconnect of a few seconds ended the drive's
errands and left the phone's switch off. The owner's rule: in the car, the phone shares its position at the set
interval until they stop it; without a trip, APX asks the phone for its location only when it needs it.

- Only an answer stops a trip: the core says the trip or its consent no longer holds, or the phone's key is refused.
  No answer (offline, unavailable, timeout, internal) keeps the trip; the next check (15 s) or point (30 s) tries
  again, and a first check with no answer reads no coordinates until one comes.
- Turning errands off (on the phone, for every phone in APX, or one phone from APX) and turning trip location off
  still stop the phone at its next answer; a change made while it was offline reaches it when it reconnects.
- Nothing leaves the phone while the core is unreachable, so keeping the trip shares nothing more; the core still
  rejects positions under an old consent revision.

Docs impact: updated — rules/ERRANDS_ON_THE_WAY.md › Privacy, and the privacy reference and errands guide in English
and Spanish.

<a id="d-288"></a>
## D-288 — 2026-11-28 — A device greets from a recording and listens while the voice loads

Waking the voice by name started a call that waited for the voice engine to load (seconds when warm, up to a minute
cold) before its greeting, so the owner heard nothing after saying the name.

- **The core records the greeting ahead.** `services/greetings.ts` keeps one recording per kind of call a device asked
  for, in the current voice, language, engine and owner's first name (`<home>/voice/greetings`). A change in any of
  them records the kinds in use again, in the background; `VoiceStatus.greeting` says `preparing` meanwhile, and the
  settings on the panel and the phone show it. Nothing is recorded until a device asks, so a core whose owner never
  wakes it by voice never loads the voice for this.
- **The words come from the core.** The greeting's line moved from the engine to the core (`greetingLine`) and reaches
  the engine in the call's setup, so the recording and the voice say the same thing.
- **The device plays it, the core keeps what follows.** `voice.greeting` hands the recording to a device as a 24 kHz
  WAV (only the key when it holds the current one). The phone keeps it in its files and refreshes it with its other
  periodic check; on its name it plays it at once and starts the call with `greeted: true`. The engine then does not
  greet again, and the core keeps up to 30 s of the device's audio until the voice is ready, then sends it: the request
  said over the loading is heard. The device does not send what its microphone hears while the greeting plays.
- **Only by name.** A call from a button still greets from the engine as before: the owner is looking at the screen,
  which says the voice is getting ready.

<a id="d-289"></a>
## D-289 — 2026-11-28 — A voice request said by name is a short conversation the core ends

Amends [D-285](#d-285). Tried on a real phone, a quick request hung up right after its first answer, so the owner
could not follow up ("¿cómo están los platos?" … "dale, prendelo"). The owner wants it like a call but short, for quick
things, ending only when they are done, when nobody speaks, or when the voice did not understand.

- **The core ends it, the engine says the last line.** `engine/quick-request.ts` holds the rules as pure functions and
  a small clock on injected timers: `isGoodbye` (Spanish and English: "listo", "gracias", "listo, gracias", "eso es
  todo", "nada más", "cortá", "that's all", "thanks", "hang up"; only closing words and softeners, the agent's name
  allowed, at most eight words), and `isMissed` (the voice saying it did not catch the owner). `calls` feeds the clock
  with what the engine already tells (`ready`, `partial`, `heard`, `saying`, `said`, `turn_end`, asks and their
  results) and sends the engine `{type: "end", reason, text}`; the engine stops, says `text` and hangs up. If it does not
  within 10 s, the core hangs up itself. A call from a button is unchanged.
- **Three endings.** The owner's goodbye: "Dale, chau." Right after the voice asked something, a plain "dale, gracias"
  is a yes; only a clear goodbye ("no, nada más", "eso es todo") ends it. Silence: 9 s with nobody speaking, counted
  from when the voice is up and paused while the owner speaks, the voice thinks or speaks; 25 s while a task asked in
  the call has not answered, so its answer is told (as D-285's wait for questions, now for any task). Confusion: the
  voice saying it did not understand two turns in a row, or the call's model failing, ends with "No te entendí;
  cualquier cosa me volvés a llamar" (the line comes from the core in the call's setup, per accent); the voice may also
  end it itself with that line and `[[end]]`, which the quick prompt asks for.
- **Only the ending changed.** Answers stay one or two short sentences; the engine no longer hangs up after an answer,
  no longer keeps its own silence clock, and leaves a quick request's goodbye to the core.
- **Told apart where calls are listed.** A quick request keeps its "Voice request" name; its row adds a microphone
  instead of the phone and says "Hands-free" ("Manos libres") instead of "Personal". No new channel: it is still a
  call, with the call's thread, voice and model; a channel would split the owner's calls in two places.

Rejected:
- Keeping the goodbye check in the engine (it had one): the core already sees every turn, can test it without a voice,
  and one place decides for every device.
- Ending on a fixed number of turns: the owner decides when they are done.

Docs impact: updated office/calls and devices/phone in English and Spanish; news entry voice-wake-conversation.

<a id="d-290"></a>
## D-290 — 2026-11-28 — The voice's Python packages live in one environment per machine
`uv run --script` keeps a script's environment in uv's cache under a hash of the script's path. Every checkout of the
code (each worktree, each copy of the app) made its own copy of the voice's packages, about 1.3 GB for `engine.py`
and 0.2 GB for `remote.py`, and nothing ever removed them: one Mac had 27 of them and its disk filled up.

- **One environment, under APX's home** (`services/voice-env.ts`): `<home>/voice-env/<script>-<hash>`, where the hash
  is of the script's inline declaration (`# /// script`). uv makes it (`uv venv` with the declared Python, then
  `uv pip install -r <script>`); a marker file written last says it is complete, so one left half made is made
  again. The voice and its download run with `<env>/bin/python <script>`, from whichever checkout. A change of
  declared packages gets a new environment; another core making the same one waits on its lock file.
- **The core that looks after this machine's voice** (`voice.auto`, so no test or scratch core) sweeps at start:
  only APX's own older environments under `<home>/voice-env`, excluding the current ones, those with an active
  installation lock, and those a running process's command line uses. Where processes cannot be listed nothing is
  removed. The shared uv cache is never swept automatically: script names, prompts and matching packages do not
  prove APX ownership. Legacy `uv run --script` environments stay there, even if they appear to match APX's voice.
  Never `uv cache clean`: other projects run from that cache.
- uv still comes from D-236 when the Mac has none.

Rejected: `UV_PROJECT_ENVIRONMENT` (projects only, not scripts); one fixed folder reinstalled in place (a core on
another branch would replace packages under an engine that is running).

Docs impact: updated office/calls in English and Spanish (where the packages live).

<a id="d-291"></a>
## D-291 — 2026-11-28 — Storage: removing old chat files and commands' output by an age the owner picks

Amends [D-185](#d-185). On a full disk the owner's home held 4.6 GB of chat files (10,195, three quarters of them browser
screenshots and tool output no message shows) and 52,000 commands' output files, and **Free up space** offered neither.
The owner wants to free them by age while chats and tasks keep what matters.

- **One choice, two kinds.** Settings › Storage › **Remove old files** takes 30, 90 or 180 days and two ticks: files in
  chats (`media/uploads`, and `media/sent`, which are APX's copies of files an agent sent) and finished commands' output
  (`jobs/<id>.log`). `storage.old` counts what each age frees and what stays, on request only (no periodic work,
  D-171): media rows from the store, and the commands' folder by the same bounded walk as `storage.ts`, which never
  follows a link. `storage.old.clear` is the owner's own (`settings-reach.ts`), with an idempotency key.
- **Messages stay.** A removed file's row goes and every message part that showed it keeps its `media_id`, name and
  type with `removed_at` set; the panel shows its name and "Removed to free up space". Files APX made (images, speech)
  outside those folders are not offered.
- **What stays.** A file a task holds (snapshot or draft), a sticker, a file in a pinned chat, a document a message
  opens, and any file whose id or file name an artifact's HTML, a memory note, or a project's notes, context or
  description quotes. The count shows how many stay and their size. Each removal slice rereads live references
  after its last yield, then removes files and updates messages without yielding again. A task attachment, pin,
  document or quoted reference added after counting therefore protects its file before that slice removes it.
- **Commands.** A running command's output is never removed; a finished one goes by when it ended (its row's
  `ended_at`), an output whose row is gone by its file's time. The job row, and the tool result in the chat, stay.
  **Free up space** no longer removes commands' output after 30 days: it would have made the 30-day choice empty and
  removed output the owner did not choose to; it keeps to what APX rebuilds.
- **Models.** `storage.models.list|delete` lists `models/` with what each file is for (whisper.cpp's `ggml-*.bin`:
  voice transcription) and its size. The model a service uses now is not deleted (`conflict`); another one is, after
  a confirmation that it is downloaded again if chosen. A `.part` download is the installer's. No bulk delete.
- **Never a long block.** Counting and removing run in slices of 400 files (and pages of 1,000 commands) with a turn of
  the event loop between them, each removal slice in its own transaction: on a copy of the owner's 2 GB store a warm
  count blocks at most 19 ms. `media(created_at)` is indexed so the news fact and the count read only old rows.

Rejected: keeping removed rows with a `removed_at` column (a migration, and every reader of media would have to skip
them; the part already says it), the age on a timer (D-171), and counting by a walk of `media/uploads` (the rows know
the time and what holds each file; a walk would not).

<a id="d-292"></a>
## D-292 — 2026-11-29 — Extension notices stay on across an approved update and new options or keys

Amends [D-261](#d-261). Notices were tied to the exact package, so every update of hOn turned them off without telling
the owner, and with one Save for options, keys and notices, changing an option did the same. Now:

- An update keeps the saved configuration when it comes from the same source, or is an official update of an official
  extension, and still declares events. The configuration and its pending receipts move to the new generation with
  the same revision, so the source session and its acknowledgments carry over and nothing waiting is lost. They are
  told only while the new version is on (approved); an update that waits for the owner keeps them quiet until then.
  The same holds for going back to the kept version.
- An update from another source, or files changed on disk, still needs notices configured again.
- Changing options or keys keeps notices on with a new revision; pending receipts are cancelled and in-flight results
  discarded, so nothing observed with the old account is told.

Turning the extension off still revokes notices; turning it back on alone still does not resume them.

Docs impact: updated extend/extensions (English and Spanish) and EXTENSION_EVENTS.md.

<a id="d-293"></a>
## D-293 — 2026-11-30 — Starting a car trip off screen requires explicit Android background location

A physical Android Auto check showed that while-in-use location permits a trip started with APX open, but Android
rejects creating its location foreground service after connecting with APX in the background and the phone locked.
An ongoing notification alone does not confer the while-in-use permission at background service creation.

- Declare `ACCESS_BACKGROUND_LOCATION` for Android car mode and report the actual permission independently from
  precise while-in-use location (Android versions before 29 need no separate background grant).
- The car setup checklist explains the purpose and keeps this permission incomplete until granted. Only tapping
  its Allow button and confirming the explanation opens Android's request/settings; Cancel, dismissal, leaving
  the page and a denied request never cause an automatic request or a second settings opening.
- Keep both errands opt-ins, the live core trip-location privacy check, visible foreground-service notification,
  and trip-end/revocation cleanup. Background permission does not itself enable errands, open a microphone,
  start a call, persist a greeting or authorize collecting positions outside an active trip.
- Preserve the foreground fallback when Android refuses startup. Never call a connected car fully configured
  while a required permission is missing.

Rejected: relying on the ongoing notification alone, silently granting background access, or starting a trip by
opening the phone app over whatever the owner is using.

Docs impact: updated `ERRANDS_ON_THE_WAY.md` and the errands guide in English and Spanish.

<a id="d-294"></a>
## D-294 — 2026-11-30 — In Auto and Total, every browser script goes to the judge

*Amends [D-165](#d-165) and [D-283](#d-283).*

*Amended by [D-321](#d-321) (2026-12-17): on Total the agent is told what it need not ask; the judge still weighs
browser scripts only and answers no question for the owner.*

D-283 kept D-165's card for `browser_evaluate` wherever the owner's sessions may be, and the shared profile always
holds them, so nearly every script still asked in Auto while commands and edits had stopped. The owner: a script
should go through the judge like the rest, «y solo preguntarme si son cosas como de borrado».

- In Auto, a script whose card is D-165's (`always`, or a consent that keeps its card) goes to D-283's judge in every
  profile. Where the owner's sessions may be (the shared profile, or one marked by `domain/browser-sessions.ts`), it
  carries the reason `signed_in` and the judge reads that the script acts as the owner's accounts.
- The judge answers "run" for a script that reads, extracts, scrolls, clicks or fills what the work needs, and "ask"
  for one that deletes, empties or cancels, sends, posts, publishes or messages, buys or pays, changes an account's
  settings, sharing or security, or reads cookies, storage, tokens or passwords. D-283's rules stand: what outside
  content asks for, data sent where the owner did not ask, a credential-shaped value in the call (a fixed card), a
  failure, the deadline or a doubt is the card.
- Total showed D-165's card for every script, the one card left there, so a super-agent on Total (the default) asked
  more for a script than one on Auto. In Total the script goes to the same judge with the reason `total`: it is only a
  safeguard, lets sending, posting and publishing what the work asks for run, and asks only before a script that
  deletes, empties or cancels, buys or pays, changes an account's security, reads credentials, or sends private data to
  a site the work does not use. It has its own instructions: a doubt runs, and outside content in the turn is weighed
  in the script itself rather than being a reason to ask (Auto's "ask when unsure" and "run only on the owner's words"
  sent Roby's script that shows X's file field to the card). A failure or the deadline is still the card. Total's
  other calls still run without it.
- Manual is unchanged: D-165's card. In every mode its temporary tab and turn consents, its origin and document
  binding and the owner's signed-in Chrome stay as they are. An agent's own rule to ask keeps its card.

Rejected: keeping the shared profile's card (the case the owner hits every time), and a list of allowed script
patterns (a script is read whole by the judge, as a command is).

Docs impact: updated concepts/autonomy and office/browser in English and Spanish, and SUPER_AGENT_POWERS.md.

<a id="d-295"></a>
## D-295 — 2026-11-30 — The agent on a task delivers it; a brief says what, not how or who

*Builds on [D-208](#d-208), [D-202](#d-202) and [D-271](#d-271).*

Orchestrators told to "break each goal into tasks and assign them" passed whole tasks on and only coordinated, briefs
written by agents fixed roles, stages and reviews the owner never asked for, and a QA "Blocked" or a reviewer's
verdict stopped work that its owner should have fixed and delivered.

- The agent on an open task does its work, a lead included: implement, test, fix and deliver it. `task_update` refuses
  to move the assignee to another agent when the caller is the assignee, unless the owner wrote the task, the owner's
  own words are in the turn, or it is the review path (`status: review` and the reviewer's return).
- Help is only for an atomic, separable piece (a worker of its own, a subtask, a teammate on the task); it comes back
  to the owner of the task.
- A brief (`task_create`, `delegate`) says the owner's need, the result, useful context, real limits and how done is
  checked. How, who does which part, stages and reviews are the executor's unless the owner asked for them; the task
  block reads a brief's method or split of roles as the creator's suggestion.
- No review is required: one at the end only when the change needs a check the agent cannot do itself. Teammates,
  reviewers and QA bring findings and evidence, never permission or a stop. A failing check, a permission card and the
  owner's approval still hold.
- The apx-agents skill flags leads that only orchestrate and briefs that prescribe the way; the product-team example
  follows the rule.

Rejected: forbidding delegation outright (independent research in parallel is a real gain), and blocking every
reassignment (the owner's own words and the review path still move a task).

<a id="d-296"></a>
## D-296 — 2026-11-30 — An artifact gets its own icon through a launcher, not an app shim

Claude desktop gives an artifact a real `.app` with a native app shim, connected through a patched Electron
(`app.startAppShimServer`), so its window gets its own Dock tile. Stock Electron has no such API. The owner wanted an
icon of its own for an app, widget or web page, outside APX.

- APX writes a launcher that opens `apx://app/<id>`: on macOS a `.app` with a shell launcher in `~/Applications/APX
  Apps` (`LSUIElement`, its own ICNS); on Windows a `.lnk` on the desktop and in Start with an `.ico`; on Linux a
  `.desktop` entry. The window shows the artifact's icon on Windows and Linux; on macOS it sits under APX's Dock icon.
- The desktop process writes it, because the entry lives on the desktop's machine, which can differ from the core's.
  No protocol method: no core state changes. The panel draws the face (first letter or emoji on a rounded square) from
  design tokens.
- A name never matches an installed app (`Safari` becomes `Safari (APX)`; a taken one gets ` 2`). Only files APX made
  in its own folders are removed.
- Started from the link, APX shows only the artifact's window.

Initially rejected: patching Electron for app shims (a fork to carry for one Dock tile); a stay-open AppleScript applet
to fake a Dock tile (focus jumps between two apps); adding to the Dock by editing `com.apple.dock` (rewrites the owner's
Dock and restarts it).

Staging follow-up: the owner chose to prototype and then connect real macOS app shims to the existing panel action.
The authenticated native path is capability-gated on the pinned Electron fork; stock builds retain the launcher.
Each shim owns its menu and system identity while sharing one Electron browser/GPU host. Discovery is not authority:
profile selection, panel suppression and window focus require native peer authentication. Installation-scoped keys,
revocable pending generations and a signed loader anchor bind the shim to its installation and exact host build.
Reinstalling explicitly upgrades an existing launcher and rotates its key; failed preparation preserves the prior app.
Ad-hoc local signing is not a distribution, Gatekeeper or notarization guarantee. See
`apps/desktop/native/app-shim/README.md` for build selection and verification boundaries.

Docs impact: updated office/artifacts in English and Spanish.

<a id="d-297"></a>
## D-297 — 2026-12-01 — The chats' temp folders are emptied on the office clock

Every chat gets a temp folder in the system's temp folder (`tools/folders.ts` `scratchDir`), shared with the sub-chats
it delegates to, and nothing removed them: on one install they held 28 GB after four days, mostly agents' copies of a
checkout to build and test in (about 650 MB each) and emulator images.

A background check (`engine/scratch-sweep.ts`, [D-171](#d-171)), upkeep the owner never sets, runs every hour:

- A deleted chat's folder goes at once, on the deletion event. An archived chat's goes whole once nothing in it
  changed for three days: archiving alone removes nothing, since the owner may unarchive it or want a file back.
- In any other chat's folder, each entry nothing changed in for three days goes, as macOS does with its own temp
  folder. "Changed" is the later of the modification and status-change times of anything under it, so a copy that
  kept old times (`cp -a`) counts as new. A walk past 500,000 entries keeps what it was looking at.
- Anything else in the root (no chat is named after it) goes whole by the same age. `mcp/` (the MCP servers' working
  folder) stays.
- Nothing in a folder whose chat, or a sub-chat sharing it, has a queued or running turn or a running command. That is
  checked again right before each removal, which renames the entry away first, so a turn starting during the walk
  never writes into what is being deleted. The scratch root must be a directory, not a link. Before renaming, the
  sweep rechecks the identity of the root and of the chat directory containing the entry. A rename left behind by
  a stop is removed on the next sweep.

Initially rejected: removing by the chat's last activity alone (the folders that filled the disk all belonged to chats
used that week, and Home is used every day), and an owner setting (it is upkeep, like log rotation).

Docs impact: updated reference/troubleshooting and concepts/projects in English and Spanish.

<a id="d-298"></a>
## D-298 — 2026-12-01 — Auto's judge reads the task of an agent's session, and weighs follow-ups

*Amends [D-283](#d-283).*

The owner, in Auto, still got cards for a task they had written: an agent working on the task from its own session (a
loose chat with the task linked, not the task's chat) had its browser steps judged without the task, so with outside
content in the turn the judge saw nothing the owner asked for and answered "ask" («configura backups programados»).
And `chat_followup`, which Total already lets run (D-143), kept Auto's fixed high-impact card.

- For ordinary actions, the judge's task is the one the chat is linked to (`threads.task_id`), else the task whose
  chat it is. Both judges use the same task provenance as the task chat: a teammate's rewrite is not the owner's
  words, and a contact's brief is omitted from the decision context. The deletion judge keeps the prior rules:
  only the task's own chat uses the task as context and its start as a cutoff; a linked work chat still uses the run.
- In Auto, `chat_followup`'s card goes to the judge (reason `needs_ok`); it runs when it checks or continues the work.
  The agent's own rule to ask keeps its card, as for every tool.
- Unchanged: lending the owner's login (`browser_use_my_login`) and the rest of D-283's fixed cards.

Docs impact: updated concepts/autonomy in English and Spanish.

<a id="d-299"></a>
## D-299 — 2026-12-02 — Images and video transcripts are offered directly again
After D-233 put `make_image` and `video_transcript` behind `tool_search`, the owner's agents stopped using them and
wrote scripts instead. The home agent's `make_image` calls fell from 15 a week (week 41) to 0–3, while shell steps that
edited images (PIL, OpenCV, rembg, ImageMagick, downloaded inpainting models) rose 7 → 20 → 33 in weeks 46–48;
`video_transcript` stayed at 1–3 a week while shell yt-dlp and whisper steps reached 69–142. The model saw only the
bare names, `make_image` said only "Draw an image", and script-based image skills always listed in the prompt won.
The "under 1% of turns" measure counted calls, not the need the scripts showed.

- **Direct when they can work**: both left `OWN_GROUPS` (`tools/mcp-bridge.ts`). `make_image` is sent once an image
  service is on (its `when`), `video_transcript` where yt-dlp is installed, as before D-233. Measured on 2026-12-02:
  843 and 633 chars of tools; a fresh install without either sends what it did, and the system prompt is unchanged.
- **Descriptions say the job**: `make_image` draws and edits a photo (cut out, change the background, retouch,
  restyle) with the photo first in `references`; `video_transcript` replaces running yt-dlp or whisper, which only a
  video with no captions still needs.
- **Search reads owners' words**: `rank()` folds accents and also matches a short list of words per tool (Spanish
  among them: "editar imagen", "sacale el fondo", "transcribir video"), read only by the search and never sent.
  *Replaced by [D-305](#d-305): no per-language word lists; the search ranks by meaning.*
- The other tools behind the bridge showed no such fallback in the same weeks: the screen tools ran 40–330 times a
  week with few shell captures beside them, `browser_evaluate` 16–60, and the HTML files written were project work.

Rejected: a prompt line pointing at `make_image` and `video_transcript` (the realistic owner's system prompt has 2 of
8,250 chars left, and it would still cost a search before each call); keeping them hidden with longer group names in
`tool_search` (every turn pays for it, images or not).

Docs impact: updated rules/PROMPT_SIZE.md; none in apps/docs, which do not describe which tools a turn carries.

<a id="d-300"></a>
## D-300 — 2026-12-02 — The home's own leftovers and repeated failures stay bounded
A review of a long-running home found a 31 MB `core.log` that never rotated under launchd, 64,000 command outputs
(580 MB), a 1.9 GB copy kept from a compaction, and the same service or connection failure logged thousands of times.

- **`core.log`** is also rotated while the core runs, by copying it to `core.log.1` and emptying it (a rename would keep
  growing the file the service holds open as stderr; D-084). The size is looked at every 256 KB the core logs.
- **Command outputs** (`jobs/job_*.log`) are a background check (`engine/disk-upkeep.ts`, D-171) every hour: older than
  14 days go, then the oldest until the rest is under 200 MB, never one written in the last 6 hours. Each file stops
  growing at 5 MB (was 20). The owner's cleanup by age (D-291) is unchanged and still reaches what is left.
- **Compaction copies** (`backups/apx-before-compact-*.db`) keep the newest two; other backups are never touched.
- **A failing service** (embeddings, image, voice, transcription) is skipped for 30 s, 2 min, 8 min, then 30 min as
  failures repeat, and a lone embedding service is skipped too (recall already falls back without it), so each call no
  longer pays the full timeout. The same failure, and WhatsApp's "connection closed", reach the log once a minute with
  how many were held back (`log-gate.ts`).

Docs impact: none. User docs already say the log rotates at 20 MB; the rest is internal upkeep.

<a id="d-301"></a>
## D-301 — 2026-12-02 — Follow-ups and open cards survive the agent's own changes and turns

*Amends [D-282](#d-282).*

The owner's home agent dropped the next step of a chore. Two things in the core did it silently. A saved follow-up
(`chat_followup`) was checked against a fingerprint of the whole agent row, so editing the agent's model, prompt or
personality blocked every pending one: 3 of 19 in the owner's store, an explicit «recordame revisar la heladera» among
them, and the only trace was the original receipt changing state far up the chat. And D-282 withdrew the agent's open
cards on any new turn of it, so a follow-up or the next part of a task it set up itself took away the «Listo / Todavía
no» the owner was about to press.

- The fingerprint keeps only what changes what the agent may do: its id, kind, project, harness, autonomy, rules, tools
  and browser profile; the project's id, folder, autonomy, read-only folders, parent and registration; and the chat's
  fields it already had (channel, reply route, project, write policy, folder, flow step, routine autonomy). A new
  model on the same harness, instructions or personality leave a saved follow-up as it was.
- When one is blocked at its time, besides its receipt changing in place, a warning line is added at the bottom of the
  chat (`continuation.notRun`): the request, that it did not run because access changed, and to ask again.
- A follow-up saved before this matches the old whole-row fingerprint and is stamped anew the first time it is checked
  (HISTORY.md#followup-fingerprint). Follow-ups wait at most 7 days, so that path goes in a later release.
- Only a turn started by someone moving the chat on withdraws earlier cards (D-282's list). Self-scheduled turns
  (`continuation`, `task_continue`, `plan_continue`), results arriving (delegations, jobs, workflows, tasks), routines
  and APX's own nudges leave them open.

Docs impact: updated office/routines, concepts/conversations and concepts/autonomy in English and Spanish.

<a id="d-302"></a>
## D-302 — 2026-12-02 — A stray failure costs one event, never the core

An owner on Windows had a turn stuck at work that Stop could not end, a chat that could not be deleted, and then a core
that crash-looped at boot on one unreadable run. A rejected promise nobody handled, or a throw inside a channel's socket
listener, ended the whole process; and boot stopped at the first record it could not read.

- A rejected promise nothing handled is logged with its stack (`process-guards.ts`) and the core keeps serving: every
  turn's state is durable and every turn ends with a terminal state on its own (rule 9), so the rest of the core is
  still sound. Before, Node ended the process.
- An exception nothing caught is still fatal: it is logged, the core closes, and the process exits with 1 so its
  supervisor starts a clean one. Only the log and the orderly close are new.
- A channel event the core cannot take in (Discord sent it oddly, storing it failed) is logged and dropped; the
  connection carries on. A button press or a channel restart that fails is logged.
- Boot runs each phase (fan-outs, waiting inputs, jobs, interrupted runs one by one, workflows, the channels' outbox
  and accounts) on its own: one that fails is logged and the next still runs. A run it cannot close is marked failed.
- Stop also closes runs the store marks at work with no turn behind them, and a turn whose own failure handling
  throws still ends failed, so a chat is never left locked.

Docs impact: none. No setup, command or screen changes; the core log says what was dropped.

<a id="d-303"></a>
## D-303 — 2026-12-02 — A voice that is on but missing its models is told, not downloaded at start

*Amends [D-227](#d-227).*

Opening APX stopped downloading the voice (a cold start of several GB nobody asked for), and `voice.install` with no
`part` became speech only. An owner who had turned the voice on and then changed computer, or cleared the folder,
silently lost spoken replies, voice-note transcription and calls, and the super-agent's way to turn the voice on
brought speech without hearing.

- Start still downloads nothing, as D-227's later change meant. When the owner turned the voice on (`enabled` set)
  and speech or hearing is missing on a machine that can run it, the news entry `voice-models-missing` has the
  super-agent tell them once and install on their yes. A voice never turned on is not announced.
- `voice.install` without a `part`, and `voice.set` with `enabled` (what the super-agent calls, since `voice.install`
  stays the owner's), install whichever of speech and transcription is missing. A `part` installs only it; calls
  prepare themselves when one starts.

Rejected: downloading at start again (the cost the change avoided, on every new machine), and a standing banner (the
Voice and calls page already shows what is missing).

Docs impact: updated office/calls in English and Spanish, and rules/CPU_VOICE_PACKAGES.md.

<a id="d-304"></a>
## D-304 — 2026-12-02 — Before a push, check what changed; the whole run is CI's and the release's

`pnpm preflight` ran every unit test (eleven minutes, the core's one file at a time) and `pnpm verify` added coverage
of every suite and the panel end to end (half an hour), for a change of one file. CI already runs both on every push
to `staging` and every pull request, and publication waits for that run on the tagged commit (rule 28).

- **`pnpm check` before a push**: the gates (seconds), then only the TypeScript projects, unit test files, panel specs
  and budgets the branch's changes reach, read from the import graph (`scripts/affected.ts`,
  [Only what changed](TESTING.md#only-what-changed)).
- **Whole runs stay**: CI on every push and pull request; `pnpm preflight` before pushing a merge of several branches
  into `staging`; `pnpm preflight` and `pnpm verify` on a release candidate;
  `pnpm check --wide` for a broad change. A change to what every check stands on (lockfile, package manifests,
  tsconfig, the check scripts) runs each layer whole on its own.
- **Hubs are not followed by default.** Nearly every core test loads `server.ts` and the engine's test harness; going
  through them made a change to one domain file select 500 of 762 test files. Tests that load the change any other way
  run, and so does a test named after its module or with a `// covers:` line (regression tests that import only the
  harness); the other integration tests behind the hubs run in CI. Type-only imports reach the typecheck, not the
  tests.

Initially rejected: selecting tests from per-test coverage (the coverage run merges counters across processes and
keeps no per-file map; it would need its own collection); keeping `pnpm preflight` before every push with more
shards (still every test, for every change).

Docs impact: updated AGENTS.md, README.md, rules/TESTING.md, rules/GUARDRAILS_PROFILE.md, rules/RELEASE.md.

<a id="d-305"></a>
## D-305 — 2026-12-02 — A note that disagrees with the owner is said and asked about, and a save shows its neighbours

An agent kept a note ("don't chain cycles") that went against what the owner asks every week ("the two usual washes":
prewash, then automatic, scheduled with `chat_followup`), and silently refused. Its notebook also held four notes on
the same subject that partly repeated and partly contradicted each other. Nobody had told agents that what the owner
asks now beats an old note, nor shown them the notes they already had when they saved a new one.

- **On a turn where the owner speaks** (the app, an answer to a question, the owner on their channel) and notes are
  shown, the `[memory]` block ends with one line (`CONFLICT_NOTE` in `engine/recall.ts`, 263 chars): if a note says
  otherwise than the owner asks now, do as asked if allowed, name the note in one line and ask whether it is just this
  time or always; only the owner's own "always" changes it (`remember` with its id), and a note by the owner is theirs
  to edit. It is the agent's own sentence, never a card or chip; a later step that needs an answer asks it normally.
- **It rides with the notes, not the system prompt**, because Codex and ACP agents get only the turn's input, never
  APX's system prompt, and the line must reach every harness. It is part of the memory block, so a stale block is
  removed whole (`memoryHistory`), the line with it. It is not sent with chat fragments alone, on a delegated, routine
  or contact turn, or when there are no notes: nothing to disagree with, or nobody there whose "always" counts.
- **A save shows the closest notes**: `remember` returns, after `saved as …`, up to three notes the agent can see that
  share a distinctive word with the new text (`sharedWords`, the rule delegated recall already used, moved to
  `domain/memories.ts`; "owner" or "project" alone do not count), and asks it to keep one note per fact, keeping what
  the owner said last. Its description says to pass the id to correct, extend or reverse a note.
- **Untrusted content decides nothing.** In a turn with outside content the save shows no neighbours, and the line
  speaks only of the owner's own "always": a page, a contact or another agent never turns a one-off into a rule.

Rejected: a mechanical contradiction check (needs a model call per turn for a rare case), and an extra line in the
system prompt (no room in the realistic owner's budget, and Codex and ACP would never see it).

Docs impact: updated concepts/memory in English and Spanish, rules/PROMPT_SIZE.md.

<a id="d-306"></a>
## D-306 — 2026-12-02 — Old turns compact after a week, and received files nothing uses age out by themselves

*Amends [D-200](#d-200) and [D-291](#d-291).*

The owner's home reached 13 GB: `media/uploads` 6 GB (14,349 files, 11,484 of them shown by no message) and
`model_log` 1.2 GB, 823 MB of it in rows of runs that had only lost their duplicate outputs (609 MB younger than 14
days). Both only shrank when the owner pressed a button or waited two weeks.

- **Compaction starts 7 days after a run ended** (`RETENTION.keepDays`, was 14). Nothing else about D-200 changes: a
  run is stubbed only with `2 × FULL_OUTPUT_RUNS` groups after it and loses its reasoning only behind a view four
  budgets wide, so what any chat sends next stays byte for byte the same. Rewinding or forking a chat to more than a
  week and four turns back gives the model the stub. A chat with a follow-up waiting (`chat_continuations` pending or
  admitted) is now left alone like one with a turn running.
- **`viewBudgets` stays 4.** It is not what keeps old rows whole: on the owner's store the 226 MB of rows past 14 days
  still at level 1 sit in short chats (delegations, routine runs) with fewer than four turns after them, which
  `stubAfterTurns` protects so a continued delegation reads its newest turns whole. The rows it does hold back at level
  2 keep only their encrypted reasoning (about 50 MB there); lowering it would shave that while letting a view widened
  by forgotten notes read rows without reasoning.
- **Received files age out by themselves.** A background check (`upload-ageing` in `storage-old.ts`, D-171) runs once
  a day the same removal as **Remove old files** for 90 days, limited to `media/uploads`: APX's own copies
  (`media/sent`), made images and anything outside that folder are never read for removal. It logs one line with what
  it freed. What holds a file grew for both paths: besides tasks, stickers, pinned chats, documents, artifacts,
  memory and projects, a routine (prompt, commands, action), a flow (action, predicates, drafts, revisions, rows and
  tables), an extension's settings, a running workflow, a message not yet delivered, an artifact's state, and every
  file of a chat with a turn running, a question pending or a follow-up planned. A message in another chat does not
  hold its file (as D-291): it stays and says the file was removed.
- **Offered, and the owner's to turn off.** Settings › Storage shows **Received files nothing uses** above the cleanup
  by age: how much they take (`storage.old` returns `uploads`, counted by the same `files()` selection the check
  removes with), a one-click **Remove** (`storage.uploads.clear`, the owner's, like every storage removal) and **Remove
  them every day** (`storage.uploads.auto`, setting `storage_upload_ageing_off`, on by default). The super-agent turns
  it off or on through `apx_settings`, and the news entry `storage-uploads` has it offer the cleanup and the switch
  where old files are kept.

Rejected: keeping every file a message shows (it would free almost nothing, since nearly every received file is shown
in some chat); a confirmation before the one-click removal (the owner asked for one click; each message keeps saying
what was there).

Docs impact: updated reference/troubleshooting in English and Spanish (one week, the cleaner's new choice, the daily
ageing and its switch, what holds a file) and rules/SUPER_AGENT_POWERS.md.

<a id="d-307"></a>
## D-307 — 2026-12-02 — tool_search ranks by meaning, not by word lists in other languages

*Replaces the word list of [D-299](#d-299).*

D-299 made `tool_search` find `make_image` and `video_transcript` from Spanish words by adding a list of Spanish
synonyms per tool. Code and tool descriptions are English (AGENTS.md rule 21), and a list per language and per tool
never ends; matching another language is a job for translation and for retrieval.

- **No word lists**: `ALSO` is gone from `tools/mcp-bridge.ts`. The descriptions already carry the English words a
  search needs; accent folding stays, since it is not tied to a language.
- **By meaning** (`tools/tool-meaning.ts`): with an embedding engine set (the one notes and skills use), each tool's
  name and description is embedded once, kept in memory per engine by a hash of that text, and the query is embedded
  per search. Tools within 0.15 of the closest in similarity are mixed with the word ranking by reciprocal rank
  (k = 5, words weighing half): meaning leads, shared words lift a tool among the close ones, and a tool matched only
  by a stray word comes after them. A multilingual engine then finds an English description from a Spanish query.
- **Words of two letters** no longer match part of a tool's name: Spanish "el" and "de" had put `channel_list` and
  `video_transcript` first for unrelated queries.
- Checked with bge-m3 over APX's 90 tool descriptions: "editar una foto, quitar el fondo" → `make_image`, "mirar la
  pantalla de la compu" → `screen_snapshot`, "qué tengo programado cada mañana" → `routine_list`, "cuánto me queda
  del plan de Claude" → `plan_usage`; English queries and exact names rank as before. About 20 ms per search once the
  tools are embedded.
- **Never holds the search**: the query waits 1.5 s for its vector and for tools still being embedded; past that, with
  no engine, another engine answering, or an engine failing (skipped for a while, D-300), it ranks by words alone.
- **The cheapest translation**: `tool_search` asks for "English words" (+8 chars of tools): the model writes the query
  and already knows English, so most searches match by words before meaning is needed.

Rejected: keeping per-language lists (they grow with every owner's language and leak non-English text into code);
translating the query with a model call (a round trip on every search, when the model writing it can do it for free).

Docs impact: updated rules/PROMPT_SIZE.md; none in apps/docs, which do not describe how tool_search ranks.

<a id="d-308"></a>
## D-308 — 2026-12-08 — The assigned agent’s main session is where task work happens

*Supersedes the comment workflow in [D-073](#d-073) and [D-202](#d-202); preserves the close report in [D-076](#d-076).
Amended by [D-334](#d-334) (2026-12-23): the main session is the one of the stage at work, not one for the whole task.*

The task board used to carry a second conversation. Progress, requests to teammates and decisions could land there
rather than in the session that actually ran the work. An editable description could also blur what the owner asked
with requirements added by whoever transcribed it.

- **Keep the source distinct**: record literal owner words with message and thread provenance where available. The
  editable goal and summary describe the work but cannot add objectives or override the original request. Explicit
  owner changes in the main session guide subsequent work.
- **One responsible agent and one main session**: continue there, use `ask_owner` for questions and `delegate` for
  focused help. Helpers return their answers to the caller without changing the original task. Reassignment, review
  and native approval controls retain their own paths.
- **Keep the delivery with its closing turn**: `tasks.get` exposes the main session and the close result, using the
  final response when available and the close note otherwise. A later message in that session does not replace it.
- **Preserve the old conversation, not its write surface**: old comments, questions and files stay readable, and
  queued legacy owner input is delivered once. `tasks.comment` and `tasks.tidy` reject writes. The terminal's
  `tasks say` sends an owner message to the main session, not an `@mention` consultation.

Docs impact: updated `office/{tasks,chat,routines}.mdx`, `reference/cli.mdx` and `concepts/autonomy.mdx` under
`apps/docs/src/content/docs/` in English and Spanish, plus `rules/HUMAN_MODEL.md` and `rules/SUPER_AGENT_POWERS.md`.

<a id="d-309"></a>
## D-309 — 2026-12-13 — Agents do the work; handing it on is found when the owner asks
*Merged into [D-322](#d-322): handing work on is found through `tool_search`, no text invites it, and giving a task
to another agent is the same door. [Text as decided](HISTORY.md#merged-d-309).*

<a id="d-310"></a>
## D-310 — 2026-12-13 — A task that waits for the owner is frozen; a stuck pause takes only new results

*Builds on [D-162](#d-162), [D-188](#d-188) and [D-206](#d-206).*

A month of one owner's office (2026-11-13 to 12-13, 3,215 turns in task chats) showed tasks marked as waiting for the
owner still being worked: 130 turns started on 37 such tasks while they waited, none of them by the owner. The stall
check and task continuation already skipped them; what woke them were other agents' messages (57, most from turns no
owner started), helpers' results (53), commands ending (18) and closed subtasks (2). Of 18 tasks the stuck limit
paused, 12 were next woken by something other than the owner, a median of 9 minutes later.

- **One rule, at `admit`** (`engine/task-freeze.ts`): every turn starts there, so the rule holds whatever woke it. A
  task's own chats (not a helper's session under them) are frozen while the task is in "Waiting for you"
  (`taskGroupOf` "blocked": a wait for the owner or their review) or still only proposed. A turn that only asks to go
  on (`stalled_task`, `task_continue`, `plan_continue`, a retry) ends unrun; anything else is created `queued`, held
  on the task (`frozen_runs` in its context), and never started by `kick`.
- **The owner acting thaws it**: their words, comment, answer, go on, a connection, an agent's turn they started, or
  their change to the task. Held turns then run first, in arrival order, so their own turn comes after the results.
  A task whose wait ends otherwise (an agent clears it) lets them run when a turn ends or at boot. Closing or deleting
  the task cancels them.
- **A stuck pause** ([D-188](#d-188)) drops nudges and holds other agents' messages the same way, but still lets a new
  result (a helper, a subtask, a command, a workflow) start one turn: something new happened.

Rejected: a check in each waker (the scattered checks are what let these through); dropping held results (the agent
would redo the work); thawing on any agent's turn (that is the loop this closes).

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-311"></a>
## D-311 — 2026-12-13 — A session the owner asks for is theirs, and the core decides where the owner writes

*Builds on [D-266](#d-266) and [D-274](#d-274).*

*Amended by [D-322](#d-322) (2026-12-18): a session of the owner's needs no engine; words they say while a turn works open one too; its first answer reaches the chat that opened it as a notice, with no turn there.*

The owner asked the super-agent for "a separate session" to work with Codex and got a helper: `start_session` hung the
new chat from the agent's (`parent_id`) and gave it the strictest write of what was asked, the caller's chat and the
project. The caller's chat was read-only, so the owner's session was born read-only, and the panel would not let them
write in it. Separately, which chats the owner may write in was computed by the panel (`a2a` or any parent) and not
at all by the phone, while the core took the owner's words anywhere (against AGENTS.md rule 3).

- **The owner's session**: `start_session` takes `owner: true` when the owner asks for a session to talk in
  themselves; the tool's one line says so. It calls `threads.create` with `for_owner: true`, which the core accepts
  only from a turn the owner asked for in a chat that works for them. The chat has no parent, the project's folder
  (not the caller's) and the project's write, or the one the agent asked if stricter. The opening agent gives it its
  first words (kept as `opened_for_owner` in the chat's context, valid only before its first run) and hears back the
  first answer; after that it is an ordinary owner chat, which `continue_session` does not reach.
- **Helper sessions are unchanged**: without `owner`, the session still hangs from its caller with no more write than
  its chat, for the caller's budget, permissions and the answer's way back.
- **The core decides who writes**: every thread carries `owner_writes` (false in an `a2a` chat, in any chat with a
  parent, and in a consult record). `threads.send` from the owner into one where it is false is refused with a line
  that says where to write; continuing a stopped delegated session (`continue_run`) keeps its own check. The panel and
  the phone show the chat read-only from that field and compute nothing.

Rejected: lifting the read-only rule on every child chat (an agent's helper answers its caller; the owner's words
there would race the caller's); making the owner's mode the default (a helper session the agent hands itself must not
outgrow its chat's write).

Docs impact: updated `office/code.mdx` (English and Spanish) under `apps/docs/src/content/docs/`.

<a id="d-312"></a>
## D-312 — 2026-12-13 — Agents propose tasks; a task's turn reads a light task

*Builds on [D-310](#d-310); revisits [D-187](#d-187)'s task block.*

*Its first half (an agent's task is a proposal unless the owner ordered it, and how one is accepted) is merged into
[D-322](#d-322); what stays here is the task block. [Text as decided](HISTORY.md#merged-d-312).*

Over one owner's last 30 days every turn on a task carried its whole brief, up to 6,000 characters of the owner's
words, a 4,000-character plan, transferred findings and about 2,300 characters of how-to, each repeated in the
chat's history.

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
- **`task_comment` stays gone** (removed with [D-308](#d-308)'s main session): no tool, skill, Flow list or review
  scenario names it for agents; the owner's own comments on a task keep their path in the panel, and stored comments
  stay readable through `tasks.get` and `task_get`.

Rejected: a new "done when" field (the goal already is it, and two fields would drift); dropping the owner's words
from the block (they outrank the brief, D-187: an excerpt stays).

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish, and the `apx`
skill's `tasks say` line in `apps/terminal/skills/apx/SKILL.md`.

<a id="d-313"></a>
## D-313 — 2026-12-13 — An engine session works as the engine does on its own, on the owner's sign-in

*Revisits [D-199](#d-199) for Claude Code and builds on [D-309](#d-309).*

The owner found that in a Claude Code session "Claude's tools fight APX's", and that it was billed by API instead of
their plan. An engine session (Claude Code, Codex, an ACP agent; [D-043](#d-043), [D-274](#d-274)) got a short line of
prompt but all of a default turn's APX tools (25, 15,449 chars: `plan`, `search_chats`, `read_chat`, `task_*`,
`shell`, `file_*`, `web_*`, `tool_search`…), and Claude Code lost its own task list and subagents: two ways of working
in one turn, most of APX's a copy of what the engine already does.

- **One place decides** (`engine/direct-session.ts`, `DIRECT_TOOLS`), per harness. Every engine gets APX's tools it
  has none of: reaching the owner (`ask_owner`, `notify_owner`, `send_file`), their channels (`message_contact`,
  `channel_post`, `channel_list`, `contact_list`, iMessage), what their devices lend (`phone_photo`,
  `phone_location`, the desktop app's browser with their logins) and the notes their agents share (`remember`,
  `recall`). Claude Code also gets `make_image`; Codex has its own image tool. Each still only when the turn offers it
  (memory on, a channel set up, a device connected). Nothing else, and no `tool_search`: a tool not offered is refused
  by name. A one-shot CLI keeps the turn's tools as before.
- **Talking to the owner's other sessions**: `list_sessions` and `continue_session`, in a chat of the owner's own, for
  every engine ([D-362](#d-362)). The core takes the displayed name from the source session's engine, not the words it
  sent or the agent carrying its permissions.
- **Its own checklist and subagents**: Claude Code keeps `Agent` and its task list (`TaskCreate`, `TaskGet`,
  `TaskUpdate`, `TaskList`), asking nothing for them; its subagents' own tools still go through APX's policy. Its
  tasks show as its own steps, not mirrored ([D-199](#d-199) found their ids stateful). `AskUserQuestion` and plan mode
  stay off: `ask_owner` asks with its card. Codex's and ACP agents' checklists still show as APX's plan: the core runs
  `plan` for them (`mirrorsPlan`), but their models are not offered it.
- **A few lines of prompt** (`directPrompt`): APX, who the owner is, the project, their language and what APX's tools
  are for, byte-stable per chat. Claude Code appends them (with the folder's CLAUDE.md, as before); Codex, which got
  none, takes them as `developer_instructions`, beside its own. ACP agents take no system prompt.
- **The owner's sign-in**: Claude Code and Codex prefer an API key in their environment over the login. The harness
  passes the core's environment, so a key there (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`; `OPENAI_API_KEY`,
  `CODEX_API_KEY`) billed every session by API. They are now left out of that engine's process unless
  `APX_ENGINE_API_KEYS` names it (`harness/env.ts`). The other engine's keys stay, for the owner's own commands.

- **No hand-off from a session**: without `delegate` and `task_create` an engine session neither delegates nor moves
  its own work into a task. The self-hand-off guards that existed for outside engines (`engine/task-handoff.ts`: Codex
  refused, a Claude Code permission still pending through `external_grant_run`) could no longer be reached and are
  gone, with their tests (`task-handoff-concurrency.test.ts`, the outside-engine case of `task-handoff.test.ts`, a
  session reading a delegate's result in `result-loop.test.ts`). One guard replaces them: a turn not on APX's own loop
  never transfers execution (`checkSelfHandoff`, tested directly). A task stays the owner's or their agents' to open.

Measured on a fresh install with an owner name and a project (`engine/direct-session.test.ts`, budget 600 and 4,000):
an engine session's APX prompt goes from 151 chars (Claude Code: 151 plus a 161-char plan line; Codex: none) to 466,
and its APX tools from 25 (15,449 chars) to 5 (3,863), for both.

Rejected: an `apx` CLI skill instead of the MCP tools (the turn's cards, policy and run token live in the tool gate);
keeping `tool_search` for the rest (it brought back the whole catalog the engine competes with); telling Claude Code
to use APX's plan as well as its own (two plans, the conflict this removes).

Docs impact: updated `office/code.mdx`, `office/chat.mdx`, `reference/configuration.mdx` and
`reference/troubleshooting.mdx` under `apps/docs/src/content/docs/` in English and Spanish, and `rules/PROMPT_SIZE.md`.

<a id="d-314"></a>
## D-314 — 2026-12-13 — A chat is one continuous session: history by the model's window, blocks sent when they change

*Amends [D-013](#d-013) and [D-200](#d-200); builds on [D-309](#d-309)–[D-312](#d-312).*

The owner's work went around in circles, and a review of a month of their store found the largest remaining cause: the
agent lost what it had just done. The model read about 30k tokens of history (`HISTORY_BUDGET_CHARS = 120_000`, 6% of a
500k window); tool output older than two turns was replaced by a stub; the light helper model (`model_aux`) rewrote a
chat into a summary every 1.7 turns (2,357 summaries in 30 days); each turn stored its `[task]`, `[memory]` and
`[agents]` blocks again (about 10.4k characters for a 349-character message), and any memory change dropped the summary
of every chat. 70% of the owner's turns began by finding their place (`plan`, `search_chats`, `task_get`), while 94% of
the input was already read from the provider's cache: cost was not what limited the history, the constant was.

- **The history budget follows the model** (`engine/history.ts`, `historyBudget`): 40% of the window the provider
  reported for the chat's last call, else the catalog's (`providers/windows.ts`), at 4 characters a token and never
  more than 200k tokens; 120,000 characters, as before, when the window is unknown. The rest of the window is the
  prompt, the tools, the turn's own work and the answer. The model is known before it is picked
  (`chatHistoryBudget`): the one the chat or its agent is set to, else the one that read the chat last, else the
  smallest the router may pick.
- **Nothing in view changes with age.** Tool output stays as it was logged while its turn is in view: the stub after
  two turns is gone (it made the agent run its own reads again, and moved the cached prefix every turn). Only a single
  turn larger than the whole budget has its older output cleared, as before.
- **A chat is summarized near its limit, by its own model** (`engine/upkeep.ts`): once what the model sees since the
  last summary passes 80% of its budget, its last call read 80% of the window, or it holds 80% of the 2,000 log
  entries a view reads (many short turns: older ones would leave unsummarized). The newest quarter of the budget
  stays verbatim (half of a chat that is small in characters, or that the owner asked to summarize). The summary is
  written by the model that read the chat, then the agent's others, then the helper list; never when `model_aux` is
  `off`. It reads up to 400,000 characters of transcript, never more than the chat's own budget (1,500 of each tool result), may be 1,500 words, and each of
  the five fixed sections says what it must keep: decisions with their reason, files changed and the check that proved
  them, what is left in order, what failed, what waits for the owner.
- **A turn's blocks are stored once and sent again when they change** (`engine/block-deltas.ts`), as notes
  ([D-013](#d-013)) and the roster already were. Per agent and chat, the core keeps a hash of each block last sent and
  the model log seq of the turn that carried it; an unchanged block whose turn is still in view is left out. A state
  the turn looked up and that ended (a task, a plan, a pairing request) is said once (`[no longer applies: plan]`),
  since silence now means "unchanged". The clock line and one-event blocks go every turn. The system prompt's line on
  earlier work says so, and to read the chat above before searching for it. Chosen over keeping the blocks out of the stored history and sending them with the newest call: that changes
  the bytes of the previous turn's input on the next turn, so every turn would read its whole previous turn again
  outside the cache (rule 12), and a volatile block after the tool results needs a different order of roles in each
  provider's format.
- **A memory change drops only the summaries resting on it** (`summaryStale`, `engine/memory-projection.ts`). A
  summary keeps the notes (by revision) and chat fragments its turns showed; it is dropped when one of them was
  changed, forgotten or put out of reach, when memory is turned off, or when the owner forgets something said in a
  turn of that chat before the summary. A summary written before this decision keeps no such list and is dropped at
  the first memory change, as before.
- **Work that is no longer above is told from its tool calls** (`engine/work-state.ts`). A turn whose earlier turns
  were summarized or left the view, or whose task has other sessions in the same project, reads one block built by the
  core from those turns' steps: files written, commands run and whether they failed, other tools by count, how the
  last one ended and its last answer. No new tool (rule 15): the facts were already stored. A task's other sessions
  stay out of its task block ([D-312](#d-312)): this block names up to three of them once, when the chat starts. While every earlier turn
  is in view the block is not sent: the history is the warm start. It goes as the team's own words, or as outside data
  when the summarized stretch held any.
- **The store keeps what a view reads** ([D-200](#d-200)). With no stub by age, a run older than seven days is
  compacted (stub, no encrypted reasoning) once it lies behind the chat's summary or further back than two of the
  largest budget; in between it stays whole. Rows an earlier version stubbed stay stubs.

Measured with `scripts/context-continuity-bench.ts` (20 working turns in a task's chat, six tool reads of 4,000
characters each, a model with a 1M window), before → after: summaries 8 → 1 (at turn 18, past 640k characters); the
most history a turn was sent 88,836 characters (3 earlier turns) → 607,469 (all 17 earlier turns, every output whole);
at turn 20, 38,958 (1 earlier turn, 6 tool outputs) → 219,316 (6 earlier turns, 36 tool outputs, a summary of the
rest); what a turn stores besides its message 3,005 characters on average (946 on a quiet turn: the task block again,
and the notes again after each summary) → 568 (77 on a quiet turn: the clock line). The system prompt
grows by 92 characters, 5,976 to 6,068 ([PROMPT_SIZE](PROMPT_SIZE.md)).

Rejected: a fixed larger constant (a 65k-window model would overflow, a 1M one would stay at a fraction); the whole
window (a call must still hold the prompt, the tools and the turn's own work, and every call pays the history again:
the 200k-token cap keeps a long chat's cost bounded for owners who pay by token); a setting for the share (nobody
asked; the cap and the share are constants in one file); summarizing with the helper model when it is set (it is what
lost the decisions and paths); dropping encrypted reasoning from the view to save room (it moves the cached prefix);
a tool for the agent to read its working state (rule 15: the block costs nothing when not needed).

Risks kept in mind: a chat that reaches its budget sends up to 200k tokens per call, most of it from the provider's
cache, which an owner paying by token still pays at the cached rate; a router that picks a model with a smaller window
than the one that read the chat last skips it for that turn (`providers/llm.ts` already refuses a model the chat does
not fit); a store keeps up to one budget per chat whole instead of stubs after two turns.

Docs impact: updated `concepts/conversations.mdx` and `concepts/models.mdx` under `apps/docs/src/content/docs/` in
English and Spanish, and `rules/PROMPT_SIZE.md`.

<a id="d-315"></a>
## D-315 — 2026-12-14 — An owner's plan does not stop half done, and a proposal is said in its chat

*Extends [D-232](#d-232); builds on [D-310](#d-310), [D-312](#d-312) and [D-313](#d-313).*

*Amended by [D-322](#d-322) (2026-12-18): in Home a proposal shows on the card that asks, with Do it here and New task, and the phone draws that card. Elsewhere the card with Accept and Drop stays.*

In one owner's Home chat they wrote that the Mac had restarted and an app that keeps it awake had not come back on.
Their super-agent wrote a three-step plan (check why, open it at login, verify), ran some commands, and ended the turn
with two steps open and an answer that only reported: no question, no next step. Eleven hours later the activity
review read that chat and filed the same work as a proposed task, which reached the owner only as a tray notice. The
owner never saw it in the chat; the work sat. Their words: it should have done it when asked, and a proposal must also
be said in the chat.

- **The owner's turn goes on once** (`engine/plan-continue.ts`). A turn the owner asked for (their message, as on a
  channel, or their answer in a turn they asked: `ownerAsked`) that wrote the chat's plan, completed normally on APX's
  own loop, left steps open, did not end on a question, and leaves nothing to come back (no card waiting, delegation,
  held or queued turn, background command, breaker) gets one `plan_continue` turn with `after: "owner"`. Unlike the
  result case it may have used tools. Its input says to go on as the same conversation and do the next open step; to
  ask in one line when a step needs the owner; when blocked, to say what blocks it and what else it tried or will
  try; and to mark a plan no longer right (348 chars, the turn's input, not the system prompt). The follow-up is not
  an owner turn, so it never chains; the owner writing again is queued first and takes its place. A plan written in
  an earlier turn does not count: an old open checklist would otherwise add a turn to every message. A task's chat
  still goes on through `continueTask`, and a frozen task (D-310) drops the nudge at `admit`.
- **Engine sessions are left out**: Claude Code, Codex and ACP sessions run their own loop to its end and keep their own
  checklist ([D-313](#d-313)); Claude Code's never reaches APX's plan, and a Codex or ACP plan is a mirror of the
  engine's own. A turn cut by the step limit is not continued either ([D-116](#d-116): the owner decides).
- **A proposal shows in its chat**: `task_create` that ends `proposed` adds a `task` part to the agent's message
  (`{task_id, title}`), shown in the panel as a card under the message with **Accept** and **Drop**, then the task's
  state once decided; its title opens the task. The bell notice stays.
- **The activity review says its proposal where the evidence came from**: after it files a proposal, each chat its
  evidence quotes gets one message from that chat's agent (`postAgentWords`, unread) in the owner's language with the
  same card, and a note in that agent's history of what was proposed. It starts no turn.

Rejected: handing an unfinished owner request back to its chat as a turn from the review (hours later the request may
be stale, the review's output is a model's reading of the chat, and D-312 makes work the owner did not order wait for
them; the card's Accept starts it, and the owner's own turn now goes on when it should); continuing engine sessions
(their loop already ran to its end, and a nudge would be a second loop on top of theirs); continuing on any open plan
in the chat (an old checklist would add a turn to every message).

Follow-up: the phone app shows the agent's words but not the card yet; its chat skips parts it does not know.

Docs impact: updated `office/chat.mdx`, `office/tasks.mdx` and `office/secretary.mdx` under
`apps/docs/src/content/docs/` in English and Spanish.

<a id="d-316"></a>
## D-316 — 2026-12-14 — A task put back in the first column is parked

*Amends [D-162](#d-162).*

A task that waited on an upstream package, with nothing for the owner to do, kept being told to go on: five turns
nobody asked for and a stall notice. Its agent had no way to stop without claiming the owner was needed.

- **Parked** (`engine/task-continue.ts` `parked`): an open task whose last column change put it in the board's first
  column (Backlog) after it had been elsewhere gets no next part from `continueTask`, even with its agent still
  assigned. The stall watch already looks only at tasks in progress. The `why` given with the move stays on the
  task's history; `awaits_owner` is not set, so it does not show as waiting for the owner.
- **A task never moved keeps going on**: new tasks start in the first column and their agent's turns continue as
  before. Starting a parked task again is explicit: the owner writes in its chat or assigns it.

Rejected: stopping every task in the first column (new tasks start there); a new "paused" flag (the column already
says it, and the board shows it).

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-317"></a>
## D-317 — 2026-12-17 — A model at its usage limit is asked again within minutes

*Amends [D-195](#d-195).*

The gateway held a model at its usage limit until the reset its provider gave. A plan's weekly limit gives a reset days
away, and the hold lives only in the core's memory: after the owner added credit, every turn on that model still failed
without a request, and only a restart of the core let it answer again.

- **Held for a while, not until the reset.** `providers/llm.ts` passes a held model over for at most `HOLD_MAX_MS`
  (five minutes), or until the provider's reset when that is sooner. The next call after that asks it again: one request,
  which a model still at its limit refuses at once, and it is held again. Five minutes replaces the old ten for a limit
  that gave no reset.
- **The stop still says the provider's reset.** The error a held chain stops with keeps the reset the provider gave, so
  the owner is told when the plan's limit lifts and `engine/provider-limit.ts` resumes a stopped turn at that time, as
  before.

Rejected: probing the provider's usage endpoint before each call (not every provider has one, and it costs a request
anyway); asking a held model again only on the owner's own message (the gateway does not know who started a turn, and
an agent's work after a refill would still wait); a setting for the interval (one more knob for a case a few minutes
covers).

<a id="d-318"></a>
## D-318 — 2026-12-15 — An optional question remains answerable after the turn wait

*Amends [D-045](#d-045).*

The turn's wait for `ask_owner` is not the owner's deadline. A question marked `can_continue` stays answerable for
30 days like a blocking question. After the turn wait it does not keep the chat or task waiting; late answers go
back to the agent under the original task assignment and respect other task waits. A changed assignment or the
chat moving on still invalidates the card under the existing rules. Sign-in requests and approvals are unchanged.
Already closed cards are not reopened. A question that settles is projected with its current state in later model
turns and chat lookups; the historical log itself stays unchanged.

Docs impact: updated `concepts/conversations.mdx` and `concepts/autonomy.mdx` in English and Spanish.

<a id="d-319"></a>
## D-319 — 2026-12-15 — Acceptance chooses a responsible agent or saves a capture

*Amends [D-312](#d-312) and builds on [D-315](#d-315).*

- The proposal records its intent. Work cannot be accepted without a brief and an active assignee who belongs to
  the task's project or can work in it. A capture has no assignee, review or start time: accepting it only saves
  it. For an old unassigned proposal with no recorded intent, saving instead of assigning is an explicit choice.
- Chat cards and the board show the same decision. The API may supply missing work fields as part of acceptance.
  The task's current state is checked in the same transaction as acceptance and assignment. Retrying acceptance
  does not change the accepted task or dispatch work again. Authority comes from a direct owner or verified owner
  words in the agent’s current turn, never from unrestricted board access. Scheduled starts and reviews keep their own rules.
- Rejected: guessing intent from the goal, description or missing assignee; reporting an unassigned proposal as
  having started; and accepting work first, then writing an assignment in a second call.

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-320"></a>
## D-320 — 2026-12-16 — The owner's order reaches whoever carries it on; work apart they did not ask for is offered
*Merged into [D-322](#d-322): the owner's order reaches whoever carries it on, their words mid-turn count, and work
apart they did not ask for is offered. [Text as decided](HISTORY.md#merged-d-320).*

<a id="d-321"></a>
## D-321 — 2026-12-17 — On Total the agent decides what was delegated and asks only what is the owner's

*Amends [D-294](#d-294).*

An owner with agents on Total, labelled «Total: no pregunta nada», and a helper model set still got questions in the
middle of tasks (issue #167). Nothing had regressed: Total skips permission cards and its judge weighs only
`browser_evaluate` (D-294), but an `ask_owner` question is the agent model's own choice, and no mode told it when not
to ask. The label promised more than the product did.

- **The rule.** For Total, the mode's text (`engine/context.ts`, `ASK_RULE_TOTAL`) replaces the shared rule on asking:
  never ask to continue or to confirm; pick reversible technical details and say which; `ask_owner`, in one line, only
  for missing facts, taste or, when the owner did not ask for it, money, speaking as them, deleting, accounts. What
  they asked for outright is done, as Total always did. It is no longer than the rule it replaces, so a fresh
  install's turn (the super-agent starts on Total, D-279) does not grow, and the other modes read what they read
  before.
- **No model answers for the owner.** A question the agent still asks reaches them as it wrote it: nothing is added to
  it and it is not recorded as one of Auto's decisions. Total's judge stays D-294's.
- **The label.** «Total: no pide permisos», "Total: never asks permission"; the agent editor's, a project's and a
  routine's hints say "permission" as well.
- **"Send now" on an open question** closes it and the run is at work again: `inputs.ask` gets the step's signal
  besides the turn's. Before, the card stayed and the run read "waiting for you" while the turn went on. Only APX's
  own loop has a step to stop: Claude Code reads the message mid-turn without one, so its question stays open.

Rejected: a judge that answers `ask_owner` for the owner on Total, built first for this issue. Each review of consent
and stale context narrowed what it might answer until it answered nothing in real use, while every question got a
line added and a record of its own. Whether to ask is the agent's judgment: telling it what was delegated costs no
second model, and an answer the owner did not give is not theirs.

Known limits: it is an instruction, not a gate, so a model may still ask what it could have settled. The rule no
longer says "make the call, APX asks" nor "with the action you propose", for room: Total's mode line names the two
cards left, and `ask_owner` describes its own `action`.

Docs impact: updated `concepts/autonomy.mdx`, `office/routines.mdx` and `office/chat.mdx` under
`apps/docs/src/content/docs/` in English and Spanish, and `rules/PROMPT_SIZE.md`.

<a id="d-322"></a>
## D-322 — 2026-12-18 — One agent does the work, in projects; roles become hats; from Home, work apart is asked on a card

*Amended 2026-12-29: the super-agent can wear the owner's enabled hats in Home chats and global routines. Project
hats stay in their projects. No hat is a worker or grants permissions; the routine keeps the hat id and starts as the
super-agent. Turning the hat off prevents new Home runs with it; chats already wearing it keep it.*

*Amended by [D-365](#d-365) (2026-12-31): Home is a chat like any other, every agent of the base project wears hats, and
whether the owner asked is read by meaning. Where this entry says that work leaves Home by itself, that a word list
decides, or that hats are the super-agent's alone, D-365 is the rule.*

*Merges [D-237](#d-237), [D-238](#d-238), [D-309](#d-309), [D-320](#d-320) and the first half of [D-312](#d-312): this
entry is the whole rule on who does the work, and their text as decided is in [HISTORY](HISTORY.md#merged-decisions).
Amends [D-076](#d-076), [D-208](#d-208), [D-266](#d-266), [D-271](#d-271), [D-282](#d-282), [D-311](#d-311) and
[D-315](#d-315). Rewritten 2026-12-19 with the one-agent model; what is built and what is not is under Status. Amended by
[D-339](#d-339) (2026-12-24): the agent puts on a hat only when the owner asks for one.*

Five decisions in a month tried to stop the super-agent from handing work on: prompt lines (D-237, D-238, D-309),
then code (D-312, D-320). Each patched the one before: D-309 removed D-237's size of work, D-320 reversed what D-312
had rejected, and D-320's offer was a text asking the model for a second call. Measured on one owner's store
(2026-12-06 to 12-18): the tool answered with that text once and no card came of it; no proposal card ever showed in
Home; every one of Home's 38 delegations since 12-14 went to a project's agent with a brief of 400 to 3,700
characters, 23 of them from turns hearing a result; and the check was skipped whenever Home already had a session
open with that agent, which it has with 47. The owner asked their super-agent for "a new session of yours" and got
three refusals and a task chat: no session of the owner's existed without an outside engine, and a task could not
take the work while anything else was running under Home. This entry replaces the five with one rule.

**One agent, projects as the axis**

The month before, on the same store, had about 7,900 turns: 1,859 the owner started, 2,449 asks between agents and
1,292 turns only to hear a result. Agents opened 80 of the 114 open tasks, one task gathered 122 turns, and a
delegated turn cost about twice one of the owner's. The install had 136 agents. [D-271](#d-271) kept separate agents
because the owner wanted their memory, model and face; all three are kept below, without the agents.

- **APX has one agent.** Its system prompt is APX's and kept by APX; an owner does not replace it. The super-agent
  keeps a personality (name, face, tone), never a prompt of the owner's; what the owner prefers is memory. The order
  is the super-agent, its projects, then their sessions and tasks. A session may have no project.
- **A project may give the agent a face**: a name and an avatar shown while it works there. It is presentation only:
  the same agent and prompt, with the project's context (memory, skills, connections, mode).
- **What an agent was becomes a hat.** A hat is a way of working: instructions (from the agent's prompt, role and
  personality), its skills, and a preferred model within the ones the owner pinned. The agent puts one on when the
  work calls for it or the owner asks ("@name", "put on the X hat"), in the same chat, and takes it off at will, like
  a group of skills. Two sessions may wear different hats at once. A hat never calls another hat and changes nothing
  the agent may do (2026-12-23; before, it could only add limits). The super-agent's personality is fixed; in Home it
  can wear the owner's own hats, while a project's hats are for its agent. A hat never changes the core rules: when to
  finish, whom to ask, what is a wall. It is not loaded until worn, and hats are found like skills.
- **Where the rest of an agent goes:**
  - its notes in a project → the project's memory, marked with the hat they came from. A global agent's notes stay
    apart until the owner reviews them, never poured into the owner's global memory;
  - its mode, `tools:` and rules → nobody: the project's agent works with its own. The owner reads who loses a limit
    before switching, and a stricter mode goes on with that agent's routines and open tasks;
  - its routines → the project's, run with the hat on;
  - tasks assigned to it → the project, with the hat shown as who worked;
  - a mention of it → the agent puts that hat on in that chat;
  - its chats → kept and readable, under the project;
  - hand-offs between agents → gone; sessions of the same agent replace them.

  The move is reversible: agents are archived, not deleted, and each move is journaled like an agent's move between
  projects (`domain/agent-migration-*`). One project goes first, behind an option.
- **Memory says what kind of thing it knows.** Declarative (`project`, `reference`, `user`) is what is true.
  Procedural (`procedure`) is steps that worked, which a hat or a skill can carry. A preference is `feedback`. New
  is state: what is true right now (a version waiting for a test). State expires and never becomes a permanent note.
- **Sessions do the work; tasks track it.** A task is what the owner does not want to lose sight of: status, dates,
  review, and one or more sessions linked to it (`thread.task_id`), never copied. Running work needs no task.
- **The same agent in parallel: a main session and its sessions.** A large piece of work ("prepare the next
  version") runs in a main session that splits it ("fix Instagram", "review onboarding", "speed it up") into sessions
  of the same agent, never of another. Each is a real session of the project: listed under the main one with its
  state, its own chat the owner can open and write in, its own context, goal, folder or worktree, tools and budget.
  The main one gets each result with its evidence, not the child's whole context, and does the integration and the
  check itself. A child needs a step and token budget given when it is opened, reports in a fixed form (what it did,
  what it checked, what failed), and opens no sessions of its own unless it has a reason and budget left. Splitting
  protects the main context; it does not by itself spend fewer tokens, so the total is shown.
- **Skills by project.** First, a log of which skills were used in each project and how the work ended. Ranking by
  meaning, project and success comes only once that log has data.

**Who does the work, in every chat**

- **Every agent does the work itself and finishes it.** Another agent, a task or a session only when the owner asks
  (the line all agents read, `systemPrompt` in `engine/context.ts`). The super-agent does it with its own tools,
  memory and browser, which a teammate does not have; what it hands on carries its notes, links and the owner's
  words, and it finishes the request with the result. Several requests with no way given get its pick in a line (a
  plan, or itself). A size of work is never the reason to hand on.
- **What fits this turn is done in it.** A task is opened only when the owner asks for one, or to start or track
  something later; the answer reports results, not board moves. `task_create` opens the same way.
- **Handing on is found, not sent.** `delegate`, `task_create`, the session tools and `workflow` are named in
  `tool_search` (`OWN_GROUPS` in `tools/mcp-bridge.ts`) and called by name, with every check, card and confirmation
  of their own. A turn whose tools are named one by one keeps them direct: the owner's WhatsApp turn has only notes
  and sends (`turn-tools.ts`), so its tool work goes to a worker of its own, the caller itself under a brief, with
  its memory and browser.
- **No other text invites a hand-off.** The secretary profile, the `[agents]` block ("Other agents here and what
  each owns", built once per roster and byte-stable), `search_chats` and `read_chat` with no match, a reviewer's
  return, `plan_continue` and an owner's comment on an unassigned task say nothing of capturing, coordinating or
  delegating as a first move.
- **A helper's result is its caller's to finish.** A `delegation_result(s)` turn finishes the owner's request with
  it, what is left being the caller's, then tells the owner what matters.
- **`task_update` with `assignee` is the same door as `delegate`.** An agent's task goes to another agent only when
  the owner's words (this turn's message, a comment handed on as the turn, or the task's saved request) name that
  agent, or the task is in a project the target works in and the caller does not; otherwise it is refused with "do
  this work here yourself". Putting an agent on an agent's task whose work has not begun starts it, so it also goes
  through `task_create`'s decision (`homeDecision` from Home, `offerFirst` and `ownerOrdered` elsewhere): unasked, the
  task becomes a proposal with its card (`propose` on `tasks.update`, added 2026-12-22). The check is in the tool, which stays direct for status, plans and reviews. Tasks the
  owner made keep [D-295](#d-295)'s path; a hand-off for review and its return are not a transfer.
- **Home's computer line names the shared Linux computer** ([D-154](#d-154)). The owner's own screen and browser
  are not it and are used in Home.

**Whose order it is**

- **An agent's task is a proposal unless the owner ordered it** (`ownerOrdered` in `domain/task-asked.ts`, used by
  `task_create`). It is a normal task when the owner's own words started the turn (their message, or their answer
  in a turn they asked), or the turn runs a routine they set up or a Flow step they built. Any other is `proposed`:
  it starts nothing, and the agent is told to say what it proposed. Work APX starts on a task the owner gave or
  accepted is not their asking for another (`task_assignment` without their message); their comment on the task is.
  The same title proposed again by the same agent while the first waits is not created twice. The contact request
  tool keeps its own path.
- **An order relayed is the owner's** (`ownerOrderRun`). The turn that creates the task, or one up its chain, took
  the owner's words: the turn that delegated to it, the turn whose delegation result it hears, the turn that
  started the background command whose end it hears, and the owner's turn whose plan it goes on with. At most eight
  turns up, each once. Never through an outside app's chat, and never through a task given to an agent: working a
  task is not an order. A chain that starts at a routine, a check, mail or the agent's own idea has no owner's
  words: a helper's task there stays a proposal.
- **Words the owner says while a turn works are theirs** (`input.owner_messages` on the run), as words and never as
  the order that started it: a yes said mid-turn answers a card, and in a turn carrying on their order they are read
  with it (`ownerOrderWords`). In a turn a mail, a check or another agent started, anything they type leaves that
  turn's own work a proposal: a "hello" must not turn a mail's text into the owner's order (`ownerSaid` looks at the
  origin alone; amended 2026-12-22). A session of the owner's ([D-311](#d-311)) follows the same check: a turn they
  started, or their yes to that session's card; never the work APX starts on a task they gave.
- **Accepting** is the board's Accept, the card's answer, or the owner's yes in chat: `task_update accept: true`
  sends `proposed: false`, which `tasks.update` takes from an agent only when the last thing the owner said in that
  turn is a yes, the task's card was already in that chat when they said it, and the task has not changed since
  (`ownerAccepts` in `domain/owner-yes.ts`), never from an outside app's chat. Without that the tool leaves the card
  and accepts nothing; after outside content an accept their words allow still asks, showing what starts.
- **What the owner accepts is the version they read** (added 2026-12-22). A task's card in Home keeps the task's
  `updated_at` when it was offered (`task_updated_at` on `work_offer`), and `tasks.update` from the owner's apps
  accepts only with `proposal_updated_at`. A task changed since answers `proposal_changed`: the card is refreshed and
  the next answer starts it as it is. An agent's accept fills in only what the proposal lacks. Any agent's edit of a
  proposal keeps the strongest mark of what outside content its writers had read (`proposal_from`). The panel warns about a looser mode, not the origin itself. Rejected: refusing agents' edits of a proposal (they complete it as the owner talks). It names who does the work or saves a capture ([D-319](#d-319)), thaws the task
  ([D-310](#d-310)) and starts it.

**Work apart, outside Home**

- **A request for a card is not a request to start** (2026-12-30). In the owner's Home, project or loose chat,
  `start_session` with `propose: true` shows the session card in that chat, even with a saved automatic start. It
  opens no thread, creates no task and never sends the work to another chat before the owner accepts. Repeating the
  same proposal reuses its open card. `task_create` with `propose: true` remains the task equivalent.

- **Offered unless asked** (`offerFirst` in `domain/separate-work.ts`). In a turn carrying on the owner's order,
  the super-agent's `delegate`, `start_session` and `workflow` do not start when the owner's words in that order
  (their message and up to two before it, what they said mid-turn, or their answer) neither ask for work apart
  ("delegalo", "en paralelo", "abrí una tarea", "una sesión aparte", "hand it over", "open a new session"…) nor give
  it to another of their agents ("que lo haga Vera", "ask Vera", "@vera"). The tool explains how to offer a session or a task
  with `propose: true` as above, whose card ([D-315](#d-315)) starts it on Accept. A `task_create` with
  an assignee and no later start in such a turn is a proposal on its own. Asking an agent again whose session is
  open in the chat goes on, and so does a resumed workflow. Routines, Flows, checks and tasks the super-agent was
  given keep their way, and so do other agents: a project's lead hands work to its team.
- **In doubt the words do not ask** (amended 2026-12-22; `domain/owner-intent.ts`, no model call). An ask is an order,
  not a word: "it's an easy task", "yesterday I had a session" and an agent's name in passing are none. One under a
  negation ("no abras otra sesión", "don't hand it off") is none, "hacelo vos" or "do it here" takes an ask back, and
  the last message that says either way decides. An agent counts by its name, never its slug; a name that is also a
  role or an everyday word ("Mobile", "Web", "Max") only as "@name". A miss costs a card.
- **A yes is the whole message** (amended 2026-12-22): a yes word and at most a few that change nothing ("sí,
  arrancala", "yes, with Vera"). With a question, a condition or anything else in it, it is not one: "ok, stop" and
  "dale una mirada a este link" start nothing.

**From Home**

- **Home is the owner's daily chat.** Agenda, office and quick things are done there. A project's work or a large
  job leaves it, and Home neither goes on with it nor waits for it. One line says so, in Home's prompt only.
- **Two ways out, two decisions.** Work goes to a session of the owner's: `start_session` with `owner: true`, with or
  without an engine, with no parent, the owner writing in it and, in a project, the project's folder, write and
  context. "Do it here" in Home also brings that project's memory and skills into Home's turn. A task is made when the
  owner asks for one or the work needs tracking (a date, a delivery), and sessions are linked to it. The owner's words
  choose otherwise. *Built (2026-12-19): from Home, `task_create` and `delegate` for a project's work open the owner's
  session there (`homeTaskWay` in `domain/separate-work.ts`), asked on a session card naming the project when unasked
  and confirmed like `start_session` after outside content; a task stays for one asked in words or one with a date or a
  delivery, a promise, an errand with its place, or a note saved without starting work. "Do it here" on a card naming a
  project adds its notes and skills to the one turn those words start (`project_focus` on the run, kept when that turn
  is tried again or resumed, `engine/project-focus.ts`), never another agent's notes. Only that turn gets them added;
  what it read stays in Home's history, as any turn's input does, until the chat is compacted.* An owner session an
  agent opened in a project (from Home, a card, or `start_session` with `owner: true`) asks before changing files
  while the project's write is "ask" (Manual), whoever works in it, read from the project as it is at each change
  (`ownerSessionWrite` in `tools/policy.ts`), and so does a helper anywhere under it, opened before the change or
  after (amended 2026-12-22); a chat the owner opens themselves follows its agent's mode as before.
- **Asked, it starts; unasked, APX asks on a card.** "Start this in its own session?" or "Start this as a task in
  <project>?", the work's title, and two answers. **New session** or **New task** starts it with the agent's
  brief and no model turn. **Do it here** sends the owner's word to the chat and so wakes a turn there; the agent
  was not waiting, and a call to start the same work apart in that turn is refused. The card is what the tool
  returns, not a second call: the word list above only chooses between starting and asking, so a miss costs a tap.
  An unanswered card stays open when the chat moves on, and the owner's yes in words starts it too: what the
  card showed (its brief, agent, folder and engine), never what the agent's call says by then.
- **"Don't ask again" keeps the answer given with it, per kind** (sessions and tasks apart, for the owner as a
  whole): always start, or always here. The owner sets it back to asking in Settings or by telling the
  super-agent. Always start never covers a turn that read outside content or that follows no order of the owner's
  (mail, checks, routines): there the card still asks ([D-266](#d-266)).
- **A card may come from a turn that read outside content.** The owner's answer is the confirmation; the card shows
  the brief, and the brief reaches the session as content that is not the owner's words. So does one started with no card, when
  asked for in that turn or on a yes in words (`opened_outside` on the new chat, added 2026-12-22).
- **A proposed task's card answers like the others** ([D-315](#d-315)): **Create task**, **Schedule task** with its
  date when it has a start (it waits for it), or **Discard**, with a line saying what will happen. Expand the summary
  to edit the prefilled project, agent, hat (when available), model, mode and dates. On both kinds of card, a hat is
  an id separate from the brief. Only a hat available to the selected agent can start the work, from its first turn.
  Omitting it keeps the proposed hat for that destination; an explicit null removes it. A start or due date on a
  session proposal makes the accepted work a task instead. The one card settles with the task it created; a future
  start waits for the task clock and never opens an immediate session. A task can carry the owner's model and mode (`tasks.update`
  `model_choice`, `mode`, the owner only, never an agent's tool): its turns run on that model over the agent's, and in
  that mode, looser than the agent's own only because the owner chose it, and capped by what its project allows for
  writes when set and on every turn ([D-126](#d-126)). A looser mode holds only while the task is open and as accepted:
  an agent that changes who does it, what it asks or where, or reopens it, drops it, and a closed task's chats keep
  only a stricter one. A scheduled start of an accepted proposal is the owner's order, like Create task. A card from a
  turn that read outside content (web, mail, a contact, an outside app; not the agent's own commands or files) says
  so, and a mode looser than the agent's own gets a warning next to it; the owner may still pick it (rejected: refusing
  looser modes on such cards, which the owner preferred as a warning). The board's Accept all keeps its own review.
- **A task outside a project is made from Home only when the owner asks for one in words**, or for a dated
  reminder or a commitment with nobody assigned. Otherwise it is refused, with what to do instead.
- **`delegate` from Home to a project's agent is the owner's session in that project with that agent**, started or
  asked the same way. A session already open with that agent no longer lets the call through. A worker and a global
  agent are asked as before.
- **A task takes the work from Home whatever else Home has running.** Only what this turn itself started holds it.
- **Home's turn carries no `[agents]` block.** `list_agents` finds them.
- **Delegated sessions and the owner's are told apart**, in the panel and on the phone, and the owner can make a
  delegated one theirs: a new session seeded with what it did, with the delegated one's write and never more
  ([D-126](#d-126)), the delegated one closed with a link to it. It is a new session, not the same one moved: its turns,
  budget and the way its result went belong to its caller. (Added 2026-12-19: `sessions.promote`, owner only, for a
  session working for the owner; a tap never makes it ask less: it keeps its chain's mode when stricter than the agent's
  own, and a write that asks keeps asking; an engine's conversation goes on in the new session, APX's own loop gets the
  seed on its first turn as content from the team, or untrusted when the delegated one read outside content; `delegate`
  and `continue_session` on the old one answer that it moved.)

**What comes back to Home**

- **A notice, and no turn.** When the first turn of a session opened from Home ends, or a task made from Home
  closes, APX posts it in Home as the super-agent's words (`postAgentWords`): a line, the card with the result and
  the way in. It goes on to the owner's chat app and into the super-agent's history, so it knows what happened when
  asked. Nothing in Home waits for the result and nothing starts from it. This holds for an engine session of
  [D-311](#d-311) too, and it means the giver's delivery check ([D-208](#d-208)) does not run for a task made from
  Home: the task's own review is where it is checked.

Unchanged: engine sessions get no hand-off tools ([D-313](#d-313)); a task's turn reads a light task
([D-312](#d-312)); permissions ([D-126](#d-126), [D-266](#d-266)): a session never gets more write than its project
allows, and one the owner asked for in a turn that read outside content still asks first.

No line every agent reads changed; Home's prompt gains one ([PROMPT_SIZE](PROMPT_SIZE.md)).

Measured with the per-day counts of the owner's store (turns asked by agents, results heard in Home, hand-offs from
Home, cards asked, started and done here, sessions of the owner's): pending.

Rejected: the agent's own mode deciding writes in an owner session it opened in a Manual project ([D-126](#d-126):
the project's "ask" is the owner's word on that folder); one more prompt line alone (the data above); refusing every task from Home unless asked, and leaving a
self-assigned one to the model as D-238 did (the owner sees work apart first when they did not ask); `ask_owner` for the offer (it retires when the chat moves on, [D-282](#d-282), and its answer only wakes a
turn); the task card standing in for a session (two different decisions); Accept and Drop on the card (the owner
asked for "do it here" as the other answer); a card the agent waits on (it would hold the chat); a refusal that
points at another tool (a second call the model did not make under D-320); a turn in Home for the result, the full
one of before or one told only to report (a turn can still act); no word back to Home at all (the owner wants to
hear how it went); "don't ask again" that only stops the offer (the card pairs it with either answer); blocking
writes to a project's folder from Home in code (a quick fix or a pull is fair there); copying the super-agent's
notes into every brief by code (it chooses which matter); removing `delegate` or `task_create` (the owner's own
"make it a task" and a worker on WhatsApp need them); a cap on delegations per turn ([D-096](#d-096) already queues
past two; the problem is the first); a time estimate in "fits this turn" (the model cannot measure it before
acting); a model call to judge whether the owner asked (a second call per hand-off, and the words that ask are few
and plain, and one that is missed only brings the card); an argument where the agent quotes the owner's ask (it quoted any request as one); following the chain
through tasks given to agents (a task's agent opening tasks without end); a yes counted for an offer made only in
prose (a "no" reads the same to a pattern: the yes needs an open card to match); giving a session made from a
delegated one the project's write (a tap must not widen a permission); moving a delegated session in place. For the
one-agent model: separate agents with their own prompt, as [D-271](#d-271) kept (the numbers above: more talk between
agents than with the owner); a "brain" that keeps the agent's id with its memory and permissions (agents under
another name: what an agent knew belongs to its project); calling them brains or playbooks (the owner's word, and
D-271's, is hat); pouring every agent's notes into the owner's global memory (a project's notes would show in Home
and in other projects); a main session that hands work to other agents; children hidden as helpers (the owner wants
to see and open each one); a hat that rewrites the core rules; a store of hats before one project has used them. For
a project's work from Home: keeping it a task unless the owner asks for a session (a task is for tracking); the
project's notes in every Home turn after "Do it here" (one project's notes would follow the owner into other talk); its
skills in Home's system prompt for that turn (the prefix stays byte-stable).

Risks kept in mind: the word list misses some ways of asking and other languages, which now costs one tap; a
common word that is also an agent's name lets a hand-off through; outside Home the super-agent's task chats still
hand work on about twice as often as Home did, under the rule of before. Owners attached to their agents (a hat
keeps the name, face and way of working); hats growing back into agents (a hat has no session, memory or turn of its
own); sessions opening sessions without end (budget given at opening, shown in total).

Status (2026-12-19): built: who does the work, whose order it is, work apart outside Home, the cards and "Don't ask
again", notices back to Home, making a delegated session the owner's, and a project's work from Home as the owner's
session there, with the project's context in Home on "Do it here". Not built: the project's context when "Don't ask
again" keeps sessions here (no card is answered, so no project is named); then, in this order, a read-only measure of what memory each view would recall, on a
copy of a store; memory state; a main session with its sessions; the skill log, then ranking.

Status (2026-12-23): built, off by default and per project: hats and the move of one project's agents. No real
project has been moved. Two owner decisions of 2026-12-23 changed what was first built the day before:

- **One agent per project, one of its own.** The owner picks it in the preview, with the head of the team proposed; it
  keeps its id, memory and permissions, and the others become its hats. The super-agent is not that agent: owners want
  it as it is, with a fixed personality.
- **A hat is instructions and skills, nothing else.** The first version held the agent to each hat's mode, tools and
  rules wherever the work went on: a decision per hat for every call, limits owed across chats and turns, approvals
  kept by who asked, files closed so a hat could not free itself. Each review found another path around it, and a
  text the same agent takes off at will was never a wall. Now a turn's permissions are the agent's and the project's,
  as without hats, by the same code. What is lost is said by name before the switch (`limits`), and a stricter mode is
  copied to that agent's routines and open tasks, which already have a mode of their own. A project that needs an agent
  that can only read keeps its agents.

- **A hat is seen.** Each one has a drawing with a color of its own (`HAT_SHAPES` in the protocol, 35 images in
  `packages/ui/src/hats`; 2026-12-24, before that eleven shapes in ten colors), the one that goes with its job
  (`domain/hat-looks.ts`), worked out from all the agents the project ever had, oldest first: no two in a project look
  the same while there are drawings left, and one that comes or goes redraws no other. Where each sits on each face is
  a sum over measured numbers (`hats/art.ts`), shared with the phone. The agent's face wears it in the chat and in lists, on the panel and the phone, also once the hat's
  file is gone (`is_hat` says which can still be put on). The chat's button is there with no hat too, saying so, except
  where the core would refuse one (`no_hats`: an outside app or a Flow's bot speaks there). A hat the agent puts on or
  takes off by itself leaves one line in the chat (`hat.on`, `hat.changed`, `hat.off`) with the drawing it had then; one
  the owner picks leaves none, they just did it.

How it is built:

- **The switch** (`domain/project-hats-plan.ts`, `domain/project-hats-move.ts`): `projects.hats_preview` counts what
  changes and what blocks it for the agent asked or proposed, `projects.hats_apply` takes that agent and the preview's
  id and revision, `projects.hats_restore` undoes it. Each is one transaction with its journal in `meta`, so a cut
  leaves nothing half done and no recovery step is needed; the same id answers the same. `projects.hats` holds the id
  of the one agent; the others stay in their table (`agents.archived = 3`) under their ids, so routines, mentions and
  the history of who worked still point at them, out of every list of agents. Their files stay in `.apx/agents/`.
  Restoring puts back each row that still is as the switch left it and leaves the rest, counted in `kept`; it waits
  while any chat it gives back is at work, and takes the hats off what was made meanwhile.
- **Its name** (`domain/hat-names.ts`, added 2026-12-23): a hat is called by its agent's role (`hat_name`), and two alike
  in a project add whose each was. `name` stays the agent's own: the chats it spoke in show it, and it still finds the
  hat. **Its page**: a project with one agent shows that agent and its hats, without chart, areas or import.
- **All projects at once** (`engine/hats-switch.ts`, added 2026-12-23): `projects.hats_all` lists every project with
  several agents and who would stay, `projects.hats_start` takes that list once. First a checked copy of the store goes
  to `backups/`, written by a thread of its own (a big one takes minutes and the core keeps answering); without room for
  it nothing starts. Then each project is its own `hats_apply`, one at a time: one that fails stays whole as it was and
  the next go on, one with work under way waits for it. The list and how each ended are in `meta` (`hats-switch`),
  written in the transaction that switches the project, so a core that stops goes on with the ones left.
- **The owner is asked once** (`projects.hats_switch`, added 2026-12-23): with `APX_ONE_AGENT=on` (off until the owner
  releases it) the panel and the phone show a question that is answered, not closed: who stays in each project, what is
  lost by name, and the start. `hatsStep` in the protocol says which of the three screens every device shows, and
  `projects.hats_seen` ends it for all. A project the owner undid or that failed is not asked about again; one with a
  single agent works with one from then on, so an agent added to it is a hat. One switched under the older rule for
  chats is renewed after the copy: they become read-only in their agent's voice, from the journal. Undoing lasts 30
  days (`until` in the journal).
- **Their instructions lose the old team** (`engine/hat-words.ts`, added 2026-12-23): once that switch ends, each agent
  that was in a team is read once by the owner's own models. The text is split into numbered sentences and the model
  answers with numbers, so it cannot write. What may go is decided in code (`domain/hat-words.ts`), since a light model
  picked whole texts that named nobody: a sentence needs a teammate's name or a word for a team, and one with a limit, a
  request for permission, a figure, a link or code has no number. Only where the cuts fall is kept, in `meta`, with the
  hash of the text; the file is never written, an edited text counts whole, and the owner can keep the original. An
  agent that answers people outside as itself, and any agent after an undo, uses its whole text.
- **Putting it on** (`engine/hats.ts`): for the chat, and until it is changed or taken off: the agent with `load_skill
  hat:<name>` or `hat:none`, the owner with "@name" in their own words (the agent's own name takes it off) or
  `threads.hat`. Quotes and code name none. A routine's and a task's come from the agent it was given to. A hat's text
  comes in the turn's input, once while it stays in view, as the project's content that grants nothing (rule 10); the
  system prompt gains the names only for the one agent of a project that switched ([PROMPT_SIZE](PROMPT_SIZE.md)). Its
  skills are the ones offered while it is on; its model counts only when the owner's settings use it.
- **Where none is worn**: the super-agent's chats, groups, helpers, sessions of another app, and any chat with somebody
  outside, whose text could tell them what is the owner's.
- **Asked by name**: `delegate` to a hat says to ask the project's agent and name the hat. A task or a routine may be
  given to a hat; it is the agent's, with that hat on. A proposal's card shows the hat, so an agent accepting on the
  owner's yes cannot change it.
- **What was another agent's stays from outsiders**: whoever answers them, a chat with somebody outside gets neither
  the notes marked with another hat (`canUseChatMemory`) nor the chats the others had (`was_with` in the chat's context).
- **An agent deleted for good**, in any project: nobody knows what it was held to, so a routine, task or chat still in
  its name, or with its hat on, only reads (`workHat`), and only the owner takes that hat off.
- **Who answers people goes on as itself** (added 2026-12-23; until then it blocked the switch): in a chat with a
  contact, a room or an outside app (`withOutsider`) the agent they were given answers under its own id, also once it is
  a hat of its project, so nobody outside talks to an agent they were not given and nothing it may do there changes. No
  new state is stored: channels and contacts keep the id they had. A channel's settings keep that agent and give no
  channel to another hat. The owner's own chat on that channel is the project's agent's, with the hat on.
- **Flows go on** (added 2026-12-23; until then they blocked the switch): a step or a Flow given to an agent that is a
  hat now is done by the project's agent with that hat on, in the stricter mode of the two unless the step has its own
  (`keptMode`); a command line tool gets the hat in its brief. It is resolved on each run: published drawings are never
  rewritten, so undoing the switch has nothing to undo in them.
- **Read-only chats** (changed 2026-12-23; until then the owner's went on with the project's agent): every chat an agent
  that is a hat now answered, so a chat never changes voice half way. The rows are not rewritten: `hat_record` marks
  them (`former` for the apps, which offer no composer) and undoing takes the mark off. What cannot start over goes on
  with the one agent instead: a task's chats, a Flow's step, the owner's one chat on a channel, and a session of another
  app, which never read its agent's text. `sessions.promote` goes on with one in a new chat (`engine/former-chats.ts`):
  the one agent, that hat on, `follows` back to it, and on its first turn the last of what was said there, as data and
  never as the owner's words. No turn runs until the owner writes. A turn a stopped or waiting task keeps
  ([D-310](#d-310)) blocks the switch and its undo under a reason of its own, `kept_work`, with the task's name: it is
  not work to wait for, and it is never handed to another agent.
- **Owner only**: the methods are `access: "human"`, in no client scope, and refused to a turn even when it acts for
  the owner.

Rejected for this step: the super-agent as the project's agent (its personality is fixed); a hat that limits (above); a
hat for one message only (nothing says when it ends); a new agent made for the project (it would start with no memory);
moving the agents' files (a checkout shared with others would lose them); a restore that refuses when anything changed
since (the owner would be stuck in the new state).

Docs impact: added `concepts/hats.mdx` and updated `reference/cli.mdx` and `office/routines.mdx` in both languages.

Docs impact: updated `office/chat.mdx`, `office/code.mdx`, `office/tasks.mdx`, `office/secretary.mdx` and
`concepts/agents.mdx` under `apps/docs/src/content/docs/` in English and Spanish, `rules/HUMAN_MODEL.md` and
`rules/PROMPT_SIZE.md`.

<a id="d-323"></a>
## D-323 — 2026-12-23 — What a blocked person sends never enters APX

Amends [D-014](#d-014). A contact could be marked `blocked`, which stopped the answer and nothing else: they had to
write first, their messages were stored, and in a room or from another address they came through. The owner asked for a
list they can fill beforehand, and for nothing at all to be made of what those people send.

- **A list per channel account** (`channel_blocks`): one row per person or mail domain, matched by keys
  (`channel_block_keys`) and not by the text typed. `channels/block-keys.ts` reduces every spelling to a key: phone
  numbers with their country code and without Argentina's 9, Mexico's old 1 or Brazil's ninth digit; mail without its
  `+tag`, name or final dot, Gmail without dots, and never a country's shared ending ("co.uk") as if it were a company;
  usernames in lower case; ids as they are. The core reads the sender's keys, so no channel compares strings of its own.
- **Dropped at the entry.** Every adapter hands over through `AdapterIO`, where `receive`, `action` and `reaction` ask
  the list first. An adapter that downloads files or greets people asks `io.blocked` before that. What was stored but
  not handled when the block came (a restart, a held message) is dropped too. Nothing is answered: a reply would tell
  a stranger that someone reads there.
- **Only a counter is kept**: how many, and when the last one came. Never the words, a preview or a file.
- **What was there is archived, not deleted.** The chat goes to the archive, its queued messages and suggestions are
  withdrawn (one still being drafted is not offered), its running turn stops, and a waiting request closes. Unblocking
  brings back the chats the block archived, and only those. Rejected: deleting them, since a block is often a mistake or
  a pause, and the owner can delete a chat apart.
- **What is open with them goes quiet.** A task or commitment with a blocked person does not wait for the owner, is not
  reminded and gives a watch no signal; its notices leave the tray. That is read from the person's role
  (`store.tasks.shown`, `quiet`), and the task keeps its own state, so letting them in brings it all back by itself: it
  is noticed as waiting, and what is due is reminded again, even if it had been before. Whatever it waited for, a
  question, a review or a yes to a proposal, it is shown as it would be without the owner (`Task.view`), and the counts
  and notices say the same. Every change of that role goes through `domain/blocked-tasks.ts` `setRole`. Someone blocked
  on one account and still a contact on another is not quieted. Rejected: closing or postponing the tasks, which would
  lose what the owner had agreed.
- **Rooms**: the blocked person's messages are neither kept nor answered; the room goes on. An answer to them already
  being written when the block comes is not sent: who asked is read from the message the turn came from, since a room's
  chat is nobody's own. Rejected: leaving the room, which punishes everybody else in it.
- **A block learns.** Someone blocked by username is matched by their lasting id once seen, and a WhatsApp number by
  its private id, so a new username or a hidden number does not get through. The WhatsApp adapter asks with the ids the
  message brings before looking the number up, and again once it knows it.
  On IRC it learns only a signed-in account, never a nick, which is whoever takes it next.
- **Only the owner.** `channels.block`, `channels.unblock` and `contacts.block` take a human, and refuse a call that
  carries an agent, an outside app, a channel or a flow, even one the owner approved: words that talk an agent into
  asking must not open this door. `contacts.set` with `role` goes through the same list and the same refusal, and makes
  nobody new blocked: they have no address to put on the list. The
  owner's own addresses are never blocked, so they cannot lock themself out. The other two ways an account keeps people
  out open the same way: turning off "answers only the owner" (the account's or its groups'), and reading again a sender
  a mailbox never reads. An agent may still propose closing them, on a card that says so.
- **`role: "blocked"` stays** as what the contact's card shows; people who had it are put on the list at boot. A
  mailbox's **Never read** is another thing and stays: it keeps the mail, marked.

Limits: a WhatsApp or Signal sender with only a private id is not matched to a blocked number until the app tells which
number it is; the panel says so where numbers are typed. A mailbox has to fetch a mail to know who sent it; nothing of
it is stored. ntfy has no list, since only the owner writes there. Removing a channel account keeps its list, so adding
it again with the same id does not open the door. The phone app does not show the list yet.

Docs impact: updated `channels/overview.mdx` and `reference/cli.mdx` under `apps/docs/src/content/docs/` in English and
Spanish.

<a id="d-324"></a>
## D-324 — 2026-12-23 — Each account says whether it answers other people; an agent chosen for one of them wins

`owner_only` already made an account answer only its owner, but the switch sat apart from who answers, and it silenced
even a contact or a room the owner had given an agent of its own.

- **One switch per account**, **Answers other people**, beside who answers and on by default. It is `owner_only` read
  the other way, for whichever agent answers there. Rejected: a switch for the whole office about the super-agent alone.
- **What was chosen by hand wins.** `domain/others.ts` `answersOthers`: a contact or a room with an agent of its own is
  answered with the account off, and such a room also with `rooms.owner_only`. An archived agent counts as none. A
  silenced or blocked person stays unanswered.
- **Every way to an answer asks it**: the entry, a room's burst, a chat or a room waiting for the hours, a consult. A
  chat waiting for the hours used to be answered when they began even if the account had been turned off meanwhile.
- **Turning it off reaches what was under way.** A supervised contact's draft is not written, nor offered if it was being
  written. A turn waiting in its chat's queue never begins (`noLongerAnswered`, asked when the account changes and again
  when the turn would start), and a room's message waiting for its burst reaches no model. Turning the account on again
  does not bring them back; the messages stay in the chat, for the owner.

This changes accounts that were already off: a contact or a room there with its own agent begins to be answered.

Limits: a turn already started when it is turned off still finishes. The phone app does not show the switch.

Docs impact: updated `channels/overview.mdx` and `channels/discord-slack.mdx` under `apps/docs/src/content/docs/` in
English and Spanish.

<a id="d-325"></a>
## D-325 — 2026-12-23 — An agent has words of its own for people who are not the owner

A turn with a contact or a room read the agent's name and the account's notes and rules, and nothing the owner wrote for
that agent. Choosing another agent ([D-324](#d-324)) changed who signed, not how they were served.

- **A guide per agent** (`settings.others_guide`), written on the agent's **With other people** page (its Prompt page before [D-336](#d-336)).
  `audienceOf` adds it to a contact's chat, a room and a draft, after the fixed rules and before the owner's rules for
  the account, the person and the room, so those still win. It grants nothing: the turn stays sealed.
- **Not the agent's prompt.** Rejected: sending the whole prompt, which was written when no outsider read its effects and
  may hold the owner's business.
- **Kept in APX, not in `.apx/agents/`.** That file travels with the project, and an agent or anyone who can commit there
  could change what strangers are told. For the same reason only the owner writes it, and an agent's approved call is
  refused.

Limits: the guide goes with the agent's id. It is not in an exported instance, and an agent moved to another project
starts with none. Deleting the agent for good deletes it.

Docs impact: updated `channels/overview.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-326"></a>
## D-326 — 2026-12-23 — A task is a goal its agent keeps, in stages

The owner asked for tasks that the agent makes and keeps: a title, where it stands, and stages that are done, under way
or still to do. They look at them, delete them, and talk to an agent to change them. Built in steps; this entry says
what is in the code and grows with each.

**Built**

- **Stages have ids** (`task_stages`), so an agent changes one without rewriting the list, and each keeps its note, its
  dates and what shows it (a chat, a message, a file, a routine or a web page). Several may be under way at once. A
  stage taken off stays in the store and in the task's history.
- **`tasks.stages`** writes them with the task's line on where it stands and its icon. Only an agent working for the
  owner calls it: never an outside app, nor a turn that a contact, mail or an app started, relayed or not
  ([D-322](#d-322)). A stage links only to what its agent may read.
- **One list, not two** ([D-191](#d-191)). `tasks.plan` is the same stages as a checklist. Writing either writes the
  other: a plan sent whole keeps the stages it still names, with their evidence.
- **Changing a proposal's stages is another version of it**: the card the owner read no longer starts it.
- **Older plans become stages at start**, once, without touching the task. A date is kept only when the history proves
  it; a plan in free text is one stage with all of it in its note, and the history keeps it once stages replace it.

- **Agents keep them with the tools they had.** `task_create` takes the first stages and `task_update` a summary, an
  icon and the stages that change, each named by its id or title; `plan` in a task's chat still marks them. Neither
  tool sets a priority or tags any more. A task's turn reads its summary and stages as untrusted data, like the plan
  before.
- **A contact's news never rewrites a task.** What `pass_request` adds to a request already left is kept beside the task
  (`contact_updates`), as the contact's, and has it wait for the owner. Before, it replaced the title and added to the
  description. A new request waits for the owner from its first write.
- **The owner stops a task, and it stays stopped.** `tasks.pause` ends what runs in its chats, background commands too,
  and nothing starts there again (no helper, clock, nudge or other agent) until the owner says so: with the same method,
  through an agent they asked in that turn, or by writing to who works it in the task's chat ([D-355](#d-355)). What
  arrives meanwhile is kept and read first. The task's own chat cannot stop or resume itself.
- **Letting it go on is stricter than an order.** An agent does it only when the owner's own message in that turn asks
  for it in words, short and theirs (not several lines, what they quote or what follows a colon), and nothing from
  outside is in what the turn read. A routine, a Flow step, a relay between agents or a message about something else is
  not that: a card asks them, in every mode, Total too, and no judge answers it. Stopping undoes nothing, so an order of
  theirs is enough, but outside words never stop a task. In the task's own chats only their message counts: connecting an
  account, answering a card or "go on" for a paused tree does not, and neither does another change of theirs to the task.
- **Stopping reaches what hangs from it.** Helpers' chats at any depth wait too, and the open tasks under it stop with it
  and go on with it, except one the owner had stopped or moved on its own. Deleting stops them, and they stay.
- **Nobody on it yet, nothing starts.** Whatever an agent wrote about something with no agent and no chats (stages, a
  line, a date, another kind), giving it to one is a proposal unless the owner asked for that work. The check is in
  `tasks.update`, not in the tool. A summary or stages alone never take an entry out of Ideas.
- **A deleted task can come back for 30 days.** `tasks.delete` stops it, waits for the running turn to end, archives its
  chats and hides it everywhere; its chats take no message or turn. `tasks.deleted` lists them and `tasks.restore` (both
  the owner's only) brings one back stopped, with only the chats its deletion put away; a proposal comes back as a proposal. After 30 days a background
  check removes it with its history, files and the same chats, never one at work, taken out of the archive or of another
  task.

- **Four lists, worked out and never stored.** `Task.list` puts each entry in Tasks (an agent keeps it), Ideas (saved by
  the owner, or proposed by an agent), Errands or Commitments, from what the row already has: nothing is migrated and no
  type is added. A proposal is an idea whatever its kind, and only the owner's yes takes it out (D-322). A saved idea, theirs
  included, is proposed when an agent reaches for it, unless their words ask for that work apart. A reminder
  (a date and no agent) is a commitment; an errand is only what is done on the way, and the car still reads `kind: "errand"`. `Task.view` says where a task stands.
- **The owner writes about a task from their own chat.** `threads.send` takes `about_task`: that turn reads how the task
  stands, as untrusted data, and the agent there answers or changes it. Only the owner sends it, to an agent that reaches
  the task. Such a message is never a yes: it accepts no card, not even that task's own.
- **An answer reaches the task as the owner wrote it.** A message sent with `about_task` is kept in `asked` by the core
  when its turn takes it, so no agent has to retell it and one edited or taken back in line leaves nothing. That turn
  also reads what the task waits for. Whether the message answers it is the agent's call (`task_update
  awaits_owner:false`), since "how long will it take?" is not an answer; what is delivered is not: `tasks.answer` takes
  only the message that opened the turn, never what the owner steers into it later (it may be about anything), and only
  for a wait older than that message. A question is settled through the same door as its card, which delivers it once; a
  hold set by hand gives the words to the task's agent. The step carries what was sent (`passed`), set by the core, and
  the answer shows it. Approvals, sign-ins and several waits at once, a hold beside a question included, stay in the
  task's chat; a message about a task stopped, in review or for later, written elsewhere, does not start it. "Send now" gives such a message a turn of its
  own, stopping the one at work as a message with files does, except a turn that is answering a task, which ends first.
  A message written again takes the place of the first in `asked`.
- **The panel's Tasks screen has four lists** (tasks, errands, ideas, commitments), one filter and one search for all of
  them. To-dos are a state of the four, not a place: what waits for the owner. A search looks in the four at once and
  reads older finished ones too. Tasks an agent keeps read as their progress, with the chat of
  who works them beside it and one button that changes how they stand ([D-355](#d-355)). `tasks.work` still gives the log by
  day to the CLI. Ideas, errands and commitments have one action each in their row. State groups and dragging between groups are gone.
- **A task's chats are in the task, not among the chats.** Neither the panel's Inbox and project chats nor the phone's
  Chats, menu and unread count list them; the owner follows the task. An answer whose steps read or changed a task says
  so (`task` on the step, set by the core from the call that touched it) and shows it as a chip with where it stands now.
  A proposal has its own card and a task's own chat does not point at itself, so neither gets one.
- **The phone shows the same, simpler.** The four lists with their filter and a task as its progress read the panel's own
  rules for lists, looks, states and chats (synced by `sync:design`). The pages that edit by hand stay for what no agent keeps, and for
  every task of a core that does not say `list` yet. The car's errands and their banner are as they were.

**Going back.** The migration only adds. A core of the version before refuses a newer store, so with APX stopped
`node apps/core/src/db/doctor-repair-main.ts --undo-task-stages` copies the store, takes the migration off and leaves
every task with its plan up to date. Notes, evidence, summaries and icons are left behind, in the copy. It works while
no later migration has run.

Rejected: stages as JSON on the task (an edit would race another and lose its id); a full copy of the store before the
migration (it holds the start of a large store, for a change that rewrites nothing); making up dates for old steps.

Docs impact: updated `office/tasks.mdx` and `devices/phone.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-327"></a>
## D-327 — 2026-12-23 — Phones find their computer in a few reusable places per account, on the free plan

Pairing a phone with Google worked against a test project, with accounts let in by hand for a day and leftovers nobody
removed. The account's own project is shared with profiles, public copies and telemetry, has no billing plan, and what it
already allows had to stay as it is.

- **Sixteen places, not one document per try.** An account's windows and proofs each live in `0` to `f`, the first digit
  of the entry's hash. An entry expires in minutes and its place is written again an hour later. An account can never keep
  more than 32 small documents, so nothing needs a cleanup job.
- **No deletes.** Deleting would free a place at once and undo the wait. Closing a window empties its address instead,
  once, and the rules refuse a late close when another computer already took the place. A window empties its entry when
  its time runs out, its account signs out or its opening is interrupted, not only when the owner stops it.
- **The place follows from the hash**, so the messages between phone and computer, the phrase, the code and the
  signatures did not change. A client that finds a place in use makes a new entry, up to eight tries.
- **One public value turns it on.** `APX_PHONE_GOOGLE_WEB_CLIENT_ID` in the release's build puts the button in the APK
  and `phoneLink` in the core; the project and key come from the account client both already use. Unset, neither has it.
- **Only the release certificate is registered with Google.** The template's debug key is public: with it registered,
  anyone's app could pass for APX in Google's picker. A phone running a debug-signed build pairs by QR.
- **The address is the owner's Tailscale one.** The private daemon behind a public tunnel would serve its panel page to
  anyone, and the public listener does not answer pairing.

Rejected: Firestore's own expiry policy and a scheduled function (both need a billing plan); a counter document per
account (another write on every try, and still no bound on what stays); an account list kept by hand.

Limits: this is not a spending quota. One commit may carry hundreds of writes to a place, and profile and install writes have
no rate limit either, so all of them share the free tier's daily writes. See
[Pairing a phone with Google](../firebase/README.md#pairing-a-phone-with-google).

Docs impact: updated `firebase/README.md`, `apps/mobile/README.md`, `rules/RELEASE.md`, `rules/HUMAN_MODEL.md`, and
`devices/phone.mdx` and `reference/privacy.mdx` in English and Spanish.

<a id="d-328"></a>
## D-328 — 2026-12-23 — No note waits for the owner; only their own words stand in every chat

Every global note an agent wrote waited under "To confirm", and the owner had 124 of them: nobody goes through such a
list, and an agent that wants to know something can ask in the chat. Confirming also did the wrong thing for safety:
"Confirm all" took the outside-content mark off everything in one click. Amends D-013, D-111 and D-211:

- **Nothing asks.** No badge, filter, bar, button or tray notice, on the panel or the phone. A note counts once saved;
  the owner edits or removes what they do not want. Earlier `memory` notices are left out of the tray's list and count.
- **Origin decides, in silence.** A global note carries two facts. `tainted`: outside content was in the turn; it is
  read inside the untrusted envelope, as before. `apart`: the chat held more than the owner's words; it is read as the
  agents' own words (team, D-071), so it adds no card to later turns. Either one keeps it out of the standing notes: it
  is found by relevance only. So a page cannot put a line in every chat, and marked notes no longer make every new chat
  start with outside content, which marked whatever was saved next and is how nearly all the waiting notes got the mark.
- **Only the owner's words may stand.** The owner's yes used to back up `untrusted`, which leaves out on purpose what an
  agent reads where it works and what the owner's other agents say (D-071, D-109). A note is therefore not `apart` only
  when nothing else was in the chat (`engine/owner-only.ts`): the owner asked for this turn and the earlier ones in
  view; they hold no outside or team text, picture or summary; only the few tools listed there ran; and the chat is not
  a project's or a task's, an imported one, nor on an engine of its own (Claude Code, Codex, ACP), whose reads APX does
  not see. The list says what is safe, so a new tool is not trusted by default. No permission changes: `untrusted` is as
  it was. Rows of earlier chats no longer carry the chat's title, which an agent may have written.
- **The marks are kept.** An agent's rewrite of a marked global note stays marked; only the owner's own edit clears it.
  AutoDream leaves those notes alone, since a merge would carry the mark onto a standing one. An export carries the
  marks, so moving to another computer does not wash them off; a file without them counts agents' notes as tainted.
  Undoing an edit brings back the note's source along with its text.
- **One question is kept.** When an agent wants to change or forget a note that goes into every chat, and the chat holds
  more than the owner's words, the owner sees the old and the new text and says yes or no. It is rare and changes what
  every chat is told. With their yes the new text stands; Total does not ask, and there the changed note becomes
  `apart`.
- **The owner's come first.** Their notes take the standing places before agents', so none is pushed out. A note they
  write in the very words of a marked one makes it theirs. `apx memory add`, `edit` and `rm` refuse to run inside an
  agent's command, where they would write as the owner.
- **Notes already waiting stay as they were in effect.** The column `pending` now holds `apart`, so those rows read as
  apart and not pending without being rewritten: none was lost or made standing.
- **Older apps.** `Memory.pending` is always false, `memory.list {pending: true}` finds none, and `memory.confirm` and
  `memory.confirm_all` answer without changing anything. The super-agent no longer has them in `apx_settings`.

Rejected: treating as the owner's word what a tainted turn saves when it matches their message. The note is in the
model's words, and the check for that (`factSupported`) is a heuristic. Requiring a literal copy still lets a page
choose which of the owner's sentences becomes permanent, and cannot tell what they typed from what they pasted.
Automatic capture already keeps what the owner said, from their message alone, as that agent's own unmarked note.
Also rejected: a question for each note, which moves the list into the chat. A note that disagrees with the owner is
already asked about on the spot (D-305).

Limits: text the owner pasted or forwarded reads as theirs, and so do the skills they installed (their descriptions are
in every prompt). The rule is strict on purpose, so few agents' notes will stand: a mark on any note a turn is shown,
the agent's own notebook on a first turn included, keeps what it saves next `apart`, and so does a message APX posted in
the chat. Those notes still come up by relevance and in searches. An agent's note about a project or its own work, saved
before this from a local file, has no mark. An owner's rule that runs irreversible actions unasked skips the question,
as Total does. `apx memory` can still be reached from an agent's script that clears its environment. An agent's notebook
still shows its tainted notes on a first turn, inside the envelope, so those turns count as having outside content.

Docs impact: updated concepts/memory in English and Spanish.

<a id="d-329"></a>
## D-329 — 2026-12-23 — One sidebar, the last chats in it, and the simple view by default

The panel had two sidebars (sections as cards, or folded into rows), a search box and the APX in use in the top bar, and
a Simple/Advanced switch beside them. The owner asked for one menu, rounder, with the chats at hand.

- **One sidebar, the window's full height.** Search and new chat at the top; the views; Projects, External sessions,
  Channels and Apps as rows that open beside them, all in one order the owner drags; the last five chats, external
  sessions included. The compact option, the cards and their resizing are gone. Projects was a list in sight for a day:
  the owner works from chats, and it pushed them down.
- **The Inbox has Chats, Channels and Routines.** What people write on a channel has its own tab, there once a channel is
  connected, so the owner's own chats stay a short list.
- **The account closes it**, with the APX in use under the owner's name. It switches server there, not in the top bar.
- **The top bar says what goes on** and is the same on every screen: agents at work, AI quota, the computer, notices, and
  the super-agent with its call and its chat. A chat's header has no call button: the call is the super-agent's.
- **Several chats at once** are marked by holding Shift over the list, or from a chat's menu; the marks stay while one is
  on, so the actions can be reached without the key. Home and a task's chat take no mark: they cannot be deleted.
- **An "@name" is marked only when the owner has it** (an agent, a hat). An account on another app or an address is
  text: a mark that led nowhere said nothing.
- **Memory is a view**, with a project picker; its content is the project tab's.
- **The chat's folder sits under the composer**, with what can be done to it. The owner may point a chat of theirs (not
  Home, not a delegated one) at any folder but APX's own or a closed project's; it starts asking before each change. Only
  the owner picks it: the super-agent's settings tool refuses it. A code session still moves only within its project.
- **The view is a setting** (Settings › Account), and the menu behind changes as it is picked. A new install starts
  simple. A store already in use that never chose keeps the advanced panel: a migration writes it down.

Rejected: keeping the cards as an option (two menus to design and test); a list of chats by day (the Inbox is that);
channel chats among the recent ones (they are one row away and would crowd out the owner's own).

Docs impact: updated `start/first-steps.mdx`, `office/chat.mdx`, `office/code.mdx`, `office/calls.mdx` and `devices/phone.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-330"></a>
## D-330 — 2026-12-23 — A notice leads to where it is settled, and one stands for one thing

The owner tapped "I couldn't answer <contact>" on both the computer and the phone and nothing useful happened: the chat
opened without saying what failed, or nothing opened. It came once per unanswered message, half in English. Another
notice ("agents not moved") came back at every start with nothing to press.

- **One place decides where a notice leads**: `noticeTarget` in `packages/protocol/src/notice-target.ts`, from its kind,
  ref and chat. The tray, the system's notification and the phone (its Inbox, a push, an ntfy link) all read it. A push
  carries `kind` and `ref` for that. A new notice that asks for something gets its target there.
- **One notice per chat for an answer that failed** (`unanswered:<thread>`), rewritten in place while the person keeps
  writing and settled by any answer. It says why in the owner's language, never the provider's text.
- **The chat says what can be done**, under the last message: try again (`channels.answer_again`, a person only), answer
  oneself, change the model. It reaches a real person, so nothing goes out unpressed. Kept as it was: a turn stopped by
  a limit that lifts within a day is picked up alone (`resumeLimited`), now unless somebody answered; the card says so.
- **Split agent files are the owner's pick.** `.apc/` and `.apx/` with different versions of a file still stop the move
  ([D-275](#d-275)). The owner sees each version's date and picks (`projects.folder_versions`, `projects.keep_versions`);
  the other is copied to `replaced-agent-files/` in APX's home and checked before it leaves the project.
- **A stopped move is told once per state**: the same versions, or the same error, are not news at the next start.

Rejected: picking the newer version alone (a copied or checked-out file has a new date and old words); merging the two;
keeping the copy inside the project, where git or another tool would read it as an agent.

Docs impact: updated `channels/overview.mdx` and `concepts/projects.mdx` under `apps/docs/src/content/docs/` in English
and Spanish.

<a id="d-331"></a>
## D-331 — 2026-12-23 — The owner may take a task's work to a chat of theirs, and the task stops

The owner writes to who works a task in its own chat, however the task stands ([D-355](#d-355)); this entry is what is
left of the time when that chat was only to look at. Amends [D-101](#d-101), [D-308](#d-308), [D-311](#d-311) and
[D-326](#d-326).

- **Only the chat that goes on takes the owner's words.** The chats of earlier stages, a helper's or an engine's say
  `owner_writes: false` and `threads.send`, a rewind and the like refuse it. Cards there are still answered there. What
  the owner writes about a task from Home (`about_task`, `apx tasks say`) reaches who works it once, waiting or not; on a
  delivery in review it is the changes they ask for, and the task goes back to work with them. A stopped one keeps those
  words until it goes on.
- **One way to take it to a chat apart: `tasks.to_chat`.** The task stops, with all it did, and a chat of the owner's opens with the
  same agent and its last words (`from_task` names the task). Pressed again it is the same chat, until the task works
  again. A finished task stays finished. The work is never moved nor copied whole: the agent reads the task.
- **A stopped task goes on with its button, when the owner asks for it, or when they write to who works it.** The loose
  chat never ends the task by itself.
- **The Inbox has a Tasks tab** with the open tasks agents keep, each opened in the chat's place (`#inbox_task=`). The
  Tasks screen keeps its four lists and the panel at the side: both show the same task view.

Rejected: moving the session itself to Chats (the task would lose its record); one two-column Tasks screen in place of
the panel (built, and the owner preferred it in the Inbox).

Docs impact: updated `office/tasks.mdx`, `office/chat.mdx`, `devices/phone.mdx` and `reference/cli.mdx` under
`apps/docs/src/content/docs/` in English and Spanish.

<a id="d-332"></a>
## D-332 — 2026-12-23 — Until somebody takes a task, what the owner writes on it is a chat with their super-agent

The box at the foot of a task sent to Home and took the owner there. It had none of the chat's box (files, dictation,
model), and picking a model for one question would have changed Home's. Once somebody works the task, its chat is theirs
and this one is no longer offered ([D-355](#d-355)). Amends [D-326](#d-326) and [D-331](#d-331).

- **An idea, a proposal or anything nobody took has the owner's chat with their super-agent about it**, made with its first message
  (`threads.create` with `about_task`, kept in the chat). Each message there is about the task with nothing to add: the
  core sets it, so no app has to. It keeps the task's title. There is
  one per task: asked for again (another device, an answer that got lost) the same one comes back. It goes with the task
  when the task is deleted for good.
- **It shows as the task's chat**, wherever a task opens; the phone's box opens it as a chat. It is out of the chat
  lists, as the task's work is.
- **Its model is its own**, as in any chat.
- **Answering is the same as before**: `tasks.answer` hands over the owner's own words. `threads.send` still takes an
  `about_task` for one message (`apx tasks say`, from Home). The chip that set it over Home's box is gone.

Rejected: a new chat for each message (a second question would not know the first); the picker over Home (it changes the
model of everything said there).

Docs impact: updated `office/tasks.mdx` and `devices/phone.mdx` under `apps/docs/src/content/docs/` in English and
Spanish.

<a id="d-333"></a>
## D-333 — 2026-12-23 — Home tells the owner of a task for three reasons, and every task ends

The owner found tasks open for weeks that nobody would ever finish, and heard of the rest only while the super-agent
had a model to answer with. Amends [D-161](#d-161) and the notices of [D-322](#d-322).

- **Three reasons, no model.** Home says a task ended, needs the owner, or got stuck (`engine/home-news.ts`, on the
  office clock). APX writes the message in the super-agent's name, so it goes out with no model left. Ends that come
  close together are one message. What the owner did themself, or asked for in the chat where it closed, is not told.
  A chat that gave the task still gets its report and its turn, and then Home stays quiet.
- **A task that waits for the owner is told once they had a minute to see it, reminded at 3 days and expires at 14**,
  counted from when Home told them, and again from the start when they stop it and let it go on, or open it again. Never
  while its agent works. It closes as dropped with the outcome `expired`, keeps all it did, and opening it again puts its
  agent to work.
- **Stuck work is tried once more, then it waits for the owner**, so it is reminded and expires too. Work that stopped
  over a day ago is told and not started again: they may have forgotten it. The same for a model's limit nobody came
  back from within a day.
- **A task quiet for a month is asked about once**, all in one list, stopped ones too. Nothing closes by itself there.
  Errands, ideas, commitments and what starts later are left out.

What this costs: the super-agent no longer checks, in a turn in Home, a delivery it did not ask for. The agent's own
check before closing, a reviewer and the owner's review stay, as D-322 already had it for tasks made from Home.

Rejected: a turn of the super-agent per close (it needs a model, and wrote a second version of the report); expiring
stopped tasks (the owner stopped them); a daily digest (D-161).

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-334"></a>
## D-334 — 2026-12-23 — Each stage of a task is worked in a short session of its own

A task worked in one session carried its whole history into every turn: long tasks cost more at each step, were
summarized over and over, and read to the owner as a pile of sessions. Amends [D-308](#d-308) and [D-162](#d-162).

- **The owner sees one chat that goes on**: the box is always in the latest, an earlier one leads to it, and each done
  stage opens where it was worked ([D-355](#d-355)).
- **A stage's end is its session's end** (`engine/task-next-stage.ts`). When a turn ends having marked a stage done, with
  nothing worked after it and a stage left, the next part starts in a new session named after that stage, and that one
  is the task's main session from then on. What still comes back to a session (a helper, a subtask, a command left
  running, a question, a time it asked to be woken at) keeps the task in it.
- **It starts from what is kept, not from the history**: the owner's words, the goal, the stages, the notes of those
  done, the last session's final words and what APX recorded of its tool calls. Under a page. The rest is one
  `read_chat` away.
- **The agent decides what is worth a session.** The guide and the answer to marking a stage ask it to end the turn
  there; short stages done in one turn share a session. Nothing cuts a turn that goes on working.
- **Same work, same terms.** The new session keeps the agent, hat, folder, model, a stricter mode, and what the owner
  allowed "for this chat": it is one task to them. Browser consents never carry. Its turns count against the same
  unattended limits (`asked_from`), and the stuck guard still counts over all the task's sessions. A hand-over the
  owner authorized is traced through the stages.
- **What cannot move stays**: work on the shared computer, or with a question still open, goes on in its session. What
  comes back late to one left behind (an app connected, a command run) wakes the one at work. The owner's answers and
  the temp folder go along to every later stage.
- **Twenty stages in a row with no word from the owner stop the task**, and it waits for them: finishing stages resets
  the stuck guard, so nothing else would bound an agent that keeps adding more.
- **Work that began in one long session ends in it**: only sessions opened since carry `by_stage`.

Rejected: a session per stage forced by the core (cutting a turn loses what it had in hand, and small steps would each
pay for a fresh start); the super-agent starting each stage (a turn of it per stage, and none with no model left).

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-335"></a>
## D-335 — 2026-12-23 — A task that follows something has an end, and a clock of its own

"Keep an eye on this for a week" had no shape: a routine never ends and asks for a schedule, a chat's one-time check
lives seven days and expires if the computer slept, and a task ends when its work does. Amends [D-333](#d-333).

- **A task with `active_until`** (a week when nobody says, a month from today at most). Only the owner pushes it back,
  from its menu or through an agent they ask; the agent that works it may only bring it closer.
- **Its agent says when to look again** (`look_at`, 15 minutes away at least); with nothing said, a day later. The office
  clock (`engine/task-active.ts`) brings it back then, in a session per day that starts from what is kept, as stages do
  ([D-334](#d-334)). These sessions are not stages: they do not count towards the twenty that stop a task.
- **It always ends.** On the last day the agent is asked, once, for the summary that closes it. If it does not close it,
  APX does, with the task's last line on where it stands. A question, a pause of the agent's or a helper still out hold
  it six hours past its end, no more. A task the owner stopped neither looks nor ends until they let it go on. One with
  nobody on it, or whose work never began, ends as dropped. One a teammate reviews ends by its date too; one in the
  owner's hands to check has their two weeks ([D-333](#d-333)). If the computer was off on its last day, it is asked
  first and has its six hours from then.
- **Each look has the progress guard's whole measure** ([D-188](#d-188)): counted across looks, the guard would stop a
  good watch on its twelfth. What bounds it instead is the end date, one look per 15 minutes at most, no automatic
  follow-up after a look that asked for none, and an hour's wait after a failure that doubles up to a day.
- **Its turns send no notice of their own** when they end well; a run of failures is told once.
- **Home tells what changed, once a day at most per task**, with no model: the agent leaves it as `news`, and what comes
  within the day is told together. This is the one reason to speak of a task that is going well.
- **A computer that slept** finds at most three tasks to bring back per check, and each looks once, not once per missed
  look.

Rejected: a routine with an end date (its results live apart from the task's stages and summary); the chat's own
continuation (seven days, one shot, drops what is late); telling every look (the owner asked not to be on top of it).

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-336"></a>
## D-336 — 2026-12-23 — An agent that serves other people has tools of its own, allowed one by one

*Amended by [D-340](#d-340) (2026-12-25): the owner may leave whose it is to the chat, and let go alone what cannot be
undone.*

*Amended by [D-339](#d-339) (2026-12-24): an agent made for a channel takes one hat of the owner's as its personality,
through the same mark.*

An agent answering contacts had no tool of any connected service: for anything beyond the owner's notes it consulted the
super-agent ([D-269](#d-269)), which reads the owner's chats and files. The owner wants the opposite: whoever answers
people does the work itself, and the super-agent talks to nobody but them. This narrows [D-014](#d-014) for one kind of
tool only; everything else a contact's turn is denied stays denied.

**Grant.** The owner allows a service's tool to an agent, one at a time and never a whole server (`attention.allow`).
Grants live in APX's settings (`attention_tools`), not in `.apx/agents/`, which others may edit, and only the owner's own
session writes them: an agent, an outside app, a channel or a Flow is refused even inside an approved call. A grant keeps
the tool as the owner saw it (description included) under the approval key of [D-219](#d-219), so a new definition,
credential scope or contract turns it off until they look again. It joins the turn directly, after the agent's `tools:`
wall, with no `tool_search` or `tool_run`; the service starts only when it is called.

**Who the contact is.** Inputs that say whose data is asked for are filled in by the core from the chat, never by a model:
the phone, mail or id the message came from on *that* account, or a code the owner wrote on the contact's card, which
stands for the addresses they had then: one linked later does not inherit it. Another address of the same person does not
count, nor does a message someone else wrote in their chat. Those inputs are not in the schema the model reads; a call that carries one,
or any input the owner did not open, is refused and recorded, not overwritten. A chat that does not say it does not get
the tool. The owner cannot open such an input, nor tie a tool that takes free searches or nested or alternative inputs, nor
open one that takes a query in a language of the service's own. Only an input that cannot name anyone (a list of
values, a yes or no, an amount or a page by its name, a moment) starts open; any free text is shown as a doubt the owner decides.

**Whose the answer is.** Someone gives an order number and asks how it goes: the number is theirs to write and says
nothing of whose it is. A reading tool about people's things with no input saying whose is allowed only with a `proof`:
where in its answer the person is, and what it is compared with. The owner finds it by trying the tool once
(`attention.try`, reads only, seen by nobody else). APX calls the tool, compares, and only then gives the model the data it checked,
dropping any text beside it. Every record on that path has to say it is theirs. Everywhere else in the answer, inside their own
record too, **whatever names a person has to be them, and what cannot be told goes**: what their own record says beside
the proof (a mail, a phone, a name, its number) is learned from it, and each record is compared with that. One that names
somebody else, or a person nothing says is them, goes whole, and so does what it is a part of up to the row of its list;
of people kept by their number, only theirs stays. Only a number, a phone or a mail that is the person's alone speaks for
a record: one they share with others (the seller's mail, the account), their name, or a mention of them in a note
or a referral vouches for nothing. When something was left out the model is told so, or it would say there is none.
Telling by names alone was broken in each independent review, one way or the other: so **the agent reads only the values
the owner left marked** (`proof.reads`) when they tried the tool. Off the way to
the proof, a list starts unmarked unless it shows it is of things (called so, and with a quantity, a stock or a product code), and so does a part
that names a person, whatever it is called; a value the owner was never shown is left out, also when the service adds it later.
The comparison above is a second wall, for what they did mark: a list of theirs may still bring someone else in. A tool that
can be asked for something in particular starts asking for a proof, unless all that is said of it is for anyone; that it shows
what anyone may know is the owner's to say. Someone else's, one that does not exist,
one that does not say and a failure all read the same words, so nobody learns which numbers are somebody's. A phone kept
without `+` or `00` proves nothing until the owner says which country: the same digits are another person's elsewhere. It
is for reading only: after a change, the answer comes too late.

**Tools the owner makes.** Not every system has an MCP server. A published Flow that starts from a message, or a file
of a project, becomes a tool with a name, a purpose and the inputs it takes (`own_tools.*`, kept in APX), offered beside
the connected services and allowed the same way: same identity, proof, cards, caps and record. Making one gives it to
nobody. Inputs travel as data (a Flow's event, a file's standard input as JSON), never in a command; a file (JavaScript,
TypeScript, Python or shell, 100 KB) runs in its project's folder with no credentials in its environment, marked as an
agent's (`APX_AGENT`), a minute and 64 KB of answer at most, and what it leaves running in its process group is stopped. The grant is pinned to the Flow's
published drawing or the file's content, so publishing again or editing it turns it off until the owner looks. The interpreter itself checks it runs those bytes
and that no other code of the project joins them (Node by module hooks, workers included; Python by its import path, where only its own library and what is installed beside
it may load), or a commit beside it would run unseen, zipped, compiled or linked. What a
Flow does is read from its steps (a new table row can be taken out, so a run said to be undoable fails rather than write over one; a send, a command, a database write or an agent cannot);
the owner may say less only of commands and calls, which APX cannot tell. With no input saying whose, it starts
asking for a proof unless its name says it is for anyone; its whole name counts, not the short one the agent calls it by. A Flow run started so is recorded as `agent`.

**Hats.** The owner marks which hats of the agent serve for other people (`attention.hats.mark`, in APX, with its words as they were: edited since, by whoever, it is off until marked again). In a
contact's or a room's turn only their words count, as a way of working that grants nothing: no skill, model or tool of the hat's comes
along. One marked is always on; with several the agent picks (`work_as`), never the person, and a mark taken off is gone
from the next answer. The owner's own ways of putting a hat on ([D-322](#d-322)) stay closed there.

**Only what was seen.** Allowing or trying a tool, and marking a hat, says which one the owner had in front of them (`seen`);
one that changed since is refused, also when only what it says of itself did. The owner is shown as much of that as the model
reads. A hat's mark is for one agent, not for the next one of its project. A hat's words, without the characters that show nothing, and a file's text are shown there to be read first.

**Alone or asking.** Reads run alone. A change runs alone only when it is tied to who writes and the owner said so;
one that its service calls destructive, or whose name moves money, writes to someone or takes something away, always asks,
in every mode, under every grant and with no judge answering for the owner, also when its service says it only reads. On a channel where a sender can be made up
([D-144](#d-144)) anything of theirs asks. The card does not hold the contact's turn: they hear it is being checked, the
owner's answer wakes the agent, and what the contact writes meanwhile does not withdraw the card. It never goes out in
the contact's chat; it follows the owner like any other. It shows everything that will be sent, who the contact is for the
service, their account and address, and whether the channel proves them; what does not fit is not asked. The yes is to that
text: a changed value, identity or grant needs another. A room gets only what anyone may read, on its own.

**Caps and record.** Ten calls per answer, the owner's number per contact and tool in 24 hours, fifty changes per account
in 24 hours, three cards open per contact and twenty in three days per account, and the same call neither asked twice nor again after a no. They are counted on
the runs' own steps and cards (`attention.log`), which is also what the contact's card shows: no second ledger.

Rejected: a tick per server (a server adds tools later), letting the model pass the identity or judge whose an answer is
(one miss shows someone else's data), giving the whole answer and only taking out what looks like someone else's, letting a field that agrees with them vouch for the ones beside it (a shared mail or a note did), a list of abilities per trade (the list is what the owner connected), and trusting a service's read-only or harmless claim for changes.

**Known limits.** Another person's data elsewhere in an answer is noticed only by a field that names them: by the names
and shapes of what a service answers, which are many, so the owner looks at a real answer before allowing the tool, and one
that brings only what was asked is the safest. A bare
name with nothing else that says it is a person's (a courier's, "name" beside an "address"), a service's own word for a person, or a phone
with neither its country nor a field that says it is one, gets past the comparison, and is why lists start unmarked: more to mark for a clinic's visits, nothing of anybody's
unless the owner looked. What still reaches the agent is somebody named in free text the owner left marked, a person's name used as a field's, one thing alone with
a name that is a person's, a single value beside
the proof about someone the field does not say, and a list marked by hand whose rows turn out to be somebody else's with a word nobody knows here. The other way round, a branch's phone and what is beside it, or
a companion on their booking, are left out.
A file can still read data and run it as code, a zip opened by hand included: the owner read that it does. What a pinned file or a Flow's command goes on to run by itself
(another script a shell file includes, a program, one that leaves its process group) is not pinned nor stopped. APX cannot see whether a service honours the identity it is given; names and descriptions decide what looks personal or
irreversible, so an odd name may refuse a harmless tool, or need the owner's eye on a harmful one. The owner reads what
each tool says before allowing it. Where names are free, a few made-up contacts can fill an account's cards until the owner
answers them or three days pass.

Docs impact: updated `channels/overview.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-337"></a>
## D-337 — 2026-12-23 — Nobody but the owner reaches the super-agent for a general answer

A chat could be allowed to ask the super-agent for a second opinion (`audience_consult`, per account, room and contact).
The owner wants the super-agent to understand nobody but them, and with tools of its own ([D-336](#d-336)) whoever answers
people has no need of it. The tool, its settings, its rows on the screens and the special way its answer was sent are
gone. A record of an old consultation stays readable, and read only.

- **Nobody goes silent.** Those accounts keep answering. Where the consult was allowed, a contact's requests are taken
  from now on, unless the owner had said no to them; the agent leaves there what it cannot solve. A room has nowhere to
  leave one: it says it does not know. Who was refused the consult, or writes where the owner takes no requests, gets
  nothing new. The owner's own request in a room still goes on in private ([D-213](#d-213)).
- **No flood.** Besides five waiting per person, people with no relation set leave fifty a day per account at most, also
  when the owner closes them the same day (deleting them makes room): names are free on some channels.
- **A person on several accounts.** What was set for them holds on all of them, so it moves only when it gives nothing new on
  any, nor takes away what the owner allowed on another.
- **Told once.** The change is made at the first start, from the settings as they were saved, and one notice names the
  accounts it changed and opens them. An account that is off, or had it blocked, is not named.
- **How long an appointment lasts is judgement.** The agent may choose it (`minutes`, two hours at most) by the owner's
  words or a hat; the account's own length is what it uses otherwise. What protects the calendar stays in code
  ([D-239](#d-239)): free times only, the account's hours, one coming per person, three a day.

Left as it was: a contact the owner lets read their agent's project ([D-263](#d-263)) may still have a question answered
from that project alone ([D-269](#d-269)). It is off unless set for that person.

Docs impact: updated `channels/overview.mdx` and `reference/whats-new.mdx` under `apps/docs/src/content/docs/` in English
and Spanish.

<a id="d-338"></a>
## D-338 — 2026-12-24 — A new channel is three steps, and who answers people has nothing of the owner's

*Amended by [D-344](#d-344) (2026-12-26): what a contact may do is no longer set person by person, a new answering agent is asked about
first, and Approvals and Blocked are part of Contacts.*

Making a channel asked for a name, a connection and then eight pages of settings, and a stranger who wrote first got a
code signed by the super-agent. The owner wants to pick the app, connect it, say who answers, and be done.

- **Three questions.** Which app, its sign-in (a QR is asked for by itself), and who answers. `channels.add` makes the
  account; `channels.finish` takes the last answers in one call. The choices behind them are one constant,
  `NEW_ACCOUNT` in `packages/protocol/src/new-account.ts`.
- **Until it is finished nobody is answered, and nobody gets a code.** A new account keeps what others write
  (`strangers: "ask"`; mail lists them, as before). `finish` works once, on an account just added: it never rewrites one
  in use, so the accounts that existed keep every setting they had.
- **Business or personal.** A business account answers whoever writes, with a cap per person and hour. A personal one
  keeps people waiting until the owner accepts them. Nobody to answer them is `owner_only`. In all three the owner still
  talks to the super-agent there: what is chosen is who answers the others (`contacts_agent_id`). A new account does
  not search the web until the owner turns it on.
- **Two kinds of agent, never mixed.** People are answered by an agent made for that, never by one of a project:
  `finish` refuses any other. An account a project agent already answers keeps it, and `channels.answerer` leaves an
  account in use to a new one without touching its other settings.
- **An agent made to serve.** The one offered is new, made in that same call and taken back if the save fails. It carries
  `serving`, set by the core alone: no edit, file or clone writes it or takes it off. With people it is the sealed agent
  of [D-014](#d-014), with what the owner allows one by one ([D-336](#d-336)), and nothing is allowed at first.
- **Its personality is the owner's text.** It is kept as the agent's words for other people (`others_guide`,
  [D-325](#d-325)), the only words of its own those turns read. A hat can fill that text in the panel, where the owner
  reads and edits it before saving: the core takes no hat here, so there is nothing to mark.
- **It knows no trade.** Nothing about bookings or orders is on, offered or said for a new account: what it does is what
  the owner tells it and the tools they give it.
- **It is closed with the owner too.** In their chat, a task or a routine it keeps the web and a question
  (`engine/serving.ts`), whatever its settings say, and reads no notes, chats, team, projects, hats, skills, files or the
  owner's own description. It opens no coding session and joins no group. Someone it talks to could otherwise leave
  words that a later turn of the owner's, with every tool, would act on.
- **It is not a teammate.** It is left out where an agent is picked for a chat, a group or a task, and of the team
  another agent reads. It is listed in Settings › Agents, and wherever who answers a channel is picked.

What the owner tells it in its chat does not reach people by itself: only what they save does ([D-325](#d-325)). Its
first words say so, and it writes the text for them to save.

**Two views, nothing removed.** An account's settings and the cards of a contact and a group open on the few things most
people change; **Advanced** shows all of them, as before. The browser remembers which one the person left. Where an
advanced value makes the short view untrue, it says so in a line that opens that part.

Rejected: a mark on any agent the owner has (it would lose its tools, or keep them), and wearing a hat with people: the
marks of [D-336](#d-336) belong to the agent and project that wear it, and its words would change under an account that
answers strangers.

Docs impact: updated `channels/*.mdx` and `reference/whats-new.mdx` under `apps/docs/src/content/docs/` in English
and Spanish.

<a id="d-339"></a>
## D-339 — 2026-12-24 — A hat is the owner's to put on, and an agent has a card instead of a prompt

The owner's words: the agent goes without a hat, and they choose to put one on. This amends [D-322](#d-322), where the
agent could change hats when the work called for it, and adds hats that belong to no project.

- **Only when asked.** The hat tool works in a turn only when the owner's own message there asks for a hat, or names one;
  an answer that would put one on by itself is refused with that reason. The owner's pickers (`threads.hat`, the "+", "@")
  and a hat given to a task or a routine are unchanged. Chats with outsiders keep [D-336](#d-336): the hats the owner
  marked there, and no others.
- **The owner's own hats** are kept like a project's, as an agent that no longer works, with no project. A project uses
  all of them, new ones included, or a chosen list; the ones it already had are its own and always there. `noPlace` is
  unchanged: a hat grants nothing, wherever it comes from. Only the owner's session writes them; a file is read into the
  editor and kept when they save it. Hats shared by a project or by somebody else are not imported.
- **Ready-made ones are never installed.** Eight are offered in the owner's language, each added by a press.
- **No prompt per agent.** Every agent runs on APX's instructions. What is its own is its name, face, voice where there is
  one, and `personality`. Text it has from before keeps counting, is shown in its card, and becomes a hat only when the
  owner says so: the hat is saved and in place before the text leaves the agent. An agent of a project that did not
  switch still writes its own, since that is what will be its hat.
- **A channel's agent has one personality, kept in one place**: the owner's words for people ([D-325](#d-325)), written
  in its card or on its account, or copied there from a hat and then theirs to change ([D-338](#d-338)). The marks of
  [D-336](#d-336) stay for a project's agent and that project's hats.
- **One card, from anywhere, by the agent's id** (`go.agent`). It replaces the dialog, the panel beside a chat and the tab
  of a project with one agent. It opens in the shared side drawer; a draft survives going from page to page.
- **The map of agents** ties an account to whoever answers people on it, not to who answers its owner: a line from the
  super-agent to every account said nothing.

Left out: hats shared between people, and choosing a hat for a call.

Docs impact: updated `concepts/hats.mdx`, `concepts/agents.mdx` and `channels/overview.mdx` under
`apps/docs/src/content/docs/` in English and Spanish.

<a id="d-340"></a>
## D-340 — 2026-12-25 — Attention knows no trade: whose it is may be left to the chat

The owner's words: cancelling an appointment is not something the system brings; it has to be more agnostic, done through
the agent's instructions and the tools it was given, and the risk is theirs. This amends [D-336](#d-336), whose locks
only fitted a service that knows people by a phone, a mail or a number.

- **A third answer to whose it is: `told`.** With `public` and `own` nothing changes. With `told` the agent fills in
  every input from the chat, a person's own ones too, and nobody checks that it is theirs. The screen says so before it is
  picked. APX's own check stays offered first wherever it can be made, and a reading tool never starts as `told`.
- **What cannot be undone is a warning, not a lock.** A change starts asking; the owner may let it go alone, tied to who
  writes or `told`. Moving money and writing to someone else in the owner's name still always ask (AGENTS.md rule 10).
- **Never written by an outsider, whoever allows it**: what runs or says where to look (a query, a command, a path, an
  address, a file), told by its name, by what is said of it or by what the tool says it runs, and any input whose parts
  are not all named. A value with a part its schema does not name is refused
  before the service hears of it.
- **Unchanged**: the tool pinned to what the owner saw, the caps, the cards, the record on the person's card, refusing
  files and hidden characters, and rooms, which get only what is public, reads and goes alone.
- **The agent is told which is which.** For a `told` tool its prompt says nobody checks, to ask for what its owner says
  first, and never to try numbers itself. That is guidance, not a guarantee.

These go by words, so a service that hides what it does behind harmless ones is not caught: the owner reads what it says
of itself before allowing it, as with any other. Money is also looked for in what the tool says it does ("cancels the
visit and refunds it").

Accepted by the owner: with `told`, someone who knows or guesses another person's number may read or change what is
theirs, on mail too, where the sender can be made up. The caps bound how many tries a day.

Rejected: flows for one trade (appointments, orders), and assuming a service ties an order to a phone.

Docs impact: updated `channels/overview.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-341"></a>
## D-341 — 2026-12-26 — Deleting an agent hands what it did to the super-agent

The owner's words: wherever an agent they delete was put, for whatever it was, put the super-agent, so nothing is left
without one. It replaces, for the owner's own delete, the refusal to archive an agent that answers an account.

- **`agents.archive` with `hand_over`**, the owner's alone, is what the panel sends, after a dialog that names what
  passes: the accounts it answers, its routines and its open tasks. Without it the refusal stays, so an agent, the
  terminal or a client never puts the super-agent in front of other people as a side effect.
- **A person or a room given to it goes back to who answers that account**, not to the super-agent: nobody is left
  unanswered, and permission to read a project ends with the agent that had it.
- **Nothing starts.** A task changes hands with its stand as it was; the super-agent does not begin all of them at once.
- **Flows are not rewritten.** A published step names its agent and its limits; changing who runs it on its own could
  give a step fed from outside more reach than the owner approved. An archived agent goes on in its steps.

Accounts made since [D-338](#d-338) do not offer the super-agent to answer people; one gets it this way only because the
owner said yes to a dialog that says so.

The agent's card lists only the chats the agent spoke in (`runs.chats`): one it took over from another is not its own.

Docs impact: updated `concepts/agents.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-342"></a>
## D-342 — 2026-12-26 — Chat windows in rows and columns, each with its side panel beside it

The owner's words: more than two chats side by side, dropped on every side of a window like the Claude desktop app;
a side panel opened from a window sits next to that window, not at the far right of the app; and a chat already in
split view is never offered split view again. Amends the first version (2.19.0: one row of up to three, lost on
reload, side panel at the page's edge).

- **A tree of rows and columns** (`shell/splitLayout.ts`, pure and unit-tested). Dropping near a window's edge splits
  that window on that side, which also covers "between two windows"; its middle opens the chat in that window's place
  (an open one trades places). With one window, the middle opens beside it, as before. Windows are positioned from the
  tree, not nested in it, so moving or splitting one never remounts a chat (drafts, scroll and composers stay).
- **The limit is room, not a number.** A window keeps at least 360 × 300 px (the chat's own minimum width) and at
  most six are open. An edge that would break that shows no mark; dropping there says there is no room and replaces
  the chat under the pointer. Menus grey out **Open in split view**. A window made smaller than the arrangement needs
  shows only the focused chat with a note, and the others come back with the room; phone width shows one, as before.
- **Moving and resizing**: a handle on each window's bar is dragged like a chat, or moved with the arrow keys (swaps
  with the neighbour on that side); each line between windows is a `ResizeHandle` (mouse, arrows, double-click resets).
  The line is 1px and nothing else: the handle lies over both windows, its grip shows on hover or focus. A gutter for
  the handle beside a coloured edge read as two bars. The active window is told by its row's grey, with no coloured
  outline; colour is for moving: while a chat is dragged, its window and the place it would take have a 1px frame on
  those same lines.
- **Side panels belong to a window.** The focused window's side panel is the one in `nav`; the others keep theirs in
  the split store, swapped in when focus moves. A window with its panel open asks for room for both, so the panel
  sits between it and the next window; when not every panel fits, the first windows in order keep that room and the
  others' panels lie over their chat below the window's bar, so focusing a window never moves the windows. Panel code reads `usePaneNav` (`shell/paneScope.ts`), which is
  `nav` for the focused window and the window's own state for the others. Closing a window closes its panel. The
  embedded browser is one native view, so it shows in one window at a time. Floating windows (`Drawer`: a task, an
  agent, a routine) stay at the page's edge: they are things of their own opened from many places (WORKFLOW.md,
  UI changes).
- **Kept per computer** in `localStorage` (`apx.splitWindows`): the tree and each window's open panel kind. The
  focused window comes from the address as before. A plain list of chat ids is read as one row; anything else
  unreadable opens one chat.
- **Menus**: a chat already open in a window is offered **Take out of split view** (when there are several), never
  **Open in split view**; the chat open alone is offered neither.

Rejected: nesting windows in DOM rows and columns (every split remounted chats and their side panels); one side panel
for all windows moving with focus (a window's browser or terminal vanished when typing in another); a fixed number of
windows (unreadable on a laptop, wasteful on a wide screen); moving `Drawer` windows into the split (they are not part
of a chat).

Docs impact: updated `concepts/conversations.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-343"></a>
## D-343 — 2026-12-26 — Writing about a stopped task takes its notice off

A task whose work stopped twice is left waiting for the owner by APX itself ([D-206](#d-206)). The owner wrote in the
task's own chat, the super-agent answered that nothing was pending, and the notice and **Waiting for you** stayed: only
an agent's `task_update awaits_owner:false` ended the wait.

- **The notice asks for attention, so attention ends it.** The owner's message about the task takes it off when the turn
  takes the message, whatever the agent does next (`engine/task-stuck.ts`). A card, a hold an agent
  set and a notice that asks something ("does it go on, or is it enough?") still need their answer ([D-326](#d-326)).
- **Whoever answers is told nobody is on it**, with what the notice said, and leaves the task going, closed or for
  later before answering.
- **It cannot be forgotten**: if nobody takes it up, APX asks its agent to go on once more, counting from the owner's
  message, and a new stop is a new notice.

Rejected: clearing every wait on any message (a question would vanish unanswered); starting the agent again with every
message (the owner may only be asking how it goes).

Docs impact: updated `office/tasks.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-344"></a>
## D-344 — 2026-12-26 — What an agent does for someone comes from the agent, and a channel's people are one list

The owner's words: the rights on a person's card were the old mechanics, "answer from my notes" was never understood, the
hours read the other way round in each screen, and making the agent that answers did it at once with no question. This
amends [D-338](#d-338) ("two views, nothing removed"), [D-337](#d-337) and the per-person rights of
[D-239](#d-239).

- **A new answering agent is asked about first.** A step takes its name, face and personality, or one that exists, and
  whether it gets the whole account or some contacts; the core makes and moves it in one call (`channels.answerer`) only
  on confirming. `channels.answerer_back` gives everything back, and removes the agent if it was made there and never
  used. Both are the owner's alone. Going back also closes an account that answered only the owner.
- **Whoever answered can be put back.** They stay in the picker until the settings close, the super-agent included, and
  the search says why it is not offered otherwise. New accounts still never offer it.
- **No fixed rights per person.** Appointments, orders, notes and hours by person leave the owner's view: someone who needs
  other treatment gets another agent. What was set stays, read by the core as before: a "no" for one person is never
  dropped, and shows under **Only for this person** with the way to leave it to the account. At the first start, once, a
  person's "yes" that every account of theirs already gives becomes the account's; nothing else moves, so nobody gains
  access to notes, projects or a calendar. An account's own booking and notes stay in Advanced only where they are on.
- **Two things stay by choice**: what the agent cannot solve reaching the owner as a task (one switch per account, the
  `requests` right under a name people understand; a new account starts with it on, so nothing asked is lost, and one
  that was there keeps what it had), and an agent reading its project for one person ([D-263](#d-263)),
  shown only where that agent has a project.
- **One question about time**, the same words on the account and on the card, with the hours beside it. An account with
  hours that answered at any time keeps them for its groups and its bookings, and says so.
- **One list of people.** Who waits, who is answered and who is blocked are lines of the same list, with one action by
  state. Approvals and Blocked are no longer parts of their own. A click opens the card there; leaving for the chat is a
  button. Forgetting says what goes and what stays.
- **An explanation is behind a "?"**, a slot of `SettingRow` and `Field` in `packages/ui`: hover, touch and keyboard. A line
  under a setting only says how it stands now.
- **A save carries only what the owner touched.** Rights are kept as edits one by one and dropped when back to what is
  saved, so a right taken away elsewhere while a screen is open is not given back by saving something else there.

Rejected: turning each old right into a tool of the agent by itself (it would give one person's grant to everyone that
agent answers), and dropping the old grants (orders would stop arriving).

Docs impact: updated `channels/overview.mdx`, `channels/email.mdx` and `reference/whats-new.mdx` under
`apps/docs/src/content/docs/` in English and Spanish.

<a id="d-345"></a>
## D-345 — 2026-12-26 — A wait can be settled, or taken off, where the owner sees it

A task waited on the owner because of a card in a routine's chat: the task had no way to that card, no way to say it did
not wait any more, and approving failed. A contact's requests offered "Reply" into an empty work chat.

- **The task shows what another chat asked for it.** `tasks.get` gives the owner the chat a hold was set from and the
  cards that same turn left open there. Only there: `taskWaiting`, which decides whether work goes on, still reads the
  task's own sessions, so a card elsewhere never blocks a task or lets it go on. A contact's chat is never offered this way.
- **"Not waiting for me" is the owner's word**, the `awaits_owner: false` that already resumed idle work. A question of the
  task still open keeps it waiting, and the owner is told.
- **What a person asked is given out, not "done".** It becomes a task with a project and an agent, or is answered in
  that person's chat. It stays the owner's until then: APX does not hand it to an agent by itself.
- **One browser that cannot be read does not hide a login in another.** A closed Firefox leaves its database in WAL mode
  with no WAL file, which a read-only connection cannot open; APX's own copy is opened to write.
- **A voice message on the phone is words**, as in the panel. Its audio is sent only when the owner sends before the words
  are there, and stays attached only when nothing could transcribe it.

Docs impact: updated `office/tasks.mdx` and `devices/phone.mdx` under `apps/docs/src/content/docs/` in English and Spanish.

<a id="d-346"></a>
## D-346 — 2026-12-26 — APX uses its Chrome tabs again and closes the ones it opened

Each chat opened its own tab in the owner's Chrome and nothing closed them: in one week, 61 tabs from 26 chats, 34 of
them on one site. A tab also stayed marked as its first agent's after the turn ended, so no other agent could use it.

- **A turn holds the tabs it uses and lets them go at its end**, as in APX's own browser (`browser.hold`, now told to
  the Chrome node too). A tab let go is anyone's; when the core goes away, all are.
- **An agent's `browser.open` first looks in the APX group** (`apps/terminal/src/chrome-host/tabs.ts`): a free tab showing
  that page, else a free one APX opened on that site. It is taken before anything is awaited, so two agents never get
  the same one. The owner's own "open" always makes a new tab.
- **A tab APX opened closes after 15 idle minutes** (the headless browser's time), unless its page is visible, the owner
  took it over, or something was typed and the page has not moved on since: a draft is often left for them to send.
- **A tab the owner moved into the group is theirs**: used only for the page it already shows, not reloaded, never
  closed. After the host restarts (Chrome restarted) APX no longer knows which tabs it opened, and treats all as theirs.
- **One group in the browser**, not one per window (extension 0.3.1).

Rejected: closing tabs as each turn ends (the owner is often sent to look at them), a hard cap on tabs (it would close
one in use or refuse work), and sending any free tab to any site (it loses the page a chat may go back to).

Docs impact: updated `office/browser.mdx` under `apps/docs/src/content/docs/` in English and Spanish, and
`apps/chrome-extension/README.md` with its Spanish version.

<a id="d-347"></a>
## D-347 — 2026-12-26 — An account is set up by chatting, and its tools are its own

The owner's words: there was nowhere in the channel to click and chat with the agent to set it up; the tools should be
the channel's, at hand there, so any agent can use them and changing the agent is easy. This amends
[D-336](#d-336) (grants held only by an agent) and [D-338](#d-338) (what was said in the chat of an answering agent had
to be pasted in the settings).

- **A grant is held by an agent or by an account** (`channel:<id>` in `attention_tools`). In an account's chats the
  account's grants come first and the answering agent's are added; everything D-336 checks holds for both. An account
  may take a service of any project, and the grant keeps which one. Removing the account removes them, since ids are
  used again. An agent starting to answer someone on an account with tools is the owner's to say, as it was for an agent.
- **One chat per account sets it up**, with whoever answers people there, opened from the account's settings, header or
  menu (`channels.setup`). It is a chat of the owner's: another agent answering there gets a new one.
- **The agent looks and proposes; only the owner's button applies.** Two tools exist in that chat alone, so no other turn
  carries them: `channel_setup` reads, `channel_propose` leaves a card with what goes alone, what asks first, what it will
  know, its rules and what cannot be done. `channels.setup.apply` refuses agents, outside apps and channels.
- **What is applied is what was read.** The card holds each tool as it was (`seen`) and the account's settings it was made
  on: a tool that changed stays out and says so, settings changed since refuse the card. The agent chooses only alone or
  ask; whose data a tool touches comes from the core's own suggestion, and what needs the owner's word (a proof, an input
  it needs, letting go alone what cannot be undone) stays out until they decide it by hand.
- **Appointments can be proposed**, booked or left to confirm, with the limits of [D-239](#d-239) unchanged. An account
  that answered at any time goes on so: the hours given are for the appointments.
- **The settings always open on the short view.** Advanced is for that visit and is not kept.

Rejected: letting the agent apply it when the owner says yes in words (what other people write can reach that chat), and
moving the tools agents already had to their accounts (one may answer several).

Docs impact: updated `channels/overview.mdx` and `reference/whats-new.mdx` under `apps/docs/src/content/docs/` in English
and Spanish.

<a id="d-348"></a>
## D-348 — 2026-12-26 — Who waits for the owner is answered where it waits, page included

The owner's words: an agent asked them into a browser tab and there was no way in, only a link to `127.0.0.1` that their
phone cannot open; a task said "answer Roby" when the one waiting was another agent; the notice stayed after they had
answered. Amends [D-331](#d-331), [D-326](#d-326), [D-332](#d-332) and [D-345](#d-345).

- **The owner writes to who works a task, in its own chat**, however the task stands ([D-355](#d-355)). The core decides
  it (`ownerTalksTo`); the task keeps their words under what they asked, so neither it nor the super-agent misses them.
- **The task's notice says what the agent that waits asks**, with one button that goes to answer it in the task's chat.
- **Words in the chat a hold was left from end that hold**, from any screen. A card is still answered on the card.
- **`browser_handoff` leaves a durable card with its tab**, like a question: it outlives a restart, waits 20 minutes and
  shows in the chat, the task, the Inbox and the phone. `browser.enter` takes the owner to the tab, and opens it again in
  the agent's own profile when it was closed. Done over the page, Done on the card and an answer in words are one answer,
  and each gives the tab back.
- **The phone shows the agent's own browser**, picture by picture through `browser.frame`, with the owner's touches and
  typing through `browser.input`; the page takes the phone's size meanwhile. An address of the computer itself is never
  opened in the phone's browser. Their own Chrome and an agent's whole computer are only shown on the computer.
- **The super-agent gives a link to that chat** (`apx:chat/<id>`), never "look for its session".

Rejected: a tunnel from the phone to the computer's ports (it would open every local service, and the agent's sign-ins
are in its browser, not in the phone's), and a copy of the page's address in the phone (another session, another tab).

Docs impact: updated `office/browser.mdx`, `office/tasks.mdx`, `devices/phone.mdx` and `reference/whats-new.mdx` under
`apps/docs/src/content/docs/` in English and Spanish.

<a id="d-349"></a>
## D-349 — 2026-12-27 — A hat asked for in a chat is made there, and its card goes on from it
*Amended by [D-365](#d-365): whether the owner asked is read by meaning, in any words.*

The owner's words: they asked the super-agent for a hat and got a `.md` file to import, because it had no way to make one;
asked outright it should make it, and still send the card of the one made, with a button to start a session with an agent
or put it on the agent that can wear it; the card that asks to save is for the rest. The phone had no hats. Amends
[D-322](#d-322) (no agent writes what another one is told).

- **Asked for, it is saved at once.** `hat_write` saves when the agent says it was asked (`asked`) and the core finds the
  owner's own words asking for a hat in this turn or the message before it, with nothing from outside in the turn.
  Anything else leaves a card that only the owner's **Save** (`hats.accept`) turns into a hat.
- **The super-agent and a project's one agent have the tool**, in the owner's own chats and behind `tool_search`.
- **The card shows the whole text**, what is saved is what it shows, and a hat changed since refuses an older card.
- **A saved card goes on.** It starts a session with an agent that can wear the hat, or puts it on the agent of that chat.
  Doing so lets that project use it. Putting one on stays the owner's: the button is theirs.
- **`start_session` takes a hat as who works**, so the same message can ask for the hat and for the work.
- **An order for a session typed in a hurry is one**: "incia una sesión nueva" after something else, without accents.
  A sentence that tells what something does ("el login valida y crea una sesión nueva") still is not.
- **The phone has Hats** in its menu, with the calls the panel uses.

Rejected: a permission card before saving (the hat's own card is what they read), and saving the agent's own ideas with an
Undo (what a hat says is followed as the owner's words).

Docs impact: updated `concepts/hats.mdx`, `devices/phone.mdx` and `reference/whats-new.mdx` under
`apps/docs/src/content/docs/` in English and Spanish.

<a id="d-350"></a>
## D-350 — 2026-12-27 — Hats are imported, reviewed and turned off, and a saved one takes one line

The owner's words: the ready hats filled their list and were too few; several projects had the same "QA Engineer"; the
card of a hat they had saved stayed as big as before with buttons of its own, and the super-agent asked them to write
"done" to go on. Amends [D-349](#d-349).

- **The ready ones live in the core, in English**, one list for the panel, the phone, the Marketplace and `hat_write`.
  `hats.add` saves several, all or none.
- **Off is kept and offered nowhere.** A chat that already wears it keeps it: turning one off never changes work that is
  under way. Lists drop it in the core, so no client decides it.
- **The super-agent tidies them, a project's own too**, because reviewing them is what the owner asks it for. Removing
  asks every time, once for all of them; a project's is archived, not deleted.
- **What the owner asked for is saved at once also in a chat that read something from outside before.** Only what this
  very turn read makes it wait on a card: the hat's text could come from it.
- **Saving from the card wakes the agent** when the owner had asked for the hat, as connecting an app from a card does.
  Its own idea, saved, is only saved.
- **Saved, the card is one line.** What to do with it is in its menu; how it works is on its page.
- **A hat lists only the skills it adds.** APX's own guides, and the ones v1 wrote into every agent, are always there: a
  hat neither shows nor keeps them, and saving one drops them from its file.
- **One hat serves several projects.** `hat_write` takes all of them in one call, and a review joins the repeated ones by
  default: what is particular to a project is in its own notes. The replaced ones are deleted, on one card, or with none in total.
- **"Do it" is still about the hats they brought up.** Asking is read from the owner's last messages, not only the
  newest, and the turn a saved card starts goes on with it: nobody has to write a sentence for the agent.
- **A turn says once what it did to each hat**: one card per hat it wrote, saved or updated, and one list (`hat_list`)
  for the ones added, updated, turned on or off and deleted.

<a id="d-351"></a>
## D-351 — 2026-12-27 — A page this computer serves to itself opens from any of the owner's devices

The owner's words: an agent's preview opened a window apart, with an address their phone cannot reach; it should open
beside the chat, and from the phone at a remote link, without the agent having to know or say it.

- **The app decides where, when the link is pressed.** Agents go on writing `http://127.0.0.1:…`. On the computer it opens
  in APX's browser, with the owner's own one beside it. From another device `pages.open` gives an address that works there.
- **Only on the owner's tailnet, never public.** `tailscale serve` on a port nothing else uses there: one already served
  may have Funnel on, so it is neither reused nor closed. With no tailnet the person is told what to turn on.
- **Only what answers as a web page**, only this computer's own addresses, and only when the owner presses it: the method
  is not for agents. It stops being served twelve hours after it was last opened, when the core starts, and when access
  leaves the tailnet.
- **A link to the owner's own network** (a tailnet or home address) opens beside the chat the same way, as it is written.
- **A restart of APX starts them again.** A background command seen taking connections is started by the next core, as it
  was and with the time it had left. Only one plain command: several in one line would repeat the others, and what opens
  the computer to the internet is for an agent to start, asked.
- **One that is not running says so** instead of an error page.

<a id="d-352"></a>
## D-352 — 2026-12-27 — From a task, the whole chat of who works it, never another's

The owner's words: the box in a task shows the answer but not the browser its agent asks them into; "see where it asked"
led to a routine that had nothing to do with it. Amends [D-332](#d-332) and [D-348](#d-348).

- **The chat of who works it is in the task, whole**, its browser and files included ([D-355](#d-355)).
- **A wait left from another chat leads to the chat of who works the task.** The chat it was left from is offered only
  when nobody works the task yet.

<a id="d-353"></a>
## D-353 — 2026-12-27 — The web an account opens to others can be a few sites, and its agent proposes it

The owner's words: asked to let the members look at the issues, only on GitHub and the docs, the agent answered that it
could not; the same for answering only a real @mention. Amends [D-059](#d-059) and [D-347](#d-347).

- **A list of sites per account** (`web_sites`): `only` these, and `never` those. A site is a domain with its subdomains,
  or a part of it by path. It is checked in the search's results and at every hop of a read, not left to the model.
- **It holds in the chats with other people**, whoever wrote in them. The owner's own chats and tools are not limited.
- **What cannot be told apart is closed**: a path that hides where it goes, or a site that cannot be read, never opens.
- **The card carries both**: who may search and where, and answering in groups only when called, by which names. No names
  is only a real @mention or a reply. They apply with the owner's button, as everything on it, and a card made before the
  owner changed any of them is refused. A super-agent still cannot open the web of an account by itself.
- **On Discord the bot's own role is the bot.** Discord offers both under one name, so without names a member who picked the
  role got no answer.

Docs impact: updated `channels/overview.mdx` and `channels/discord-slack.mdx` under `apps/docs/src/content/docs/` in
English and Spanish.

<a id="d-354"></a>
## D-354 — 2026-12-27 — A task goes on in the chat that works it, never in an engine session that helped

An agent working a task asked a Claude Code session of its own for a review. Once it delivered, APX kept telling that
session "your task is still in progress, close it with task_close", and told the owner the task had stopped while the
agent was working it elsewhere. Amends [D-162](#d-162).

- **Going on by parts and the stall watch use the task's main session.** An engine's session on the task is a helper: its
  answer already went back to the chat that asked.
- **An engine session still gets no task tools** ([D-313](#d-313)). Giving it `task_close` would have let a reviewer
  close a task whose release was still running.

Docs impact: none; the guides already say a task is worked in its own chat.

<a id="d-355"></a>
## D-355 — 2026-12-27 — A task is one screen, its summary and its chat, and its state is a button

The owner's words: "it is a mess: I open the task, it says go on, I press it and it gets stuck; below there is a chat I do
not understand and it also says open chat"; "it is one thing: I create a task, I manage it, and the chats run behind";
"there is no button to do something and change its state". A task had four doors to three chats: its work, a chat about
it, a loose one, and a log. Amends [D-326](#d-326), [D-331](#d-331), [D-332](#d-332), [D-334](#d-334),
[D-348](#d-348) and [D-352](#d-352).

- **One screen, two views: Summary and Chat.** The chat is the one of who works the task; the super-agent's until
  somebody takes it, or while it is a proposal. One rule says which (`talkOf`), the same for the panel and the phone.
- **Its box can always be written in, and says what the words will do.** The core lets the owner write in that one chat
  however the task stands: stopped, it resumes; not begun or for later, it starts; delivered, it goes back to work with
  the changes; ended, it is answered and stays ended. Their own words there are the "go on" that [D-326](#d-326) asks for.
- **How it stands is always said, in the same words everywhere**, and grouped by whose turn it is: your turn (needs you,
  to review, proposal), under way (in progress, until a date), not moving (starts on a date, stopped since, not started).
  One rule decides it (`standsAs`) for rows, head, chips and phone. "In progress" and not "working": a task may be active
  only to take what comes each day.
- **The state is the button that changes it**, with the likeliest step beside it (Stop, Resume, Start, Accept, Approve,
  Reopen). `actsOf` lists them for both apps.
- **The owner's yes starts it.** Starting an idea takes its title when it has no more: an idea is a title and a line, and
  is added so. An ended task they open again goes on with its agent, however it ended. An agent or an outside app doing
  either starts nothing by itself, as before.
- **What waits for them comes first, with one box to answer in.** Words written there while who works the task waits on
  one question are its answer, as its card's are, and the same turn goes on; with files or too long for an answer, they
  take that turn's place. An approval is given on its card, and several questions open are answered each on its own.
- **Going to a loose chat is in the "…" menu**, for whoever wants it. The log screen and "See the work" are gone: each done
  stage opens the chat where it was done.
- **On the phone, back from a task's chat is always to the task**, also when a notice opened the chat.
- **The chat's box has no line over it**: what is behind fades out, as on the phone.

Rejected: a sixth list by state (whose turn it is says more in three groups); writing to an ended task opening it again (a
thank-you would start work).

Docs impact: updated `office/tasks.mdx`, `office/chat.mdx` and `devices/phone.mdx` under `apps/docs/src/content/docs/` in
English and Spanish.

<a id="d-356"></a>
## D-356 — 2026-12-28 — A word can confirm one near miss when no skill clears the semantic bars

Amends [D-051](#d-051). An automatically discovered collection can fill the 30 catalog lines before an installed
skill gets a description. Give project skills and then skills installed in APX first claim, without changing the
limits or using recent activity in the cached prefix.

On a short request the right description can fall just below 0.50. Lowering that bar for everyone also surfaced
unrelated guides sharing a format. Keep regular matches unchanged. Only on an empty pick, allow one suggestion
with both semantic evidence and a matching topic word in the name or description. At lower similarities require
agreement between the two rankings, a raw lead and a repeated term. See `skills/picker.ts` for the bars. These are
heuristics, not calibrated probabilities. Keep the actual similarity in the trace. No extra embedding call, chat
history, skill body, or change in who gets a pick.

Docs impact: updated `extend/skills.mdx` in English and Spanish for catalog priority. The suggestion remains optional.

<a id="d-357"></a>
## D-357 — 2026-12-28 — What the owner asks to be told shows on their devices, and the phone hears the core with no push service

"Remind me in ten minutes" ended as a line in a chat or a tray notice: with the app closed and no Firebase build nothing
reached the phone, and nothing sounded like an alarm anywhere.

- **It is a notice, with one short sound.** "Tell me" means being told, not woken: only one asked for as an alarm
  (`insist`) goes on until it is stopped, with a stop button in every window, over the phone's lock screen, and a sound
  the owner picks per device. The first version rang for all of them and was taken back the same day.
- **The bell is only for what was asked for.** Ordinary news (a chat that ended) keeps the app's icon, whether APX is
  open on the phone or not, and comes ten seconds later so one read on the computer never shows.
- **`alarm` is a tool of its own** (`alarms.*`): words, a time or now, and where (`all`, `phone`, `computer`). No model
  runs at that time; `chat_followup` stays for coming back to check or do something. Only chats that work for the owner
  may use it, never a contact's or an outside app's.
- **It rings by a timer of its own** (`engine/alarms.ts`), not the office tick, as a tray notice with `rings`. It rings
  in quiet hours when it follows the owner's word; one an agent set by itself stays silent then. More than an hour late
  (APX was off) it is told and does not ring. Stopping it on one device stops it on every one.
- **The phone keeps the pending ones in Android's own alarm clock**, so they ring on time asleep or out of reach.
- **The phone stays connected with the app closed** (`AlertService`, on until the owner turns it off; it shows nothing
  without the system's notification permission): one socket to
  the core that carries only the events it names (`events` in the hello frame), never the stream of a turn. It replaces
  neither Expo push nor ntfy.

Rejected: Firebase as a requirement (an outside account to be told by one's own computer); a task per reminder (it fills
the board with things that are not work); polling every fifteen minutes (late for "in ten minutes").

Docs impact: updated `devices/phone.mdx` and `office/secretary.mdx` in English and Spanish.

<a id="d-358"></a>
## D-358 — 2026-12-28 — Carry one skill name on a short follow-up with no match

Amends [D-356](#d-356). An elliptical request like “And in German?” loses its subject in isolation. If it has no
pick of its own, allow a single previous pick as a suggestion only. Use the adjacent visible completed turn by the
same agent in the same chat, both owner messages. Recheck availability and keep the current raw score. Do not
chain continuations, re-embed history or insert a body on the strength of the previous turn. A suggestion still
leaves the agent to read the guide and check the project's current references.

Docs impact: updated `extend/skills.mdx` in English and Spanish.

<a id="d-359"></a>
## D-359 — 2026-12-20 — Run automatic verification only on main

Avoid repeating full CI on a branch, its PR and the merge. Require local affected checks before the PR.
Only pushes to main (including merges) automatically run verify. Windows diagnostics remain available manually.
Cross-platform failures may surface after merge; never tag until verify passes for that exact commit.

<a id="d-360"></a>
## D-360 — 2026-12-28 — A saved key is used by its name in the owner's Chrome and for a new channel
Amends D-193, D-226 and D-138. The owner keeps keys in Variables and asks an agent to do the whole job: sign in to a
site, connect a mailbox. In their own Chrome `browser_sign_in` refused, and a new account was theirs to connect, so the
agent stopped with the key one step away. They asked that an agent use a variable anywhere without reading it.

- **In the owner's Chrome.** `browser.fill_secret` also goes to the Chrome node, only for the owner's own work
  (D-265), with every check D-193 makes: exact origin, frame, field kind, leak scan, and the owner's card on a site not
  marked for that variable. The chat stops the tab's screencast and shows stills with the field covered.
- **Sending the form.** D-226 stands for a password Chrome filled or the owner typed. A field APX filled from a variable
  in that document does not count, so the agent sends that form; another password in it still leaves it to the owner.
- **A new channel.** `channels.add` and `channels.finish` are offered in `apx_settings`, each on the owner's card in
  every mode. The sign-in is `secret://NAME`, one part a line; the core puts the values in, and a `login` variable
  gives a mailbox its user too. The card names the variables and where they go. A pasted value is refused before the
  card, as are APX's own keys, and WhatsApp and iMessage, which the owner links by hand. An account that does not
  connect is taken out. Until it is finished only the owner is answered there.
- **Going to Chrome.** On macOS an extension that focuses its window leaves Chrome behind the app in front. The Chrome
  host opens the browser that started it, only when the owner asks for the tab. The host ends when the core comes back
  with other code, so Chrome starts it again with what is installed.

Rejected: showing the value to the agent to paste (it would reach the model and the transcript); typing it key by key
(the page may move the focus). Known limit: a sign-in window a page opens outside the APX group is not reached.

Docs impact: updated office/browser, reference on variables and channels/overview in English and Spanish, the
extension's text, the variables skill and the news entry.

<a id="d-361"></a>
## D-361 — 2026-12-29 — An archived chat is read until it is unarchived
Archiving only took a chat out of the lists: open, it looked like any other, and what the owner wrote there went on in
a chat they could no longer see in the Inbox. They asked for a notice, and to unarchive before going on.

- In the panel and on the phone, a notice with **Unarchive** takes the composer's place. The transcript stays as it is.
- Only once nothing is under way: a chat archived while its agent works, waits its turn or asks something keeps the
  composer, with Stop and the answer to give, until that ends. An agent told to archive its own chat ends its turn.
- The core does not refuse a message there: a contact, a routine or a teammate may still write to an archived chat, and
  so may `apx chat --thread`. Rejected: unarchiving by itself on the first message, since an old chat opened to look
  something up would come back to the lists by accident.
- `apx_settings` names archiving a chat in its description: an agent asked to archive its own searched for it, found
  nothing and wrote a script.
- A contact's chat and a task's keep their own box: there the owner writes to a person, or to who works the task.

Docs impact: updated office/chat and devices/phone in English and Spanish.

<a id="d-362"></a>
## D-362 — 2026-12-30 — Sessions message each other, whatever the owner's words
*Amended by [D-366](#d-366): APX also writes first to a session that runs outside it.*
*Amended by [D-365](#d-365): the same reading, not a phrase list, now decides on work apart.*

Amends D-313. A message from Home or Claude Code to another session needed the owner's current message to match a list
of phrasings in Spanish and English, and no outside content in the turn. "Probá hablar con las otras sesiones" did not
match, any other language never did, and in total Home could not send at all, since something from outside is nearly
always in its context. The owner asked that any agent message any session and that each message say who sent it.

- **The model decides, the core checks facts.** No wording is read. The core still refuses a chat that is a contact's,
  a room's, an outside app's, a delegated worker's or a task's record, one being moved, a stopped task and a chat the
  owner stopped. An agent whose rules keep it from acting outside stays in its project.
- **Any project.** Home and every chat of the owner's reach each other, with or without a project. `list_sessions`
  takes a project or `all`.
- **Outside content is told, not blocked.** A message written after reading some reaches the other session as untrusted
  (`origin.outside`), as a session's brief already did ([D-322](#d-322)). It gives nothing the sender did not have: the
  receiving turn is a teammate's, never the owner's, and asks before strong actions as its mode says.
- **One round trip.** The turn that answers a message, and the one that hears the reply, have no session tools: two
  agents cannot keep a conversation going. One message per chat and turn.
- **Who and from where.** The author carries the sender's name, its chat's name and project, and the way into it.
- **Apps outside APX** (Claude Code or Codex in a terminal or their own app) write with `apx message`, which connects as
  an agent client and signs with `threads.send` `from`. The words are never the owner's and stay marked as outside
  content, so strong actions still ask; but the agent answers them as a colleague's, since the owner runs that session
  on this computer. An app with a key of its own (`client:`) stays an outside app's request. The answer is printed
  there. APX cannot start a conversation with a session that runs outside it.

Rejected: more phrases, or a model that classifies the request (a second guess at what the agent already understood);
a card per message (the owner would carry the conversation themselves).

Docs impact: updated office/secretary and reference/cli in English and Spanish, rules/PROMPT_SIZE.md and the `apx` skill.

<a id="d-363"></a>
## D-363 — 2026-12-30 — On Instagram a chat is a person, and the super-agent sets an account up
One chat per commenter is replaced by one per post in [D-364](#d-364); the rest stands.

Amends D-088, D-336 and D-347. Comments shared one draft-only room per post, so the owner saw a post's chat instead of a
person's, and a reply could be read but never published. And asked to set a channel up, the super-agent did not know how:
the setup tools lived only in the account's own chat.

- **One chat per commenter.** The conversation is the author's id. Each comment is a message whose first line names the
  post, the comment, the one it answers and, when known, the post's link; the panel and the phone show only the words.
  Rooms that held a post's comments stay as they were, to read.
- **Its reply.** Each comment gets its own suggestion, answering that comment. The owner publishes, edits or discards it.
  Publishing uses the account's access token, an optional fourth part of the sign-in kept as a secret; without it the
  reply is only a draft, whatever the owner chose.
- **The choice** is shown first, published without asking, or not answered, on the account. The default is shown first.
  Changing it carries over to the people who only write on that account.
- **What it may read** before replying is what the account allows people, and the web when its research is for everyone.
  Never the owner's chats. What it says is public, so the account's notes for rooms join the ones for people.
- **Setup from the owner's chat.** The super-agent has `channel_setup` and `channel_propose` in a chat of the owner,
  naming the account. The card and its **Turn it on** stay the owner's; no agent allows a tool or publishes by itself.
- **What it can use**, in the panel, opens inside the settings with a way back. A service's tools are searchable, with
  those that only read first; those that change things and those that cannot be added are folded.

Rejected: a chat per post with everyone in it (nobody is remembered from one post to the next); publishing by default
(a wrong public reply is seen by everyone before the owner is).

Docs impact: updated channels/overview in English and Spanish, the channels and variables skills, the ingress rule and
the news entry.

<a id="d-364"></a>
## D-364 — 2026-12-31 — On Instagram a chat is a post, with each comment's reply under it
Amends D-363. With a chat per commenter the owner had to open one chat per person to go through what was said on a single
reel, and could not see who was answering whom.

- **One chat per post.** The conversation is the post's id and the chat belongs to nobody in particular: it has no person.
  Its title is the first line of the post's text, when Instagram gives it. The same person on two posts is in two chats,
  and stays one contact, with one set of notes.
- **Each comment has its own reply.** A suggestion carries the id of the comment it answers, and the panel shows it under
  that comment, to publish, edit or discard on its own. The chat has no box to write in.
- **Nothing is published without a comment to go under.** What a turn says in that chat never goes out, and neither does
  anything written to the chat as a whole. Only a reply tied to a comment does.
- **Rights are the author's.** A reply is drafted as that person's: their notes, their agent, whether they are blocked. The
  other comments are given as context, and the agent is told to answer only the one.
- **Shown first means everyone.** The account's choice decides, whatever was set for a person. Publishing without asking
  sends the same written reply, and one the agent left for the owner still waits.
- **An answer hangs from its comment.** Someone's answer to another comment is shown under that comment, as the reply is,
  never after it: a post is not a conversation. An answer to an answer stays under the first one, as Instagram has it.
  One whose comment APX never got stands on its own and says so. The phone shows the same, with the same choices.
- **What there was moves.** When the core starts, comments kept per person go to their posts' chats with their drafts,
  notices and published replies. So do the ones of the account's one chat for all comments, where the agent wrote its
  drafts as messages: each becomes the draft of its comment, and who wrote becomes a contact. A chat left empty is
  removed, or archived when it had turns; one with anything else in it stays.

Rejected: keeping a chat per person beside the one per post (the same comment to answer in two places); a general box that
answers the last comment (a reply under the wrong comment is public before anyone notices).

Docs impact: updated channels/overview in English and Spanish, the channels skill, the ingress rule and the news entry.

<a id="d-365"></a>
## D-365 — 2026-12-31 — Home is a chat like any other, and what the owner asks for is read by its meaning

Amends [D-322](#d-322), [D-349](#d-349) and [D-362](#d-362). The owner works in Home all day so as not to look for chats.
There, "start the session on your own", with the hat already saved, left a card: no phrase of the list matched it. Hats
could be put on in Home only by the super-agent, found by its factory id, and other agents of the base project had none.
The phone did not offer the base project at all. The owner's rule: the same agent, permissions and tools in Home and in
a session apart.

- **Home limits nothing.** Its one line in the prompt says so: any project, any size, and work goes apart when the owner
  asks or accepts a card. It used to say that a project's work leaves Home.
- **Asking is a meaning.** The agent says `asked` on the call, and a light model of the owner's reads only their words,
  with what the assistant had said just before, and answers whether they told it to do that action (`ownerMeant` in
  `engine/owner-meant.ts`). It covers sessions, tasks, delegating, fan-outs, saving a hat and a yes to an open card, in
  any language, dictated or misspelled.
- **What does not authorize**: a no, taking it back, a mention, a question, a passing idea, asking the assistant to do it
  itself, and what they paste or retell from somebody else. Those leave the card. So does anything the agent offers
  unasked. The words of a page, a mail, another agent or an outside app are never given to the reader as the owner's.
- **The reader never blocks and never widens.** With no light model, or an answer that is not one of the two, the agent's
  own `asked` counts only when the owner's words started the turn and nothing from outside was read in it. Every
  permission, confirmation after outside content and "Don't ask again" stays as it was.
- **It lasts through Save.** A turn that goes on after the owner saves a hat reads the order that asked for it, so the
  session they had asked for starts without asking again.
- **Every agent of the base project wears hats**, in Home, in a chat of its own and on a card (`offersHats` and
  `isHomeHatChat` in the protocol, by project and not by id). The base project is a place like the others: a hat can be
  let in or taken out of it (`projects.hats_pick`, `hat_base` on the hat), and it starts with all of them, as Home did.
- **A card shows the hat's drawing** beside the agent, also while folded, on the panel and the phone.

What still depends on where: `delegate` from Home to a project's agent opens the owner's session there; Home answers an
unasked call with the card itself, and other chats with a text that says how to offer one; "Don't ask again" is Home's;
stopping or letting a task go on from words is still a list (`holdAsked`), where a miss only asks.

Rejected: more phrases; the agent quoting the owner's words as proof (dictation and paraphrase fail it, and a quote
proves nothing about what was meant); trusting the agent's `asked` alone (a page it read could have it say so).
D-322 had rejected a model call here for its cost: it is one short call, only when work would go apart, and the list it
replaces failed on the owner's own words.

Docs impact: updated concepts/hats, office/chat and office/tasks in English and Spanish, the `apx-hats`
skill and rules/PROMPT_SIZE.md.

<a id="d-366"></a>
## D-366 — 2026-12-31 — The owner's sessions in other programs are read and written to from APX

Amends D-023 and D-362. The owner asked an agent to write to a session of Claude Desktop and it had no way to; picking an
engine under External sessions only narrowed the Inbox, so their own sessions there were out of sight.

- **One interface for every program** (`apps/core/src/outside/`): what it is called, its sessions, their turns, and, if
  it can be known, whether somebody has one open and how to message it. Claude and Codex read their own files; any ACP
  agent, also one the owner adds, answers `session/list` and `session/load`. Tools, methods and screens ask the
  interface and name no program.
- **An outside session becomes a chat** the first time it is opened or written to, on its own conversation
  (`bringSession`). What is said later in the program is added when the chat is looked at or messaged
  (`sessions.refresh`), so the owner reads both sides here.
- **Open there, it is messaged there.** Two processes on one conversation lose each other's words. While a program has
  the session open, the turn hands it the message and waits for its answer in the program's own transcript
  (`throughOpenSession`): Claude through `SendMessage` to the session's address, from a short session of the smallest
  model whose text and destination APX sets in a hook; Codex through `codex queue`. Closed, the engine resumes it.
- **That conversation or none.** A chat brought in never falls back to a new session when its own cannot be loaded.
- **Signed.** The message says which agent wrote it and that APX passes the answer on; the owner's own words in the chat
  say they come from it. Nothing is ever typed into another program's window.
- **Who may.** Home, and an owner's open session whose agent may act outside, as with chats of other projects.
- **A session delegated from another chat** is written to from the chat that opened it, which is where it answers.

Not reachable: Claude Desktop's Chat and Cowork, and Antigravity's chats started outside APX. They offer other programs
no list and no way in. Rejected: driving their windows (it takes the owner's screen, and types as the owner); resuming
an open session in a second process.

A result Claude Code gives for a command cut in an earlier turn is no longer taken as the answer: the turn ended with no
message while the real answer came right after.

Docs impact: updated office/code, office/secretary and concepts/conversations in English and Spanish.
