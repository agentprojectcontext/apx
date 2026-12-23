---
category: Identity
---
# AgentAvatar

The one avatar for agents: APX's silicone **blobs** with SVG eyes that look around and blink (desynced per name). This is APX identity — use it for every agent, in both looks.

- `blob`: any key of `BLOB_NAMES` — menta, parche, trino, cubi, nimbo, papa, noche, kiwi, gajo, campana, cobalto, rubi, trebol, saturno, onyx, perla, faro, brasa, aqua, coral, zafiro, pino, eclipse, peon, ovni, amatista, volcan, quad, cometa, lila, orbita, caracol, iris, laguna, carbon.
- `animated={false}` in dense lists/pickers; motion stops under prefers-reduced-motion.
- Unknown blob → initials Avatar.
- `hat`: `<WornHat look={{ shape, color }} blob="noche" />` from `@apx/ui/hats` (its CSS is `@apx/ui/hats.css`). It sits
  where each blob's head is, and drops on or flies off when `look` changes on screen. `<HatMark look size />` is the hat
  alone, for menus and lists. `HAT_SHAPE_NAMES` and `HAT_COLOR_NAMES` are the ones there are.

```tsx
<AgentAvatar name="Roby" blob="noche" size={40} status="online" />
```
