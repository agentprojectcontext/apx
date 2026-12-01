---
category: Chat
---
# LiveBrowserCard

Inline card for a browser task inside a chat: a live `thumbnail` (screenshot data URL or a custom node), a "Live" badge (`liveLabel`), the page `title`/`url`, one `status` line and a primary `actionLabel` that opens the browser panel.

- `statusTone="warning"` when the agent hands off to you (login, 2FA, captcha).
- `onOpen` fires on the preview, `onAction` on the button; both usually open the side panel on that tab.
- Without `thumbnail` it shows a globe placeholder, or a blank page loading with `pending`.
- `badge` sits on the picture's bottom-right corner (for example `ChromeMark` for a page in the owner's Chrome).
- `compact` is one short row (small picture, name, icon action); `onToggleSize` + `toggleLabel` add the shrink / enlarge button.

```tsx
<LiveBrowserCard live url="https://social.example/login" title="Sign in" status="Waiting for your password and 2FA"
  statusTone="warning" actionLabel="Open live" onAction={() => {}} />
```

Its styles ship apart, in `@apx/ui/live-browser.css`: import it in the lazy part that uses it.
