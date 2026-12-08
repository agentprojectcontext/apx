---
title: "When you can’t download a file from your AI agent"
description: "A file card can appear even when the download can’t reach the file. Check the source connection, test with a harmless file, and verify the saved copy."
published: "2026-12-08"
draft: false
slug: ai-agent-file-download-failed
lang: en
image:
  src: ../../../assets/blog/ai-agent-file-download-failed/hero.webp
  alt: "A small robot carries a document toward one of two file trays."
  caption: "Conceptual illustration, not a screenshot."
sources:
  - label: "Hermes Agent issue #162078: Desktop download uses the wrong connection, November 30, 2026"
    url: https://github.com/NousResearch/hermes-agent/issues/162078
    checked: "2026-12-08"
  - label: "APX chat guide: Everything shared, in Files"
    url: https://apxagent.app/docs/office/chat/#everything-shared-in-files
    checked: "2026-12-08"
---

Your agent says the report is ready. There’s a file card in the chat, but **Download** says the file isn’t readable. Before asking the agent to regenerate it or changing permissions on a folder, check whether the download is looking for the file on the same connection where the agent created it.

## A file card and a saved copy are two different things

A download can fail at three points. The file might not exist at the source anymore. It might still be there, but the chat app might be looking for it through the wrong account or machine. Or the browser might receive it and still be unable to save it to the selected folder. A visible filename doesn’t tell you which of those happened.

[Hermes Agent issue #162078](https://github.com/NousResearch/hermes-agent/issues/162078), opened November 30, 2026, describes the second case. The reporter used Hermes Agent v0.23.4 with two SSH connections to the same Mac, each signed in as a different user, in one Desktop window. A file from a chat on the second connection existed and was readable by that account, but the download reportedly went through the primary connection, whose account couldn’t read it. The issue was open when checked on December 8. This is one reported configuration, not an independent reproduction or evidence that all Hermes versions behave that way.

## Find where the download breaks

1. **Identify which connection created the file.** Check the chat’s account, profile or server. Ask the agent to confirm the filename, size and whether the original still exists where it worked. Have it check the existing file, not make a replacement yet. A path like `reports/summary.pdf` is relative to a working folder; the same text can refer to a different file on another machine.
2. **Test the same delivery route with a harmless file.** Ask for a short text file with a unique word, attached in the same chat. If that fails too, try with just the source connection active, if your client supports it. If the same test works there, you’ve narrowed the problem to the connection setup; you haven’t shown that the original file’s permissions need changing. If the chat app reports that the transfer succeeded but the browser reports a save error, try a local folder where you already have write access.
3. **Retrieve the original without opening access to the whole folder.** If you can reach the owning account through a connection you already use, retrieve the file there. Otherwise ask for the existing file to be attached again through an approved route. Avoid public links or broader folder permissions just to get one report. If the original is gone and you need to regenerate it, label the result as a new version.
4. **Open what you actually downloaded.** Check the size and open the saved copy. For a report, verify the date or reporting period inside it; for a CSV, check the headers and a few expected rows. Two copies named `summary.pdf` aren’t necessarily the same report.

If you report the problem, include the app version, whether more than one connection was open, the exact error, and the result of the harmless test. Leave out private paths, credentials and the original file.

## In APX: ask for an attachment, not just a path

The [APX guide to files in chat](https://apxagent.app/docs/office/chat/#everything-shared-in-files) describes how to get back to items shared in a chat. To test a handoff, ask: “Create `download-test.txt` containing `blue tray` and attach it here as a file. Don’t publish a link.” Use **Download** on the file card, or find it again in **Files**. Open the saved copy and check for those two words.

This checks one delivery route in your APX setup. It doesn’t connect APX to the account that created a file in another app, make a path on a remote machine available locally, or prove a future download will succeed. For the real handoff, [define what you need to receive and how you’ll verify it](/blog/verify-ai-agent-work/) before relying on a filename or a “done” message.
