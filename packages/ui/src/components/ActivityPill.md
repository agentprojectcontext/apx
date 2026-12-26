---
category: Chat
---
# ActivityPill

Live activity between agents: a soft bubble with animated dots + label, its tail pointing at whoever is `from`; flanked by `from` avatars (an AvatarStack) and a `to` avatar for handoffs. Neutral by default; a tone only when it asks for the owner. `from` is a 30px avatar, as tall as the bubble. Centered under the last message while agents talk to each other.

```tsx
<ActivityPill tone="danger" label="Sending to Roby…" from={<AgentAvatar name="Ledger" blob="menta" size={30} />} to={<AgentAvatar name="Roby" blob="noche" size={30} />} />
```
