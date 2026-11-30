---
title: "Why your AI agent’s scheduled job runs at the wrong time"
description: "Compare the intended time, the scheduler’s next run and the actual start to diagnose time zones, daylight saving changes and late delivery."
lang: en
slug: ai-agent-schedule-timezone
draft: false
published: "2026-11-30"
image:
  src: ../../../assets/blog/ai-agent-schedule-timezone/hero.webp
  alt: Two offset arcs on dark blue planes mark different times.
  caption: Conceptual illustration of two clocks that disagree.
sources:
  - label: "Hermes Agent issue #54260: a running gateway keeps its old time zone"
    url: https://github.com/NousResearch/hermes-agent/issues/54260
    checked: "2026-11-30"
  - label: "Hermes Agent documentation: scheduled tasks and per-job zones"
    url: https://hermes-agent.nousresearch.com/docs/user-guide/features/cron#per-job-timezone
    checked: "2026-11-30"
  - label: "APX documentation: routine schedules and Flow previews"
    url: https://apxagent.app/docs/office/routines/
    checked: "2026-11-30"
---

Your morning brief was scheduled for 9:00. The message arrived at 10:00. Before moving the schedule back an hour, check when the scheduler expected the job to start and when it actually started. A time-zone mistake, work that took an hour and a delayed notification can all look identical from your inbox.

## Compare the intended time, the next run and the actual start

1. **Write down what 9:00 means.** Is it 9:00 in `America/New_York`, 09:00 UTC, or 24 hours after the last start? Those are different rules. For a team’s opening brief, use the team’s named time zone if the scheduler supports it. For a fixed interval, verify the scheduler’s interval behavior rather than assuming it follows the team’s clock.
2. **Record the next scheduled occurrence before editing.** Copy the date, time and offset or zone from the job’s preview or status. Find out where the scheduler runs: a server or container may use a different zone from the laptop or phone you use to open the dashboard. If the interface doesn’t say which zone it displays, check the underlying timestamp or the product’s docs before interpreting it.
3. **Compare one scheduled occurrence with its history.** Record the actual start and finish if there’s a run record, then check the message’s arrival separately. Compare exact instants in UTC first. For example, 09:00 in New York on November 30, 2026 is 14:00 UTC; 09:00 UTC that day is 04:00 in New York. A five-hour difference in those records can be a zone mismatch, not five hours of processing.

If the planned occurrence is already wrong, look at the job’s zone and the scheduler’s effective settings. If the plan is right but the start is late, check service uptime and whether the job waited or was retried. If the start and finish are on time but the message is late, check the delivery path. If there’s no run record, record that as missing evidence; don’t assume it’s safe to rerun a job that might already have sent a message or changed a record.

## A saved setting may not be the setting in use

In [Hermes Agent issue #54260](https://github.com/NousResearch/hermes-agent/issues/54260), opened June 28, 2026, a user running v0.17.0 in Docker reported that a running gateway kept scheduling in its old time zone after a configuration change. Restarting the gateway made it pick up the new zone in that test. As of November 30, the issue and both linked fix proposals were still open. That’s evidence about the reported deployment, not a finding that current Hermes releases all behave this way.

The [current Hermes cron docs](https://hermes-agent.nousresearch.com/docs/user-guide/features/cron#per-job-timezone) also describe a per-job zone that overrides the profile default for a cron schedule. Check the job before changing the whole profile. If your installed version documents a restart after a setting change, plan it around active jobs and confirm the next occurrence afterward. Don’t restart or recreate production jobs just to see whether the message arrives sooner.

## Verify a real scheduled start before restoring live actions

Use a disposable job with the same schedule type and zone, but no customer messages, live writes or payments. Record which zone you selected and compare the expected and actual starts for an automatic occurrence. A manual run tells you the job can execute, not that it will fire at the right time tomorrow.

If the job must follow local time across a daylight saving change, check upcoming dates on both sides of the transition. A job set during the skipped or repeated hour may be skipped, shifted or run twice depending on the scheduler. Look up its rule or pick a time outside that window. Restore live actions only after you’ve checked both the schedule and the resulting run.

## Check the same distinction in APX

In a project’s [APX Routines tab](/docs/office/routines/), open a read-only test routine and note its **next run** before it happens. After that time, find the matching automatic activation in the history and compare its start. The five-field routine cron uses the time zone of the machine running the APX core, which may differ from your browser’s. For a Flow with a **Schedule** trigger, the side panel previews upcoming runs. The Flow uses the owner’s time zone, falling back to the core machine’s zone if none is configured. Verify the matching activation before enabling any delivery step.

**Run now** doesn’t verify the next scheduled occurrence. APX also documents a catch-up run when the core comes back after a missed routine, so a late start after downtime is not by itself a time-zone problem. If you are testing more than the trigger, use the [safe workflow test guide](/blog/test-ai-agent-workflow-safely/) to check the steps and their effects separately.
