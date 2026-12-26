---
category: Navigation
---
# ConversationRow

A thread in the conversation list: `avatar` (AgentAvatar, or AvatarStack for groups), `title`, `time`, one-line `preview`.

- `titleTag` for the role (`<Tag kind="role">Super-agente</Tag>`); `tags` for context chips under the title (project, channel, "Agente ↔ agente") — the classic, denser row.
- `meta` adds a third 11px line under the preview ("12 sesiones · Web", "Grupo · 3 agentes").
- `unread` shows a counter and bolds the row; `typing` replaces the preview with a live line; `selected` highlights (grey in minimal, green outline in classic).
- `stacked` puts the avatar in the title's line (22px there) and starts the lines under it at the row's edge: more words per row.
- `picked` (true or false) puts a round check where the avatar was, to mark several rows and act on them together.

```tsx
<ConversationRow avatar={<AgentAvatar name="Roby" blob="noche" size={34} />} title="Roby" time="1:35 p. m." preview="Done." selected />
```
