# Guardrails profile — APX v2

Mode: **personal** (owner-operated; stricter anyway around secrets, the embedded browser and anything that sends
messages or spends money on the owner's behalf).

| Aspect | Value |
|---|---|
| Runtime | Node ≥ 24.11 (`.nvmrc`), ESM, TypeScript run natively (type stripping) |
| Language | TypeScript strict, `erasableSyntaxOnly`, `noUncheckedIndexedAccess`, TS 7 compiler |
| Package manager | pnpm 11 workspaces (`apps/*`, `packages/*`), one lockfile |
| Surfaces | core (daemon), terminal (CLI), web (React 19 + Vite 8), desktop (Electron), mobile (Expo, Android), docs (Astro) |
| Contract | `packages/protocol` (zod) — HTTP `/rpc/<method>` + WS frames; platforms' webhooks reach a listener of their own outside it (`apps/core/src/transport/hooks.ts`, [D-139](DECISIONS.md#d-139)) |
| Persistence | SQLite (`node:sqlite`, WAL) in `~/.apx/v2/apx.db`; append-only migrations in `apps/core/src/db/migrations.ts` |
| Auth | loopback by default; browser origins limited to the panel's own (`transport/guard.ts`); `APX_TOKEN` required off-loopback (HTTP header or WS `?token=`); a paired device (`apx pair`, `devices.*`) carries its own token, which passes like the core's; the restricted public listener (`transport/hooks.ts`) requires a distinct revocable bearer per registered Flow route; only configured LINE/Teams routes delegate authentication to their adapter's native JWT/HMAC over original bytes, and explicitly published read-only widgets/static kit need no bearer. See [Public ingress](PUBLIC_INGRESS.md) |
| Agentic surfaces | harnesses: our own tool loop over providers (OpenAI-compatible, Anthropic Messages, ChatGPT plan), Claude Code, Codex and ACP agents; browser and computer tools via the desktop node; widgets (sandboxed iframes); delegation between agents (a2a sub-threads) |
| Tests | `node:test` (packages, `scripts/`, mobile logic), Jest Expo + React Native Testing Library (mounted mobile hooks/screens), Playwright (`e2e/`, web and desktop) |
| Lint / format | Biome 2 |
| CI / deploy | GitHub Actions: `verify.yml` (preflight, e2e, desktop e2e, perf), `release.yml` (`v2.*` tags build installers, bundles, APK), `site.yml` (docs site) |

<a id="gates"></a>
## Gates (mechanically enforced)

| Gate | Command | Enforces |
|---|---|---|
| Typecheck | `pnpm typecheck` | Contract types across all clients; erasable TS only (rule 5) |
| Lint | `pnpm lint` | Biome recommended + no `console` outside CLI/scripts, `import type`, no `!` assertions; dependency direction (rule 4: `domain` never imports `transport`/`rpc`/`channels`, `rpc` never imports `transport`, `packages/*` never import `apps/*`); the panel's first screen never imports a late-loaded module (rule 27) |
| Tests | `pnpm test` | Router, idempotency, safe bind, HTTP ≡ WS, origin/token gate, static path safety, agent runs (streaming, cancel, interrupted turns), delegation (sync + async wake-up), artifacts isolation, node routing, cookie mapping/decryption; prompt budget (rule 23: a default turn's system prompt and tools within [`PROMPT_SIZE.md`](PROMPT_SIZE.md)) |
| Test quality | `pnpm check:tests` | AST checks for disabled/exclusive/empty tests, literal-only assertions and unobserved Node/Jest promise assertions; portability (rule 26: real-time windows, counted waits, raw temp folders and removal, path prefixes, `process.exit`), with an allowlist that only shrinks; does not establish behavioral coverage (rule 24) |
| Execution coverage | `pnpm test:coverage:all` | Unit, mounted mobile, browser and desktop suites must pass; repository build mappings must be present, including intermediate library maps. Reports include unexecuted functions; only `pnpm test:coverage:all:strict` also fails on remaining execution gaps |
| UI controls and tokens | `pnpm check:ui` | Rule 32 — panel screens (`apps/web/src`) use `@apx/ui` controls, not a native `<button>`/`<select>`/`<textarea>`/text or checkbox `<input>`, and `--apx-*` tokens, not literal colours; a deliberate exception carries `ui: <why>`; today's debt is in `scripts/check-ui-allowlist.json`, each entry with its reason, and only shrinks |
| Dead code | `pnpm check:dead` | knip (`knip.jsonc`): no file, export, exported type or dependency that nothing reaches; false positives sit in `knip.jsonc` with their reason, and an entry no longer needed fails |
| Decision record | `pnpm check:decisions` | `rules/DECISIONS.md`: every `## D-NNN — date — title` has its `<a id="d-NNN">` on the line before, numbers run in order with no unknown gap, anchors are unique (a number two branches both took keeps one entry under a suffixed anchor), and every `DECISIONS.md#d-…` link or `D-NNN` mention in a tracked file names a decision that exists. It cannot tell a link that names the wrong decision: that stays a review |
| News and slides versions | `pnpm check:since` | Every news entry and welcome slide no release has yet names the next release of its line (staging: the next minor), never one already cut without it; `release:check --tag` asks that all of them say the tag. It cannot tell whether a feature is worth an entry: that stays a review |
| Private data | `pnpm check:private` | Rule 17 — local denylist (never committed) + public shapes (phone numbers, `/Users`/`/Volumes` paths); the owner-approved public blog attribution has a content- and term-bound exception ([D-272](DECISIONS.md#d-272)); `pnpm check:commits` runs the unexcepted scan over commit messages and authors |
| Schema | `pnpm check:schema` | `db/schema.ts` (the typed queries' tables) matches the migrations |
| Phone follows the kit | `pnpm check:design-sync` | Rule 34 — every file the phone syncs (`apps/mobile/scripts/sync-design-assets.mjs`: tokens and APX Kit's card measures, icons, marks, the week, routine and task logic) matches its source in `packages/ui`, `packages/surfaces/src/kit` or `apps/web`; [D-235](DECISIONS.md#d-235) |
| All | `pnpm preflight` | Private data, schema, the phone's synced files, lint, UI controls and tokens, dead code, typecheck and tests; `pnpm verify` adds e2e and perf. CI runs both on every push and pull request; locally they run whole for a release cut |
| What changed | `pnpm check` | The same gates, then only the typecheck, unit tests, panel specs and budgets the branch's changes reach ([D-304](DECISIONS.md#d-304)); run before every push |

Convention-only today (review must catch them): no a2a side path (rule 2), untrusted content handling (rule 10),
secrets by reference (rule 11), no tests reading source (rule 13), meaningful regression protection and affected
consumer verification for fixes (rule 24; [contract](TESTING.md#fix-regression-contract)).
CI (`verify.yml`) runs the gates on every push to `main` and every pull request.

No lint ratchets outstanding: every package, `packages/ui` included, gets the full rule set (the former `packages/ui`
override is closed — see [`DECISIONS.md#d-005`](DECISIONS.md#d-005)).

## High-risk changes (always independent review + runtime proof)

- Anything in `packages/protocol/src/frames.ts` or a method's params/result (breaks every client).
- `apps/core/src/config.ts` bind/token logic and any auth code.
- The webhook listener (`apps/core/src/transport/hooks.ts`) and each channel adapter's `webhook()` verification: they
  take requests from the internet once a public address is on.
- The embedded browser: profiles, cookie import, CDP control, take-control handoff, filling a stored secret into a
  sign-in field ([D-193](DECISIONS.md#d-193)).
- Tools with side effects (send, pay, shell, filesystem writes) and anything that lets model output trigger them.
- A tool that acts as the owner (`callAsOwner`): where it sits in `tools/settings-reach.ts` (`ownerSetting`,
  `keepsCard`, `TOTAL_SKIPS`) decides whether Total skips its card ([D-143](DECISIONS.md#d-143)).
- Who counts as the owner on a channel and where an owner card may be answered: `channels/inbound.ts`,
  `engine/owner-relay.ts`, `OWNER_ACTS_ON`, `app_only` inputs ([D-144](DECISIONS.md#d-144)).
- Harness integrations touching the user's Claude/Codex logins (never read or copy their tokens).
- Anything that could make v2 read or write v1's home (`~/.apx`).
