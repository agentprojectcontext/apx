---
category: Chat
---
# MessageMeta

Line under an agent turn: `agent` · `model` · `effort` (+ children), plain text separated by dots. `face` puts a 16px avatar before the name. Mono in classic, sans in minimal.

```tsx
<MessageMeta agent="Roby" face={<AgentAvatar name="Roby" blob="noche" size={16} animated={false} />} model="codex:gpt-6.1" effort="medium" />
```
