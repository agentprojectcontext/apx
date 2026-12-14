---
title: "Why your AI coding agent can’t find a file that exists"
description: "Check the exact file path, search filters, and Git ignore rules before changing your project or asking your coding agent to search again."
lang: en
slug: ai-agent-cannot-find-file
draft: false
published: "2026-12-14"
image:
  src: ../../../assets/blog/ai-agent-cannot-find-file/hero.webp
  alt: "A blue search line passes over a small document tile recessed between dark planes."
  caption: "Conceptual illustration of a search that passes over an existing file."
sources:
  - label: "OpenCode issue #31994: glob skips Git-ignored files on the dev branch"
    url: https://github.com/anomalyco/opencode/issues/31994
    checked: "2026-12-14"
  - label: "OpenCode tool reference: Read, Glob, and Grep"
    url: https://opencode.ai/docs/tools/
    checked: "2026-12-14"
  - label: "Git reference: git check-ignore"
    url: https://git-scm.com/docs/git-check-ignore
    checked: "2026-12-14"
  - label: "APX documentation: project folders and read-only references"
    url: https://apxagent.app/docs/concepts/projects/
    checked: "2026-12-14"
---

Your editor has `dist/example.js` open, but your coding agent says there’s no such file. Before rebuilding the project or editing `.gitignore`, ask the agent to check that exact path. A search returning no results tells you what the search found under its current rules. It doesn’t tell you what’s on disk.

## Check the exact path before trusting a search result

Start with a harmless file whose path you know. Ask the agent to report its working directory and check the file directly, without changing anything. If you’re looking at more than one clone or worktree, check that you and the agent are looking at the same one. A familiar branch name by itself won’t tell you which folder a tool used.

```bash
pwd
ls -l -- dist/example.js
```

Run those commands from the project directory in a shell on the same machine or container as the agent. If the listing succeeds, you’ve found a directory entry; you haven’t yet proved the agent can read it. Ask for a direct read of a non-sensitive line in the file. If the direct read fails, record the error: a missing directory, a broken link, a permission error, and an empty search are different problems. Don’t widen permissions just to make the test pass.

## Check what the search actually covered

Glob searches for paths matching a pattern; grep searches text in the files it considers. Start by asking which tool ran, which directory it started from, and which pattern or file-type filter it used. A file that opens directly but doesn’t show in a search may be outside the search root, filtered out, or beyond the result limit. A text search can also miss simply because the text isn’t there.

If the file is inside a Git checkout, run this from the same directory as `ls` so the relative path still points to the same file:

```bash
git check-ignore -v -- dist/example.js
```

A line such as `.gitignore:3:dist/` followed by the file path identifies the matching rule. A pattern beginning with `!` is an exception, not an exclusion. No output is not proof that every search tool includes the path: `git check-ignore` skips tracked files by default, and the search tool may apply additional filters. If Git identifies an exclusion, keep it in place and request a direct read of just the file you need. Don’t remove an ignore rule or scan the entire checkout just to inspect one generated bundle.

## What happened in the OpenCode report

In [OpenCode issue #31994](https://github.com/anomalyco/opencode/issues/31994), filed June 12, 2026, the reporter showed a path inside `node_modules` that a shell could list but OpenCode’s `glob` did not return. They were using the development branch and didn’t specify a tagged version. The report identified ripgrep’s ignore handling as the cause in that checkout. The issue was automatically closed for inactivity on August 17 and was still closed on December 14. That closure doesn’t show that a fix shipped, and the report doesn’t establish how a different OpenCode release behaves.

For your own report, include the version, the search root and pattern, whether the exact path could be read, and the result of the ignore check. Use a harmless example rather than posting real configuration or credentials. That gives a maintainer a way to tell a search filter from a file access problem.

## Try the same check in APX

Open the chat in the intended [APX project](/docs/concepts/projects/) and give the agent one non-sensitive path relative to that project’s folder. Try: “Report the folder you’re using and check whether you can directly read `dist/example.js`. Don’t edit anything. If that works, tell me whether the earlier search included that directory and which filters it used.” Use the exact read and the search result as separate observations. If the file lives in an approved reference checkout, APX documents [read-only project folders](/docs/concepts/projects/#read-only-folders); name that folder as well as the path. That doesn’t make the file appear in every search or override tool limits. If the issue is where an edit already landed, use the [wrong Git branch and worktree recovery checklist](/blog/ai-agent-wrong-git-branch/) instead.
