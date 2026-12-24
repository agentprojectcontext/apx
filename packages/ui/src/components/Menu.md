---
category: Actions
---
# Menu

Dropdown / overflow menu driven by an `items` array: `{ label, description, icon, shortcut, danger, disabled, checked, keepOpen, onSelect }`, `{ type: "separator" }`, `{ type: "label", label }`, `{ type: "submenu", label, icon, items }`. `ContextMenu` takes the same items.

- Trigger is any single element, usually `<IconButton icon={<Icons.Ellipsis />} />`.
- Put destructive items last, after a separator, with `danger`.
- A multiple choice (filters turned on and off in a row): `checked` on each picked item and `keepOpen`, so the menu
  stays open between clicks.
- `onOpenChange` says when it opens: read fresh items then, never on the trigger's own press (a re-render mid-press
  can swallow the click).
- `description` adds a muted line under the label (what picking it does); the item grows to fit both.
- Icons take one column, so labels line up; a menu where no item has an icon has no such column.
- Renders into the ApxProvider portal, so it keeps the look.

```tsx
<Menu trigger={<IconButton label="Actions" icon={<Icons.Ellipsis />} />} items={[
  { label: "Rename", icon: <Icons.Pencil /> },
  { label: "Pin", icon: <Icons.Pin />, shortcut: "⌘P" },
  { type: "separator" },
  { label: "Delete", icon: <Icons.Trash2 />, danger: true },
]} />
```
