---
name: apx-hats
description: Write or change a hat (sombrero) for the owner, a way of working an agent puts on in a chat. Use it when the owner asks to create, make, write, improve or change a hat, or wants an agent of a project to work "like a specialist in…" without making a new agent.
---

# Hats in APX

A hat is how to work at one kind of job: a name, a line on what it is for, instructions, a drawing and, if it helps, a
few skills. In a chat the owner puts one on with `@name` or by asking. In Home, the super-agent can wear the
owner's enabled hats, not those of a project. In a project, the owner chooses which of their hats the project's sole
agent can use. A hat never changes what the agent may do.

You write it with `hat_write`. Never hand the owner a file to import.

- **They asked for it** ("make me a hat for…", "change the review hat"): send `asked: true`. It is saved at once and
  the chat shows its card, with a button to start a session with it on.
- **It is your idea**, or you are not sure they want it: leave `asked` out. The card asks them to save it. Do not say it
  exists until they do. If they had asked for it, you get a turn when they press Save: go on then with the rest, and never
  ask them to write to you that it is done.

## Steps

1. `hat_write` with no arguments: the hats there are and the projects that can use one. If one already does that job,
   say so and offer to change it instead of making a second.
2. Ask only what would change the result and cannot be guessed: often nothing. "A 3D printer engineer" is enough to
   write a good first version, and changing it later is easy.
3. Write it and call `hat_write` with `name`, `description`, `instructions` and `shape`. Add `projects` when they said
   where it is for: one hat serves as many projects as need it.
4. If they also asked for work with it, go on in the same turn (below). Then say in one line what you made and what you
   decided for them.

To change one they have: `hat_write {hat}` reads it, then send `hat` with what changes. What you leave out stays.

## Writing it well

- Speak to the agent, in the owner's language and way of speaking ("Medí antes de tocar nada").
- Say what a good specialist does and a generalist would not: what to look at first, in what order, how to decide, what
  counts as done, what to deliver, and what to leave alone or ask about first.
- Be concrete. "Change one thing at a time and note what it did" helps; "be professional and thorough" does not.
- As short as the job allows: usually 6 to 20 lines. Long lists of topics the model already knows make it worse.
- The name says what it does, in one or two words ("Impresoras 3D", "Revisión"), not a person or a job title.
- Leave out what is not a way of working: facts, paths, people, keys and prices of a project (its notes and AGENTS.md
  hold them), permissions and tools (a hat gives none), and rules APX already has.
- A hat gives perspective, priorities, boundaries and a test of success. Link procedures, commands and references
  with `skills` by verified, enabled name; do not paste manuals or repeat the description in `instructions`.
  New links are preferences. Preserve existing exclusive lists; `prefer_skills: true` changes those only on request.
- For a migrated hat read its original and the linked guides. Compare scope, model, rules and unique knowledge,
  not just names or skills. Keep private details local. If overlap is uncertain, propose review instead of cutting text.
  Never turn anything back on as part of tidying.
- `shape` fits the job: hardhat for building and machines, deerstalker for reviewing, beret for design, chef for food,
  tophat for numbers, wizard for ideas, medic for health, captain for running things, bowler when nothing fits.

## Working with it on

- A session with it on: `start_session` with `owner: true`, the project, the hat's short name as `agent`, and the work
  in the owner's own words as `task`. If the project does not use that hat yet, first `hat_write` with `hat`, `projects`
  and `asked: true`.
- Outside any project, in Home or any chat: `start_session` with `owner: true`, `agent` set to the hat id and no project
  starts a session of the super-agent with it on.
- Every agent with no project can wear the owner's hats. `Default` in `projects` lets them use one, like any project.
- When the owner asked for the session, in any words, say `asked: true`: it starts. Your own idea goes on a card.
- For a Home routine, use `routine_set` with the existing `routine` id and `agent` set to the exact hat id. Leave all
  other fields out unless asked to change them. Do not run it unless the owner asks. Use `routine_list` to read it back.
- In a chat with that agent, the owner writes `@name`, or presses the card's button.
- A project with several agents uses no hats. The owner switches it to one agent in the project's Agents tab; you cannot.
- Choosing which hats a project uses is the owner's, in **Hats** in the menu, on the computer or the phone.

## Reviewing them all

When they ask you to go over their hats:

1. `hat_write` with no arguments: every hat with its id, the owner's own and each project's, and the ready ones. Read
   with `hat` only the ones you need to compare.
2. Summarize verified matches and uncertain cases separately. Check what the project actually supplies; never assume
   its notes replace a specialist's rules. Reuse only what is already available in that scope. A shared title or
   skill does not make two jobs equivalent. Do not promote project instructions to a shared hat.
3. With their yes, use `asked: true` for requested changes. Keep a reversible copy. Do not delete originals as part
   of a cleanup, or change what existing chats, tasks and routines refer to.
   - Rename or rewrite: `hat` with what changes, a project's too.
   - `off` is for one they may want back, or when they said to put it away.
4. Say in one line what changed.

`ready` adds ready-made ones, in English, as they are.
