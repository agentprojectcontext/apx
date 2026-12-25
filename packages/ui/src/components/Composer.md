---
category: Chat
---
# Composer

The chat input. Enter sends, Shift+Enter adds a line, Ctrl/⌘+Enter sends with `{ queue: true }`, auto-grows.
`sendHint` is the send button's tooltip (explain the shortcuts there). A shortcut worth knowing now ("⌘+Enter to put
it in line" while the agent works) goes as a line of help under the box, outside it.

- **Pill** (no `toolbar`): `+` · text · mic, mic becomes send when there is text — the minimal/mobile input.
- **Box** (`toolbar` given): text on top, controls row below (`+`, model/mode Buttons as `variant="ghost" size="sm"`, mic/send at the end); `header` adds a strip above (context usage, attachments) — the classic desktop input.
- `busy` swaps send for stop while the agent answers.
- `sendNow` gives the send button another job while another control has the field (dictating): it takes the place of
  send, or of the agent's stop, and works with the field disabled; its `busy` shows it at work.
- Without `onVoice` the send button stays (disabled while empty): put your own mic in the toolbar. `ready` lets send
  work with an empty field (attachments waiting).
- `popup` floats over the box, anchored to its top (a "/" command menu). `onInputKeyDown` sees each key in the
  field first and returns true when it handled it (arrows and Enter inside the popup); `inputAria` wires the field to
  the popup's list (`aria-controls` while expanded, `aria-activedescendant`).
- `inputRef` reaches the field (focus, caret); `inputLabel` names it when the placeholder is only a hint;
  `onInputSelect` follows the caret (an @mention picker), `onInputBlur` closes such a picker.
- `highlight(text)` marks parts of the text as it is typed (`withMentions` draws @mentions as badges) on a mirror
  behind the field; marks never take room, so the letters stay where they are.
- `labels` overrides the icon buttons' accessible names (`attach`, `stop`, `send`, `voice`; English by default).

```tsx
<Composer placeholder="Message Roby" onAttach={() => {}} />
```
