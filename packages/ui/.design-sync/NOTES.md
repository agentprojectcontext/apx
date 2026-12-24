# design-sync notes — @apx/ui

- SegmentedControl accepts `disabled` for the whole radio group, including keyboard interaction; preserve it on re-sync.

- Claude Design project: "APX UI" (`adfa91bc-fe19-4d97-a98e-d968b4457ebe`), first synced 2026-09-30 with 38 components, all authored and graded good. Re-syncs take the atomic path: fetch `_ds_sync.json` into `.design-sync/.cache/remote-sync.json`, then run `resync.mjs --remote …`.

- Config home is `apx-v2/packages/ui` (the DS package itself). Run everything from there.
- Build: `node scripts/build.mjs` (esbuild ESM + `tsc --emitDeclarationOnly` + concat CSS → `dist/styles.css`). `pnpm --filter @apx/ui build` from `apx-v2/` does the same.
- Converter: `--node-modules ./node_modules --entry ./dist/index.js`. Playwright is pinned to 1.60.0 in `.ds-sync/` because the cached chromium is build 1223.
- `node_modules/.bin/esbuild` shim is broken under pnpm 11 (native binary run through node); use the JS API (`scripts/build.mjs`, `playground/build.mjs`).
- Blob catalog (`src/blobs/catalog.ts`) is generated from APX v1 by `node scripts/export-blobs.mjs` (needs `cwebp`). 35 blobs, 128px webp data-URIs, ~143 KB.
- Looks: every preview has a `ClassicLook` cell wrapped in a nested `<ApxProvider look="classic" mode="dark" fill>`. The nested provider needs `fill` or the dark tokens land on a white background.
- Dialog preview: the dialog is `position: fixed`, so the preview wraps it in a provider with `transform: translateZ(0)` (a containing block) and uses `cardMode: single` (the grid-overflow check can't see the containment).
- `.d.ts` extraction drops inherited DOM props; Button/IconButton/Input/Textarea redeclare `onClick`/`disabled`/`value`/… explicitly so they survive.
- `Icons` is exported as an object of lucide components; the converter treats it as a compound namespace (`Icons.Search`). That's expected.
- Preview content uses generic names only (Acme, Northwind, Globex, Roby, Ledger, Scout…). Never real client/project names.

## Pending re-sync
- SegmentedControl gained `disabled` (the choice shows, dimmed, and cannot change); re-sync it and its CSS.
- SettingRow's control wraps its own items (a picker and its button) inside the screen's width on a phone; re-sync
  the shared CSS bundle.
- ResizeHandle can fold its column (`collapsed`, `collapsedWidth`, `onCollapsedChange`): a click or Enter toggles
  it, a drag past halfway to the rail snaps it. The panel's sidebar uses it in place of a topbar button; not in the
  Claude Design project yet.
- FlowStep (a Flow step card on a canvas, with its run state) and RunBars (recent runs as bars) are new, for the
  Flows screens; neither is in the Claude Design project yet. Their CSS is `dist/flow.css`, outside `styles.css` (it
  stays off the panel's first load): a re-sync bundles it too.
- AgentAvatar's eye canvas now keeps its full size inside icon buttons; re-sync the shared CSS bundle.
- Disclosure (a bordered row that opens to show its details, with DisclosureFacts for label/value lines) is new, for
  the Marketplace's extension pages; not in the Claude Design project yet. Its CSS is `dist/disclosure.css`, outside
  `styles.css`: a re-sync bundles it too. Menu items take a `description` (a muted second line). CatalogRow (a catalog entry: logo, name and badge,
  two lines, one action or status) is new too, its CSS in `dist/catalog-row.css`. The icon set swaps
  Store for Puzzle (the Marketplace's icon).
- Meter is new (single or stacked bar with a legend) and the icon set gained Gauge, Cpu, HardDrive and MemoryStick:
  neither is in the Claude Design project yet.
- Meter gained `shape="ring"` (one amount as a small circle beside text, for the composer's context use); not in the
  Claude Design project yet.
- TemplateField is new (a text field whose placeholders read as badges, with a grouped value picker), for Flow
  steps, and the icon set gained Braces: neither is in the Claude Design project yet.
- AgentGrid is new (agents as two-column cards, for a Flow's AI step); TemplateField gained one-line fields and a
  group action ("Save a secret"); minimal dark fields gained a hairline border so they read on any panel. None is in
  the Claude Design project yet.
- MediaLoader is new (a loading file as a moving icon of its kind: image, video, audio or file); not in the Claude
  Design project yet.
- FileTile and FileTileGrid are new (files as same-size squares: a picture, or an icon with name and size, with
  corner actions on hover), for task attachments; not in the Claude Design project yet.
- UnsavedBar is new (a draft's "You have unsaved changes" with Discard and Save, kept at the bottom of the scrolling
  pane; Cmd/Ctrl+S saves), for Settings screens that save with a button; not in the Claude Design project yet. Its CSS
  is `dist/unsaved-bar.css`, outside `styles.css`: a re-sync bundles it too.
- HatMark and WornHat are new (the hats an agent puts on, 35 images in `dist/images`), and AgentAvatar gained `hat`; not in the Claude
  Design project yet. Their CSS is `dist/hats.css`, outside `styles.css`: a re-sync bundles it too.
- MarkdownView now renders safe pipe tables; its remote preview and bundle need a re-sync.
- Message: on the owner's side (`from="user"`) the meta line keeps to the bubble's edge and the hover controls open
  on its inner side; re-sync the shared CSS bundle.
- Lint fixes (DECISIONS.md#d-005) changed markup in Avatar, AgentAvatar, Checkbox, Switch, SegmentedControl (now a
  Base UI RadioGroup), DayDivider, VoiceNote and the list keys of ActionGroup/StepList/EntityCard/Menu/Kbd/
  AvatarStack/MessageMeta. Pixel-identical in all four looks, same public API; the remote bundle is just stale.
- The EntityCard preview's sample name was replaced with "Northwind"; the Claude Design copy keeps the old text until
  re-synced. Delete this section after the next re-sync.

## Known render warns
- none outstanding (Dialog handled by `cardMode: single`).

## Re-sync risks
- Blob images are baked from APX v1's `public/modules/blobs`; if v1 adds or changes blobs, re-run `scripts/export-blobs.mjs`.
- Playwright pin (1.60.0 ↔ chromium-1223) depends on this machine's cache.
- Fonts are system stacks (no webfont shipped). If a brand font is adopted, wire it via `extraFonts`.
- CatalogRow gained `counts` (small icons with how many it brings of each, after its muted line: a book for skills, a
  plug for a connector, a bot for agents), for the Marketplace's rows; re-sync it and `dist/catalog-row.css`.
