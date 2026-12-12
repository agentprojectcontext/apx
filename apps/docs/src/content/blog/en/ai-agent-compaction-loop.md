---
title: "When an AI coding agent keeps compacting instead of editing"
description: "Spot a context compaction loop: check what the agent rereads, give it one small edit, and verify the diff before changing model settings."
lang: en
slug: ai-agent-compaction-loop
draft: false
published: "2026-12-12"
image:
  src: ../../../assets/blog/ai-agent-compaction-loop/hero.webp
  alt: "Glowing document tiles circle the same stack on a blue and violet glass track."
  caption: "Conceptual illustration of an agent rereading the same files."
sources:
  - label: "OpenCode issue #68563: repeated compaction without edits, December 2026"
    url: https://github.com/anomalyco/opencode/issues/68563
    checked: "2026-12-12"
  - label: "APX documentation: chat activity and the context indicator"
    url: https://apxagent.app/docs/office/chat/
    checked: "2026-12-12"
  - label: "APX documentation: how conversation compaction works"
    url: https://apxagent.app/docs/concepts/conversations/#compaction
    checked: "2026-12-12"
---

Your coding agent has read the same files three times. Each time, it summarizes the conversation, then starts reading those files again. The activity log is busy, but there isn't a diff. Before giving it another hour or switching models, check whether the next edit can fit between two rounds of context compaction.

## Check what happens immediately after compaction

A model's context window is the amount of information it can handle in a request. Compaction makes room by replacing older material with a shorter summary. A useful summary might remember *which* files matter and *why* without keeping their full contents. If the next request causes the agent to load those files wholesale, it can refill the window before it changes anything.

Look at two consecutive cycles, if you have them. Write down three things: whether context usage dropped after compaction, which files were read again, and what changed on disk. In a Git checkout, `git status --short` lists changed and untracked paths, `git diff` shows unstaged tracked changes, and `git diff --cached` shows staged changes. Compare with your starting state: a pre-existing diff isn't proof that this run did any work. If you expected only research, the checkpoint should be a finding you can review, not a diff.

If context drops, the same reads refill it, and your checkpoint hasn't moved, you have evidence of a reread loop. If context never drops or the provider rejects the request before the file reads, that's a different symptom. Don't treat every “context limit” error as this loop.

## A real OpenCode case: 23 summaries, zero edits

In [OpenCode issue #68563](https://github.com/anomalyco/opencode/issues/68563), opened December 5, 2026 and still open when checked on December 12, a user reported 23 completed compactions with no file edits in a headless OpenCode 2.4.2 run with a local model. Their estimate fell from roughly 50,000 tokens to 12,000 at compaction, but rereading about nine source files per cycle filled the working context again. In their comparison, increasing the configured window from 65,536 to 98,304 tokens on both the model server and OpenCode let that task finish. A later comment reported the pattern on 2.4.6 with a scripted provider and synthetic token counts. Neither report establishes that all versions, models, or workloads are affected, or that a bigger window always solves it.

## Give the next run one edit it can finish

1. **Preserve what's already there.** Stop the stalled run before another attempt. Inspect the working tree and note any edits or other effects already made. Don't reset the checkout or blindly apply the same patch twice.
2. **Replace the original brief with a checkpoint.** Save the goal, verified changes, relevant file paths or symbols, one open question, and the next test. Link to the fuller brief instead of pasting the entire transcript. If you start a fresh chat, bring the checkpoint and open it in the same intended checkout.
3. **Ask for one small, verifiable change.** For example: “Inspect `formatDate` and its unit tests. Read only the relevant function and test cases. Change the empty-input behavior and run the date-format tests. Stop and name the dependency if you need to inspect another module.” Check the diff and test result yourself before giving it the next slice. A fresh chat with the same broad prompt may simply start the same loop again.
4. **Change the window only if the small run still doesn't fit.** Check the limit the serving backend actually supports before increasing a client setting, and leave room for the answer. Change one setting at a time, repeat the narrow test, and compare repeated reads and verified work—not just time spent. A higher window can consume more memory on a local backend; it doesn't by itself tell the agent to read less.

## In APX: use the steps to decide whether to continue

In the [APX chat panel](https://apxagent.app/docs/office/chat/#talking-to-an-agent), open the folded steps for a turn and look for repeated reads. The indicator next to the model picker shows usage from the last turn that reported it, not a before-and-after reading for each summary. **Chat summarized** tells you APX summarized older turns; it doesn’t count every compaction. If your session doesn’t show context usage, check its own log and compare the repeated reads with the diff and test results. APX's [conversation compaction](https://apxagent.app/docs/concepts/conversations/#compaction) keeps recent turns verbatim and summarizes older ones; Claude Code and Codex sessions manage their own transcripts. Use the evidence for the session you're actually running. A lower percentage isn't proof of progress, and `/compact` doesn't make the next task smaller. Keep the checkout and test output as your evidence before calling the edit done.
