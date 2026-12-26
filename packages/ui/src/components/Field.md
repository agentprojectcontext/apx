---
category: Forms
---
# Field

A labelled form row: label on top, the control, a muted hint (or a red `error`). Pass a function as children to get
the `id` the label points at.

```tsx
<Field label="Title" hint="What has to happen">{(id) => <Input id={id} />}</Field>
```

An explanation that need not stay in sight goes behind a "?" after the label:

```tsx
<Field label="Rules" help={<Help label="About rules">What it must never say.</Help>}>{(id) => <Textarea id={id} />}</Field>
```
