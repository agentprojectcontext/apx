---
name: apx-channels
description: APX's channels, the accounts (WhatsApp, Instagram, Telegram, Discord, mail and more) where agents answer the owner and other people. Use it when the owner asks to connect, set up, change or fix a channel, who answers there, what it can use or look up for people, whether it answers alone or shows them first, or why it did not answer.
---

# Channels in APX

A channel account is where people write: a WhatsApp number, an Instagram account, a bot, a mailbox. Each person has one
chat of their own on it; on Instagram, each post does. What an account knows, may use and must not say belongs to the account, whichever agent answers.

Do the work yourself, in this order, and ask only what you cannot find out. Never write a list of settings for the owner
to copy, and never send them to look for a switch you can propose.

## 1. Look

`tool_search` finds `channel_setup` and `channel_propose`. Call `channel_setup` with `account` (left out, it lists the
accounts). It says what the account knows, its rules, hours, web search, what is allowed for people and which connected
services could give more. With `service`, that service's tools and how each can be allowed.

If the account does not exist, connect it first with `apx_settings` `channels.add`, then `channels.finish` (load
`apx-variables` for its keys). WhatsApp and iMessage are connected by the owner in Channels › New channel.

## 2. Propose it whole

`channel_propose` leaves one card with everything; the owner turns it on with its button. Send all of it each time.

- `knowledge`: what it can tell anyone. Write it from what you already know of the owner's work: their projects, public
  pages, what each product does, where to send people. Read those first. It is public: no private facts, no names of
  clients, nothing from their chats or memory that they would not say to a stranger.
- `rules`: how it talks and what it never says or promises.
- `web`: `everyone` lets it search and read public pages before answering. List sites in `only` when the owner wants just
  theirs; empty is any public page.
- `tools`: what it may use for people, from connected services or made by the owner. Prefer few, those that read public
  things; `alone` for them. What changes something goes with `ask`.
- `called_by`: only for groups and channels of WhatsApp, Telegram, Discord and the like.
- `comments`: only Instagram, below.
- `cannot`: what they asked for that cannot be done, and why.

It never has the owner's own chats, files, memory or calendar on an account, whatever is turned on. To let it answer about
something kept there, put that fact in `knowledge` or a public page in `web`.

## Instagram

- Each post has one chat with everyone's comments, and each comment has its own reply, published under it. Nobody
  has to mention the account: a comment is always for it. The agent gets the post's text when Instagram gives it.
- `comments`: `ask` (each reply is written and the owner publishes, edits or discards it under its comment), `alone` (it publishes by itself),
  `keep` (none is answered). Start with `ask` unless the owner says it should publish alone.
- Publishing, and knowing what a post is about, needs an access token besides the first three keys. `channel_setup` says
  `can_publish`. Without it replies wait as drafts: the owner adds it in the account's settings, under Account, in
  Publish replies. They create it in Meta's developer page, in the app's Instagram section, and it lasts about 60 days.
  Never ask for it in a chat.
- Comments on live videos are kept, not answered. Private messages only leave a notice: APX does not answer them yet.

## When it did not answer

1. `apx_settings` `channels.list`: is it on, does it answer only the owner, who answers there, has it hours or limits?
2. The person's chat: a draft waiting for the owner is not a failure; it says so under their message.
3. On Instagram, `can_publish`. An expired token says so in the message that failed.

Say what you found and the one step left for the owner, if any.
