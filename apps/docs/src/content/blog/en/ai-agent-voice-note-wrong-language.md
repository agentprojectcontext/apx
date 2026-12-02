---
title: "Why an AI agent transcribes your voice note in the wrong language"
description: "Compare the audio, the transcript and the reply. Check which speech-to-text engine ran and test its language settings before acting on a voice note."
lang: en
slug: ai-agent-voice-note-wrong-language
draft: false
image:
  src: ../../../assets/blog/ai-agent-voice-note-wrong-language/hero.webp
  alt: "A person speaks into a phone while a robot compares two transcript cards connected by a sound wave."
  caption: "Illustration: the audio and its transcript are separate things to check."
published: "2026-12-02"
sources:
  - label: "OpenClaw issue #206027: language defaults in local voice-note transcription"
    url: https://github.com/openclaw/openclaw/issues/206027
    checked: "2026-12-02"
  - label: "OpenClaw pull request #205319: reported whisper.cpp test and documentation proposal"
    url: https://github.com/openclaw/openclaw/pull/205319
    checked: "2026-12-02"
  - label: "OpenClaw audio and voice-note documentation"
    url: https://docs.openclaw.ai/nodes/audio
    checked: "2026-12-02"
  - label: "APX chat documentation: review voice dictation before sending"
    url: https://apxagent.app/docs/office/chat/#the-composer
    checked: "2026-12-02"
---

You record a voice note in Spanish and your agent replies in English. Where did the language change? It could be the reply, not the transcription. Before changing the agent’s instructions or switching models, compare what you recorded with the actual text that went into the conversation. A fluent reply doesn’t tell you whether the agent heard “don’t send it” or “send it.”

## Find the first place where the words change

1. **Play the recording.** Make sure the beginning and end are intact and that you can hear the part that matters. If the file itself is clipped or garbled, test with a fresh recording before drawing conclusions about language settings.
2. **Read the transcript before looking at the reply.** Use your app’s transcript preview or a transcription-only test, if available. Asking the agent what it heard can help, but the answer is not the original transcript. If the transcript is correct and only the reply switches languages, test the reply instructions with the same text typed into a test chat.
3. **Find out which speech-to-text engine actually ran.** A local binary can be installed without being selected. Check the provider or engine shown for the test, not just the list of configured services. If the transcript is already in another language, check whether that engine is set to transcribe or translate, and what leaving the language blank means for that version.

## Why an empty language setting can still mean English

[OpenClaw issue #206027](https://github.com/openclaw/openclaw/issues/206027), opened November 26, 2026, examined development commit `3778fe8ac53`. The report traced one path: when OpenClaw auto-selected local `whisper-cli` and no language was configured, it passed no language flag. In that case [whisper.cpp 1.9.5 defaults to English](https://github.com/ggml-org/whisper.cpp/blob/v1.9.5/examples/cli/cli.cpp#L84), even though the [OpenClaw audio guide](https://docs.openclaw.ai/nodes/audio) said leaving the field blank enabled language detection. The original report was based on reading the code, not on sending a live voice note.

The [linked proposal](https://github.com/openclaw/openclaw/pull/205319) reports a separate test on its own development commit `7e6b94c2a59`, using whisper.cpp 1.9.5 and a multilingual model. The same synthesized Spanish recording came back as English text with the language unset and as Spanish with the explicit `"auto"` setting. Both runs reported success. As of December 2, the issue and proposal were open; the proposal now keeps the default and documents the opt-in. That’s evidence for the tested path, not a claim about every OpenClaw release or transcription provider.

## Test one setting at a time with the same recording

Use a short recording with made-up details and no connected sends or writes. For Spanish, try “No mandes el pedido 42 hasta el jueves.” Save the recording and note what the transcript must preserve: **don’t send**, **42**, **Thursday**. If your setup supports a language hint, test an explicit Spanish setting with a multilingual model. Then test automatic detection separately if you need it. Keep the recording and model the same, and verify which engine ran each time. An English-only model won’t become multilingual just because you change a setting.

If you’ve confirmed OpenClaw is using the local `whisper-cli` path from the report, the setting to test is `tools.media.audio.language`: try `"es"` for Spanish, or test `"auto"` separately on a version that passes it through. Don’t copy that setting to a different backend without checking its documentation.

If you handle more than one language, test a recording in each and a mixed-language example if that’s how people actually speak. A single successful clip does not establish that detection works for every accent or language switch. When a misheard name, number or negative could change the action, confirm the words in writing before proceeding. Don’t upload customer audio to a new service just to compare engines.

## In APX, review the dictation before you send it

For your own message in the APX panel, use [Dictate in the chat composer](https://apxagent.app/docs/office/chat/#the-composer). Wait for the final text, then read and correct it in the field before sending. If dictation can’t turn the recording into text, APX may keep it as a voice-note attachment instead. It’s not reviewed text; remove the attachment and type the instruction if you need to check every word first.

That check is for dictation in the panel, not a preview of an incoming note from a messaging channel. For either path, a correct transcript is still only the agent’s input. Keep [approval for actions with consequences](https://apxagent.app/blog/ai-agent-permissions-checklist/) separate from the transcription check.
