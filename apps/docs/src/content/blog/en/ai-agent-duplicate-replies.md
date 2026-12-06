---
title: "Why your AI chatbot replies twice to one message"
description: "Trace one test message to tell whether two AI agents handled it, one agent sent twice, or the chat app only displayed a duplicate."
lang: en
slug: ai-agent-duplicate-replies
draft: false
published: "2026-12-06"
image:
  src: ../../../assets/blog/ai-agent-duplicate-replies/hero.webp
  alt: "A single light trail splits into two paths that end at separate points."
  caption: "Conceptual illustration, not a screenshot."
sources:
  - label: "Hermes Agent issue #141392: two Signal adapters on one account"
    url: "https://github.com/NousResearch/hermes-agent/issues/141392"
    checked: "2026-12-06"
  - label: "Hermes Agent pull request #141393: proposed duplicate-account check"
    url: "https://github.com/NousResearch/hermes-agent/pull/141393"
    checked: "2026-12-06"
  - label: "APX documentation: connect and test a Signal channel"
    url: "https://apxagent.app/docs/channels/signal/"
    checked: "2026-12-06"
---

You send one message to your bot and get two replies. They might even disagree. Before editing the agent’s instructions or restarting it, find out how many times the message was **handled**, how many replies were **sent**, and how many the chat app **shows**. Those counts can point to three different problems.

If the agent can do more than chat, pause its ability to send follow-ups or change external records while you investigate. Two replies are easy to see; two changes to a customer record may not be. Check the destination before retrying a real request.

## Follow one harmless message from input to reply

Use a private test chat and send a unique line once, such as `Test copper kite 07. Reply only: received.` Note the time and the account you wrote to. Wait through the normal response window instead of sending it again. Then compare the recipient’s chat history with whatever inbound events, agent runs and send records your setup exposes. Use message IDs when available; identical text alone is not a reliable match. Ask for a short reply so a long answer broken into several messages doesn’t muddy the test.

- **One incoming message led to two runs.** Check which profiles, services or hosts listen to that account. If the same handler received the event twice, investigate how it handles redelivery.
- **One run sent two final replies, not two parts of one reply.** Check whether a send step ran again after a timeout, or whether a workflow sent a message as well as returning its normal chat reply.
- **The receiving service records one message, but one client shows it twice.** Reopen the chat or compare another client you control. Rule out a display or sync problem before changing the agent.

If you see one run and two messages in the recipient’s history but have no send records, leave the cause open. A missing log entry doesn’t prove a send didn’t happen. Also read the messages: a deliberate “working on it” notice followed by a final answer isn't the same as two final replies.

## A Signal case where one message reached two profiles

In [Hermes Agent issue #141392](https://github.com/NousResearch/hermes-agent/issues/141392), filed October 19, 2026, the reporter described two profiles in a single gateway configured for the same Signal account. Both profiles received the same direct message and replied to the same chat. The reporter saw two separate runs in the gateway logs even though its diagnostic command did not flag the duplicate configuration.

The report names stable **v0.22.2** and a development build at commit `ccc6956350`. As of December 6, the issue and [proposed fix #141393](https://github.com/NousResearch/hermes-agent/pull/141393) were both open; the pull request wasn't merged. That documents a specific Signal setup. It doesn’t tell you that every current Hermes release or channel has the same problem.

## Disable only the extra path, then test again

1. **Inventory who listens to the account.** Check profiles inside the same service as well as old hosts, containers or test installs. One running process doesn’t always mean one listener. Record account aliases and host or profile labels; don’t copy phone numbers, credentials or customer messages into a bug report.
2. **Change one thing.** If the evidence points to two listeners, use the product’s controls to disable that channel on the unintended listener. Keep the intended path running. If the extra message instead came from a workflow, isolate that send step in a test copy. Don’t assume a restart will fix either case.
3. **Send a fresh marker.** Check for one run and one final reply in the receiving app. Repeat after a planned reconnect if that’s when duplicates appeared. A passing test confirms that path under those conditions, not every account or restart.

## In APX: compare the channel conversation with Signal

If you already have Signal connected, use the [APX Signal setup guide](https://apxagent.app/docs/channels/signal/) to identify the saved signal-cli address, linked number and agent. APX’s Signal integration reads one-to-one chats, so use a direct conversation for the test. Send one marked message and compare the reply in Signal with the conversation for that channel in APX. If Signal shows an extra reply that you can’t account for there, check other software connected to the same Signal account before assuming APX produced both. That comparison narrows the search; it doesn’t prove which listener sent an unaccounted-for reply.

APX’s [channel status guide](https://apxagent.app/docs/channels/overview/#which-channels-work-today) still marks Signal as unverified against a real server. Keep the signal-cli endpoint private while you check your setup. If the real symptom is that the **wrong** agent answers once, start with [who answers each contact](../choose-ai-agent-for-each-contact/) instead.
