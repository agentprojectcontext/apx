# Prompt size

What every model call carries before the conversation: the system prompt and the tool definitions. It is paid on
every step of every turn, so it is a budget, not a detail. APX v2 is the smallest of the agent apps we measured; keep
it that way.

## The budget

Measured on a fresh install: the secretary, a new chat, default settings, no skills or MCP servers added.

| Part | Budget | Now (2026-10-25) |
|---|---|---|
| System prompt | 10,000 chars (about 2,300 tokens) | 6,064 chars on 2026-12-16 ([D-320](DECISIONS.md#d-320): the rule on handing work on says to offer it as a card when the owner did not ask, 4 chars less; 6,068 on 2026-12-13 with [D-314](DECISIONS.md#d-314): the line on earlier work says to read the chat above first and that a block comes again only when it changes, 92 chars more; 5,976 with [D-309](DECISIONS.md#d-309): the secretary's line leaves when to hand on to the shared rule; 6,026 before, a task only when the owner asks); 6,223 with contextual research on (its one line, 247 chars, about 57 tokens, [D-276](DECISIONS.md#d-276), [D-278](DECISIONS.md#d-278); the test measures both) (every agent told its reach across the owner's projects and chats, paid for by shorter delegation lines, [D-271](DECISIONS.md#d-271); what fits the turn is done in it, a task only for work that outlives it, [D-238](DECISIONS.md#d-238); the permission mode's text said here once instead of in every turn; the delegate and web rules short, their details in their tools; the secretary's line says what it does itself and what it hands on, [D-237](DECISIONS.md#d-237)) |
| Tool definitions (25, without the browser) | 30,000 chars (about 7,100 tokens) | 15,438 chars on 2026-12-23, about 3,700 tokens (`task_update` keeps a task's stages and summary, and stops it or lets it go on, for what the owner says about a task from any chat, [D-326](DECISIONS.md#d-326)); 14,263 on 2026-12-13 (`task_create` and `task_update` say a task the owner did not ask for is a proposal they accept, [D-312](DECISIONS.md#d-312); 14,168 with `task_update` saying another agent only if the owner asked; 14,129 with `delegate` and `task_create` found through `tool_search`, [D-309](DECISIONS.md#d-309), written 13,541 here by mistake; 16,332 on 2026-11-17, `task_create` opens with when not to use it, [D-238](DECISIONS.md#d-238); APX's rarely used tools named in `tool_search` by use and called by name, [D-233](DECISIONS.md#d-233), [D-234](DECISIONS.md#d-234); before, 24,094 with 41; the channel and contact tools and make_image only once a channel or an image service is on; 18,599 on 2026-12-02 on a machine with yt-dlp, which brings `video_transcript` direct, [D-299](DECISIONS.md#d-299); 18,607 with `tool_search` asking for English words, [D-307](DECISIONS.md#d-307)) |
| A turn's input before the message | — | 264 chars: one `[context]` line (time, channel, mode) and the roster when it changed (not in Home, [D-322](DECISIONS.md#d-322)); a standing block (the task, the plan, the folder) only on the turn it changed, not stored again each turn ([D-314](DECISIONS.md#d-314): a task chat's quiet turn stores 77 chars besides the message, 946 before) |
| The history of earlier turns | 40% of the model's window, at most 200k tokens (800,000 chars); 120,000 chars when the window is unknown | read from the provider's cache after the first call; summarized at 80% of it by the chat's own model (`engine/history.ts`, [D-314](DECISIONS.md#d-314)) |
| Hats ([D-322](DECISIONS.md#d-322)) | — | 0 for every agent but the one of a project that switched; for it, a heading, a line and `- name: role` for each hat in its skills list, and the hat's text in the input of the turn it goes on, once while it stays in view |
| A delegated task's input, besides the task | — | the caller and its rules, with the four-line report it asks for (180 chars, about 45 tokens), only in that agent's turn |
| Browser tools (10, lent by the desktop app) | — | 8,253 chars on 2026-11-23, about 1,960 tokens; `browser_do` is 1,532 of them, its steps one flat object ([D-265](DECISIONS.md#d-265)) |
| An engine session (Claude Code, Codex, ACP), on top of the engine's own | 600 chars of prompt, 5,200 of tools | 5,180 of tools (7) on 2026-12-31, with the owner's sessions in other programs ([D-366](DECISIONS.md#d-366)); 4,926 on 2026-12-30, with the two that message other sessions ([D-362](DECISIONS.md#d-362)); 466 and 3,863 (5 tools) on 2026-12-13, measured with an owner name and a project; before, 151 (Claude Code: plus a 161-char plan line) and 15,449 (25 tools) ([D-313](DECISIONS.md#d-313), `engine/direct-session.test.ts`) |

Every engine session in a chat of the owner's own carries `list_sessions` and `continue_session` ([D-362](DECISIONS.md#d-362)):
the 1,063 chars more replace guessing from the owner's words when to offer them. A turn that answers another session's
message does not carry them.

Home's own turn carries one section more than a chat: `## Home`, one line that says work is done there as in any other
chat, and goes apart when the owner asks or accepts a card ([D-365](DECISIONS.md#d-365), 235 chars, 256 when it sent a
project's work to a session). A
fresh install's Home sends 6,361 chars of system prompt on 2026-12-19 (6,348 with the task line, 6,093 before it); the
default turn and the realistic owner are measured in other chats, so their numbers do not move (6,064 and 8,239). The
turn the owner starts with "Do it here" on a project's card carries a `[project for this turn]` block in its input
(the project's notes and skills). Only that turn adds it; like any turn's input it stays in Home's history until the
chat is compacted. `start_session`'s new
`title` is behind `tool_search` and adds nothing to the default tools (14,579).

Since 2026-12-23 a new install starts on the simple panel, so the default turn carries the line that says so:
6,325 chars, 6,572 with research on. The realistic owner below is on the advanced one, without it.

Together the two stay at about 6,400 tokens, half of Hermes and OpenClaw (about 13,000): the room above today's size
is for what a new owner needs to find their way, not for padding. A channel turned on adds its seven tools (about
3,900 chars) and the rule for them; an image service adds make_image (843) and yt-dlp on the machine adds
video_transcript (633), both direct rather than behind `tool_search` ([D-299](DECISIONS.md#d-299)).

A realistic owner has its own budget in the same test: a WhatsApp channel with stickers, the computer allowed,
instructions of their own, an "about" and a project with a 20,000-character AGENTS.md. Its project chat sends 8,249 (2026-11-25, [D-270](DECISIONS.md#d-270), [D-271](DECISIONS.md#d-271))
chars of system prompt besides that AGENTS.md, which goes whole (budget 8,250: the super-agent is told to do the work
itself and that what it hands on carries its notes, [D-322](DECISIONS.md#d-322); an agent that can change a project's
files is told to look at a visible change running, [D-166](DECISIONS.md#d-166), to commit, pull, merge or push only
when asked or a project rule says so, [D-210](DECISIONS.md#d-210), and to delete in a command of its own,
[D-281](DECISIONS.md#d-281), one character shorter than the line it replaced), and 28,998 of tools on 2026-11-12 (21,370 on 2026-12-02 with yt-dlp installed, 21,378 with `tool_search` asking for English words; 29,000; `recall` lists the newest notes with no words,
its description shortened to fit; `message_contact`'s `stay`, [D-224](DECISIONS.md#d-224), paid for by a shorter description); its
WhatsApp turn's input is 265 chars before the message (600). Before the fixed instructions left the turn they were about
27,000 and 2,250.

`apps/core/src/engine/prompt-budget.test.ts` fails past the budget; it fixes the temp folder and the build it names,
so every machine measures the same. Raising it is allowed with a reason in the commit and the numbers here updated;
trimming something else first is better.

A project's own files are not part of this budget. Its AGENTS.md and `.apx/memory.md` reach its agents whole
([D-158](DECISIONS.md#d-158)); they sit in the cached prefix, so a long one costs little after the first call.
Past a safety limit of 200,000 characters both are cut, with a marker the agent and the owner see
([D-110](DECISIONS.md#d-110)).

How to stay within it:

- A new tool earns its place (AGENTS.md rule 15). Its description says what it does and when, once; the rule that
  applies to every turn lives in the system prompt, not repeated in a tool.
- Argument descriptions do not list an enum's values: the schema already does.
- Tools that come and go (MCP servers', extensions') are reached through `tool_search` and `tool_run`, never added one
  schema each ([D-053](DECISIONS.md#d-053)).
- A connected app's tools (Calendar, Gmail, Drive, Asana) are found the same way, not sent on every call
  ([D-229](DECISIONS.md#d-229)).
- APX's own skills (`apps/core/src/skills/apx/`, how to change APX itself) are always there, so the catalog names
  them in one sentence (about 50 tokens) instead of a line each; their bodies load only with `load_skill`.
- A turn's input carries data; a fixed instruction its chat calls for (the mode, how to write on a phone chat, voice
  notes, stickers, the computer, a folder's write policy) is a closing section of the system prompt, told once
  ([D-156](DECISIONS.md#d-156)). The owner sees what a call carried with "See what it received" on an answer.
- What changes per turn (time, roster, memory, matched skills) goes in the turn's input, never in the system prompt:
  the system prompt stays byte-stable so the provider's prompt cache keeps it. What differs per chat or per release (the
  chat's temp folder, the APX version) closes the prompt, so every chat shares the cached prefix before it.
- A tool that needs something set up (a channel, an image service) is offered once it is (`when` on the tool).
- A mode's own rule stands in for the shared one instead of adding to it: Total's rule on questions is no longer than
  the rule on asking it replaces ([D-321](DECISIONS.md#d-321), `engine/total-questions.test.ts`).
- `pnpm tools:review` checks that a model still picks the right tool after a description changes, and prints the
  largest tools.

## Per-turn memory

Notes travel in the turn's input, never the system prompt, so they do not count against the budget above; they have
caps of their own instead, so a big notebook cannot grow every call:

| Part of the `[memory]` block | Cap |
|---|---|
| Notes matching the message | 1,800 chars |
| Standing notes (first turn in a thread) | 600 chars beside matches, else 2,400 |
| Index of the agent's own notes (owner turns) | 2,000 chars, untrusted envelope included (`INDEX_CHARS` in `engine/recall.ts`) |
| What to do when a note disagrees with the owner (owner turns with notes) | one line, 263 chars (`CONFLICT_NOTE`, [D-305](DECISIONS.md#d-305)) |

The index is listed once per thread and then only for notes saved since, so a later turn usually adds nothing.
`engine/memory-notes.test.ts` holds a 70-note notebook to the index cap.

## Compared with other agent apps

Size of the first model call of a fresh install, in o200k_base tokens. Each app's own prompt builder was run with
its default configuration (not copied by hand). Measured 2026-10-07 (APX v2 again on 2026-10-20): APX v1 1.124.0, OpenClaw
2026.9.5 (Claude model, "full" profile, as its onboarding sets), Hermes Agent (checkout reporting 0.21.4, its default
GLM model).

| App | System prompt | Tools sent | First call |
|---|---|---|---|
| **APX v2** | 1,467 | 45 tools, 6,728 (8 more, 811, when the desktop app lends its browser) | **≈ 8,200** |
| Hermes | 3,956 | 24 tools, 9,070 (the rest behind tool search) | ≈ 13,000 (12,000 with Claude) |
| APX v1, Telegram / CLI / desktop | 4,626 | 39 tools, 8,609 | ≈ 13,200 |
| OpenClaw | 9,800 | 14 tools, 3,411 (50 more behind tool search) | ≈ 13,200 (15,100 on the first turn) |
| APX v1, web chat / API / routines | 4,115 | 102 tools, 19,441 | ≈ 23,600 |

The per-turn context each adds (time, roster) is under 100 tokens and left out. The chart is
[`assets/prompt-size.svg`](../assets/prompt-size.svg).

What the others do that matters as much as size:

- **Tool search.** OpenClaw and Hermes send only common tools; the rest, MCP's included, wait behind a search tool.
  OpenClaw with it off sends 27.5k tokens of tools alone.
- **Prompt cache.** Both keep the start of the prompt identical across calls and mark it for the provider's cache.
  APX v1 had no cache and its system prompt changed every turn (memory in the middle), so every call paid in full.
- **Model-specific padding.** Hermes adds about 1,000 tokens of "use your tools" rules for non-Claude models; v1 added
  475. v2 has one set of rules for every model.

## In a real install

The budget above is the floor. On the owner's machine (2026-10-07) ten ordinary MCP servers brought 319 tools, about
62k tokens per call, when every MCP tool was sent: 64,432 tokens for a one-line answer. With `tool_search` and
`mcp_call` the same call is 11,838 tokens, and from a chat's second call the ChatGPT plan reads about 97% of it from
its prompt cache ([D-053](DECISIONS.md#d-053)). Thirty skills add about 1,000 tokens to the system prompt's catalog
(33 per skill, lines capped at 100 characters); past thirty a skill adds only its name, about 5 tokens
([D-230](DECISIONS.md#d-230)).
