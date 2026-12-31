---
name: apx-variables
description: APX's variables, its store for API keys, tokens and other secrets, used as secret://NAME by MCP servers, engines and channels. Use it when the owner asks to create, rename, check or remove a variable, an env var or an API key, or gives you a key to keep.
---

# Variables in APX

A variable is a named secret in APX's own store (the macOS Keychain, or a private file on other systems). Things that
need a key name it as `secret://NAME`, and APX puts the value in only when it starts them: MCP servers (`--env`,
`--header`), engines and channels. You never see a value, and none ever goes in a prompt, a log, a file or a chat.

The owner sees and edits them in [Resources › Variables](apx:resources/variables). You use the `apx secrets` command
through `shell`. Never keep a key anywhere else: not in a file, `.env`, `~/.apx/vars.json` (the old APX v1, which this
APX does not read), a note, a memory, a task or your answer.

## Names

Letters, digits, `_`, `.` and `-`, starting with a letter or digit, at most 64. UPPER_SNAKE reads best
(`GITHUB_TOKEN`, `MAGIC_API_KEY`). If the owner gave a name, use exactly that one.

## Using one without seeing it

- A login form, in APX's browser or the owner's own Chrome: `browser_sign_in` with `secret: NAME` and the field; then you
  send the form.
- A new channel (a mailbox, a bot): `apx_settings`, method `channels.add`, with `token: secret://NAME`; then
  `channels.finish`. The owner approves both on a card. For a project variable in a new channel use `secret://~PROJECT_ID/NAME` on its own line. The project appears on the card. Never move a key to global to connect a channel.
- Instagram in Channels: `channels.add` takes `type: instagram` and three lines in `token`: the numeric Instagram account ID, `secret://APP_SECRET`, `secret://VERIFY_TOKEN` (a distinct 16–128 character token: letters, digits, `_`, `-`, `.`). Use Instagram Login → Webhooks with the channel's public `/hooks/<id>` URL. Finish with a serving agent for drafts or nobody for read-only. Comments share one room, lives have their own and private messages leave only a notice. No public replies. Saved credentials are copied at connection time; reconnect after rotating a variable.
- An MCP server or an engine: `secret://NAME` in its env or header.

If the owner says the key is saved, do not ask them to paste it: name it. If none has that name, `apx secrets list`
shows the names there are.

## Commands

```bash
apx secrets list                 # names and when each changed (never values)
apx secrets rm NAME              # removes it: whatever names it stops working
```

Storing a value, only when the owner gave it to you and asked you to keep it:

```bash
printf %s "$VALUE" | apx secrets set NAME
```

The value goes on stdin, never as an argument. Prefer that the owner types it themselves in
[Resources › Variables](apx:resources/variables): a value you pass stays in this chat's history.

## A variable the owner will fill in

A variable cannot be empty. When the owner says they will set the value later, do not store a placeholder: use
`secret://NAME` where it is needed (for example in `apx mcps add`), then send them
[Resources › Variables](apx:resources/variables) with the exact name to create. Until then whatever uses it fails to
authenticate.

## Per project

A project can have its own value for a variable: it wins over the global one for the owner's MCP servers inside that
project (another account per client, for example). The owner sets it in the project's Resources › Variables.

## Renaming

There is no rename: the owner creates the new one, you point everything at it (`apx mcps set <server> --env
KEY=secret://NEW` or `--header …`), check it works, then remove the old one with the owner's OK.

## Tell the owner

Which name you used and where it is used. Never repeat a value, not even partly.
