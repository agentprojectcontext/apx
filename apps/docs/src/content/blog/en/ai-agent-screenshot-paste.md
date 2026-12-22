---
title: "Can’t paste a screenshot into your AI coding agent?"
description: "Save the screenshot as a PNG and attach it directly. Then check whether the paste, the upload, or the model’s image input is failing."
lang: en
slug: ai-agent-screenshot-paste
draft: false
published: "2026-12-17"
image:
  src: ../../../assets/blog/ai-agent-screenshot-paste/hero.webp
  alt: "A person slides a picture of a circle and a triangle toward a small robot, past an empty clipboard."
  caption: "Conceptual illustration of sending an image as a file instead of pasting it."
sources:
  - label: "OpenCode #62181: pasting a clipboard image does not attach it on macOS"
    url: https://github.com/anomalyco/opencode/issues/62181
    checked: "2026-12-16"
  - label: "OpenCode #67489: OpenCode’s terminal interface sometimes crashes while pasting an image on macOS"
    url: https://github.com/anomalyco/opencode/issues/67489
    checked: "2026-12-16"
  - label: "OpenCode terminal documentation: attaching files with @"
    url: https://opencode.ai/docs/cli/tui/#context
    checked: "2026-12-16"
  - label: "Apple’s Mac User Guide: saving and copying screenshots"
    url: https://support.apple.com/guide/mac-help/take-a-screenshot-mh26782/mac
    checked: "2026-12-16"
  - label: "APX documentation: attachments and the chat model picker"
    url: https://apxagent.app/docs/office/chat/#the-composer
    checked: "2026-12-16"
---

You copy a screenshot, press paste in your coding agent, and nothing appears in the message box. Save the screenshot as a PNG and attach the file instead. It’s a quick workaround, and it gives you a useful test: if the same picture works as a file, leave your model settings alone for now and look at how the app handles paste.

## Save the screenshot and verify that it attached

1. **Save a clean test image.** Use a screenshot of something harmless, such as two shapes you drew. On a Mac, `Shift–Command–4` saves a selected area to a file; adding `Control` sends it to the clipboard instead. Open the saved PNG to confirm it contains what you meant to share. Check for account names, tokens and other details before you send a real screenshot.
2. **Choose the file in the agent.** Use the image picker if the app has one. In the [OpenCode terminal interface](https://opencode.ai/docs/cli/tui/#context), type `@` and select the file; use a location that the OpenCode session can read. A path on your laptop won’t help a session on another machine unless that file is accessible there. If all you see is a path typed as ordinary text, don’t count it as an attachment.
3. **Look for a thumbnail or attachment marker before sending.** If you see one, send the test image and one question in the same message. Pick a question whose answer isn’t in your prompt or filename: “What shape is immediately to the left of the triangle?” Compare the answer with the image. A correct answer is a useful spot check, not proof the model can read every label in your real screenshot.

## Use the first failure to choose what to check next

- **Pasting does nothing, but the file works.** Check which paste shortcut the agent documents and whether it works outside your terminal multiplexer, if you use one. Keep the same image and change only one part of the setup at a time. One app may copy the pixels while another copies a reference to the saved file; both can look like “Copy” to you.
- **The saved file won’t attach either.** Check whether the same app can open the PNG, whether the agent can access it and whether the client accepts its format and size. Don’t just rename a file from `.heic` to `.png`; export a PNG if you need to change formats.
- **The attachment appears, but the answer ignores the picture.** Check that the model and the connection you’re using accept image input. A preview shows that the client can display the picture; it doesn’t show what reached the model. Retry with the same test file in an image-capable setup, or paste the relevant text yourself if the setup only takes text.
- **The coding agent exits on paste.** Don’t keep testing in a session with work in flight. Use the file route and note the app version, OS, terminal, source of the clipboard contents and whether direct attachment works. If you file a report, share only a redacted log or a harmless example.

## What happened in OpenCode on macOS

[OpenCode issue #62181](https://github.com/anomalyco/opencode/issues/62181), opened November 5, 2026, describes a silent failure on version **2.2.1**. A screenshot copied as image data didn’t attach, but copying a reference to the saved screenshot did. The report didn’t isolate whether the paste key reached OpenCode or the clipboard read failed. A maintainer closed it as **not planned** on December 10 after the requested follow-up didn’t arrive; that closure doesn’t show that the problem was fixed.

[Issue #67489](https://github.com/anomalyco/opencode/issues/67489) is a separate report. On December 1, 2026, a user reported that OpenCode **2.4.3** sometimes exited while reading a pasted image, before the prompt was sent. Attaching the same image by path worked for them. The reporter saw the crash again on **2.5.1** on December 15, and the issue was **open** when checked on December 16. Those reports are about particular Mac setups, not a claim that every OpenCode release or terminal behaves this way.

## In APX: attach the saved image in an individual chat

Drag the saved PNG into the message box or choose **+ › Add file**. You can [choose a model for this chat](/docs/office/chat/#the-composer) without changing your default. Check the thumbnail before sending, then run the same harmless test with a model and connection that accept images. The thumbnail confirms which file you picked, not that the model interpreted it. Use an individual chat for this check: APX group chats are text-only.

If the image works in the first reply but the agent can’t refer to it later, that’s a different symptom. See [how to check an attachment after a long conversation](/blog/ai-agent-attachment-context-loss/).
