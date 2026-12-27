---
name: apx-3d
description: How to show something physical in 3D as a guide with tabs the owner turns, zooms and takes apart: parts to print, an assembly, a repair, how pieces fit and in what order. Use whenever you design, change or explain a 3D part or a machine (CAD, STL, STEP, 3D printing), together with the files to make it.
---

# 3D guides

When the owner asks for something physical, the answer is not only the STL or STEP: it is also a guide they can turn
around, with one tab per thing to look at. Make it from the first draft, before the final files, and keep it up to date
as the design changes. The viewer is ready: you write its data, never your own WebGL.

## Make one

1. Its folder is `{{artifact_sources}}/<name>/` (kebab-case, one per design; the same name replaces it). Write
   `guide.json` there.
2. Build the page: `node "{{skill_dir}}/scripts/build-guide.mjs" guide.json index.html`. It checks the guide, packs the
   STL files and says how much each was simplified.
3. Show it: in `index.html`, `file_edit` `content="draft"` to `content="ready"`. That save puts it in the chat and in
   the side panel, and tells you whether it started. Building again brings `draft` back: repeat this step each time.
   (If your file tools are not APX's own: `apx artifacts push <name> index.html --project <project-id>`.)
4. Look at it before you say it is done: every tab, its labels, and the parts separated.

Hand the STL, STEP and print files over in the chat as files: the guide cannot download them.

## guide.json

```json
{
  "lang": "en", "title": "Desk lamp arm", "version": "V2",
  "legend": [{ "label": "New", "color": "#07866f" }],
  "parts": {
    "post": { "name": "Post", "color": "#5a656d", "box": { "size": [20, 20, 200] } },
    "bracket": { "name": "Bracket", "color": "#07866f", "stl": "parts/bracket.stl", "explode": [0, 40, 0] },
    "bolt": { "name": "M4 bolt", "color": "#3a6ea5", "cylinder": { "d": 4, "h": 25 }, "rotate": [90, 0, 0], "at": [0, 20, 60], "explode": [0, 80, 0] }
  },
  "views": [
    { "id": "whole", "label": "Whole", "title": "How it goes together", "text": ["Two bolts hold the bracket to the post."],
      "labels": [{ "part": "bracket", "color": "#07866f" }, { "part": "bolt" }] },
    { "id": "bracket", "label": "Bracket", "eyebrow": "New part", "title": "The part to print", "show": ["bracket", "post"], "ghost": ["post"],
      "focus": ["bracket"], "explode": 0.4, "camera": { "yaw": -40, "pitch": 20, "zoom": 1.1 },
      "dims": [{ "part": "bracket", "from": [-20, 10, 40], "to": [20, 10, 40], "text": "40 mm" }],
      "steps": ["Slide the nuts into the slot.", "Tighten both bolts by hand first."],
      "table": [["Material", "PLA"], ["Walls", "5"]],
      "note": "Leave 2 mm for the cable.", "fine": "Not measured yet: the slot's depth." }
  ]
}
```

- Millimetres, Z up. Every part sits where it goes in the assembly: an STL exported in assembly coordinates needs no
  `at`; `rotate` (degrees about X, Y, Z) comes before `at`.
- A part's shape is one of: `stl` (a path beside guide.json), `box` `{size}`, `cylinder` `{d, h, bore}` (both centred on
  their own middle, the cylinder along Z), `extrude` `{points: [[x, y], …], h}` (an outline raised from Z 0) or `path`
  `{points: [[x, y, z], …], d, closed}` (a belt, a cable, a tube). Real parts come from their STL; the simple shapes are
  for what is around them (posts, motors, screws, rails).
- `explode` on a part is how far, in mm, it moves when separated; the owner has a slider for it. Move parts along the
  direction they are really taken out. On a view, `explode` (0 to 1) is where the slider starts.
- `ghost` draws parts see-through; `focus` is what the camera centres on; `yaw` and `pitch` are degrees.
- `lang` sets the words of the controls (`en`, `es`; another language: give `words` with `center`, `top`, `labels`,
  `out`, `in`, `explode`, `hint`). Write every text in the owner's language.

## What makes it useful

- **Tabs follow the questions the owner has**: the whole thing first, then one per critical part, per side or per step
  of the assembly. Three to seven; a name of one or two words each.
- **One idea per tab**: what it is, what to do, the measures that matter. Three to six labels, on what the text names.
- **The same colour for the same part** in every tab, and in the legend when it means something.
- **Say what is not known.** Measures you took from the CAD, the ones to check on the machine, and what is still a
  guess go apart (`fine` or `note`). A guide that looks right does not prove the part fits: check sizes and clashes in
  the CAD.
- Many or very fine STL files are simplified to fit one page (390,000 characters in all). If a part loses the detail
  the tab is about, give it a guide of its own.
- A guide changes with its design: change `guide.json` and build again, never `index.html` by hand.
