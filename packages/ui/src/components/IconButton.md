---
category: Actions
---
# IconButton

Icon-only button. `label` is required (it becomes aria-label and the native title).

- Round by default; `shape="square"` only where buttons tile into a grid. `variant="secondary"` gives it a filled circle (headers, bars), `primary` the one main action.
- `variant`: `ghost` (default), `secondary`, `outline`, `primary` (the one round send/mic action).
- `active` marks a toggled tool (e.g. tools panel open) — green icon.
- `mark` puts a small dot on the icon's corner: `brand` for something new, `warning` for something to look at (a disk
  almost full). Inside a surface other than the page, set `--apx-mark-ring` to that surface so the dot's ring matches.
- Wrap in `Tooltip` when the icon alone is ambiguous.

```tsx
<IconButton label="More" icon={<Icons.Ellipsis />} />
```
