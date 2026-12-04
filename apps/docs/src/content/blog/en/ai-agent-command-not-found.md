---
title: "Why your AI coding agent says ‘command not found’ when your terminal doesn’t"
description: "If a CLI works in your terminal but not in your AI coding agent, compare the host, PATH and executable before reinstalling or restarting anything."
lang: en
slug: ai-agent-command-not-found
draft: false
image:
  src: ../../../assets/blog/ai-agent-command-not-found/hero.webp
  alt: "A glass prism splits a track into cyan and violet lanes, with a small block on only one lane."
published: "2026-12-04"
sources:
  - label: "OpenCode issue #62732: desktop shell environment probe times out"
    url: https://github.com/anomalyco/opencode/issues/62732
    checked: "2026-12-04"
  - label: "OpenCode v2.4.4: shell environment loader"
    url: https://github.com/anomalyco/opencode/blob/v2.4.4/packages/desktop/src/main/service/shell-env.ts
    checked: "2026-12-04"
  - label: "OpenCode PR #66136: proposed fallback on timeout"
    url: https://github.com/anomalyco/opencode/pull/66136
    checked: "2026-12-04"
  - label: "APX troubleshooting: CLI discovery, running core and logs"
    url: https://apxagent.app/docs/reference/troubleshooting/
    checked: "2026-12-04"
---

`node --version` works in your terminal. The coding agent tries it and gets `command not found`. Before you reinstall Node or change models, check where the failing command ran. The shell you opened can see a tool that the agent's desktop app, background service or remote worker cannot.

## Compare the same command in both places

On macOS or Linux, run these checks in your terminal and ask the agent to run the same checks **with the shell tool that failed**, in the same project. For another trusted executable, use its documented version flag.

```sh
pwd
command -v node
node --version
```

In PowerShell, compare `Get-Location`, `Get-Command node -All` and `node --version`. If the agent uses WSL, a container or a remote Linux host, compare against a shell in that environment first. A path on your laptop tells you nothing about what's installed on the remote worker. Also confirm which account runs the tool; the service may not run as your current user.

- **Only the terminal finds the command:** compare the directory containing the executable against the failing shell's `PATH`, the list of directories it searches. In a POSIX shell `printf '%s\n' "$PATH"` prints that list. Keep the output private or redact local paths before sharing it; don't dump the whole environment.
- **Both find it, but the paths or versions differ:** inspect search order. A version manager, a shim or another installation may be supplying the terminal's version. If both shells find the same path but the version check fails in one, read its exact error. The executable might need another interpreter, or the account may lack permission to run it.
- **Neither finds it:** check the install instructions for the actual host and account. Changing the prompt won't install a missing executable. If only a terminal alias or function works, locate the actual binary instead of copying the alias into the agent's prompt.

## Test the executable before changing configuration

If both shells are on the same host and the agent can read the executable's directory, try the trusted absolute path from the terminal with its documented version flag in the agent's shell. If that works while the bare command fails, you have evidence of a lookup problem. If the absolute path doesn't work, fix the host, installation or permissions first; editing `PATH` won't make an inaccessible file executable.

For a permanent fix, use the agent or service's documented setting for the executable path or its environment. Add only the directory you verified, not your entire terminal configuration. If the environment is captured at startup, let outstanding work finish before restarting **the process that runs the tool**, which might be a service rather than the app window. Then run the bare command and the version check from the same place as the original failure. Check the actual output before retrying a job that might already have changed files or sent something.

## What happened in OpenCode Desktop

[OpenCode issue #62732](https://github.com/anomalyco/opencode/issues/62732), filed on November 8, 2026, describes Desktop and its bundled CLI at **2.2.6** on macOS. After a reboot, Desktop started at login and timed out while reading the interactive shell's environment. The session kept a minimal `PATH`, so commands installed in user directories were missing from the agent's shell. The issue is open and marked `reproduced`; the reproduction in the thread exercised the environment loader with Bash, not a separate macOS Desktop test.

One follow-up reports that simply reopening the window didn't fix the problem on **2.3.2** because the background service was still running. As of December 4, the [tagged v2.4.4 source](https://github.com/anomalyco/opencode/blob/v2.4.4/packages/desktop/src/main/service/shell-env.ts) still returns before the login-only fallback on an interactive timeout, and the [proposed fallback](https://github.com/anomalyco/opencode/pull/66136) is open and unmerged. That is a check of this code path, not a runtime test of v2.4.4 or a diagnosis of every missing command.

## In APX: distinguish the CLI from the running core

If `apx` itself is the missing command, start with the [platform-specific APX CLI instructions](https://apxagent.app/docs/reference/troubleshooting/#the-apx-command-is-not-found). For example, the current Windows desktop installer adds it to the user `PATH`, and a new PowerShell window can see that change. The macOS desktop app does not add `apx` to `PATH`; the docs show how to run the bundled CLI. Don't install the old v1 npm package as a v2 fix.

When the CLI is reachable, `apx --version` identifies that executable, while `apx status` asks the running core for its own version. If the panel is connected to a server, run the shell comparison where the failing work ran, not just in the laptop terminal. The [APX log guide](https://apxagent.app/docs/reference/troubleshooting/#where-the-logs-are) explains where to check service startup. A successful `apx status` doesn't tell you whether `node` or another program is on the agent's `PATH`; verify it separately with a version check in the failing shell.
