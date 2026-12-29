import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const mobile = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shared = resolve(mobile, "../../packages/ui");
const target = resolve(mobile, "src/ui");
const root = resolve(mobile, "../..");
// With --check nothing is written: it fails when a synced file is behind its source (pnpm check:design-sync).
const check = process.argv.includes("--check");
const behind = [];
/** Writes a synced file as the repo's formatter leaves it, so a sync with no source change changes nothing. */
function out(file, content) {
  const text =
    typeof content === "string" && /\.(ts|tsx|mjs|js)$/.test(file)
      ? execFileSync(resolve(root, "node_modules/.bin/biome"), ["format", `--stdin-file-path=${file}`], {
          input: content,
          cwd: root,
          encoding: "utf8",
        })
      : content;
  if (!check) return writeFileSync(file, text);
  if (!existsSync(file) || !readFileSync(file).equals(Buffer.from(text))) behind.push(relative(root, file));
}
mkdirSync(target, { recursive: true });
const preview = "apps/web/src/chat/composer/dictationPreview.ts";
out(
  resolve(target, "dictationPreview.ts"),
  `// Synced from ${preview}; do not edit.\n${readFileSync(resolve(root, preview), "utf8")}`,
);
const googleMark = readFileSync(resolve(shared, "src/components/GoogleMark.tsx"), "utf8")
  .replaceAll("<svg", "<Svg")
  .replaceAll("</svg>", "</Svg>")
  .replaceAll("<path", "<Path")
  .replace('aria-hidden="true" focusable="false"', "accessible={false}");
out(
  resolve(target, "GoogleMark.tsx"),
  `// Synced from packages/ui/src/components/GoogleMark.tsx; do not edit.\nimport Svg, { Path } from "react-native-svg";\n${googleMark}`,
);
const names = [
  "MessageCircle",
  "Inbox",
  "ListChecks",
  "Terminal",
  "LayoutGrid",
  "Menu",
  "ArrowLeft",
  "RefreshCw",
  "Bot",
  "Folder",
  "Send",
  "Brain",
  "FileText",
  "File",
  "FileAudio",
  "FileArchive",
  "Settings",
  "Search",
  "SquarePen",
  "ChevronLeft",
  "ChevronRight",
  "ChevronDown",
  "ChevronUp",
  "Power",
  "MoreHorizontal",
  "Plus",
  "Play",
  "ArrowUp",
  "ArrowDown",
  "Quote",
  "HardDrive",
  "Chrome",
  "Zap",
  "Check",
  "TriangleAlert",
  "Bell",
  "Square",
  "Wrench",
  "X",
  "KeyRound",
  "QrCode",
  "Link",
  "Trash2",
  "Moon",
  "Smartphone",
  "History",
  "Clock",
  "Users",
  "Plug",
  "BellOff",
  "MessageSquare",
  "Globe",
  "Info",
  "Pencil",
  "Pin",
  "PinOff",
  "Archive",
  "ArchiveRestore",
  "Paperclip",
  "Image",
  "Camera",
  "Mic",
  "CircleCheck",
  "CircleX",
  "Calendar",
  "RotateCcw",
  "Hand",
  "Flag",
  "UserRound",
  "Pause",
  "Copy",
  "Share2",
  "Download",
  "Video",
  "TextSelect",
  "Music",
  "Maximize",
  "WifiOff",
  "CheckCheck",
  "ListFilter",
  "Monitor",
  "Sparkles",
  "ExternalLink",
  "Mail",
  "Star",
  "Minus",
  "MapPin",
  "Car",
  "Phone",
  "AppWindow",
  "Eye",
  "Gift",
  "Gauge",
  "Code",
  "Tag",
  "House",
  "Store",
  "Layers",
  "BookOpen",
  "Keyboard",
  "HardHat",
];
const icons = {};
for (const name of names) {
  const slug = name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([a-z])([0-9])/g, "$1-$2")
    .toLowerCase();
  const folder = resolve(shared, "node_modules/lucide-react/dist/esm/icons");
  let source = readFileSync(resolve(folder, `${slug}.js`), "utf8");
  const alias = source.match(/export \{ default \} from '([^']+)'/);
  if (alias) source = readFileSync(resolve(folder, alias[1]), "utf8");
  const expression = source.match(/createLucideIcon\("[^"]+", ([\s\S]*?)\);/)[1];
  icons[name] = runInNewContext(expression).map(([tag, attrs]) => {
    const { key, ...geometry } = attrs;
    return [tag, geometry];
  });
}
out(
  resolve(target, "iconNodes.ts"),
  `// Generated from the web's Lucide library by scripts/sync-design-assets.mjs.\nexport const iconNodes = ${JSON.stringify(icons, null, 2)} as const;\n`,
);
out(resolve(target, "icons.LICENSE"), readFileSync(resolve(shared, "node_modules/lucide-react/LICENSE")));
const source = readFileSync(resolve(shared, "src/blobs/catalog.ts"), "utf8");
const eyes = {};
for (const match of source.matchAll(/ {2}(\w+): \{\s*label:.*?eyeColor: "([^"]+)",\s*eyes: \[([\s\S]*?)\],/gs)) {
  eyes[match[1]] = {
    color: match[2],
    eyes: [...match[3].matchAll(/\{([^}]+)\}/g)].map((eye) =>
      Object.fromEntries([...eye[1].matchAll(/(x|y|w|h|rx): ([\d.]+)/g)].map((value) => [value[1], Number(value[2])])),
    ),
  };
}
out(
  resolve(target, "blobEyes.ts"),
  `// Generated from the shared 256-unit blob catalog by scripts/sync-design-assets.mjs.\nexport const blobEyes: Record<string, { color: string; eyes: Array<{ x: number; y: number; w: number; h: number; rx: number }> }> = ${JSON.stringify(eyes, null, 2)};\n`,
);
out(
  resolve(target, "engineMarks.ts"),
  `// Synced from packages/ui/src/engine-marks.ts by scripts/sync-design-assets.mjs.\n${readFileSync(resolve(shared, "src/engine-marks.ts"), "utf8")}`,
);

out(
  resolve(target, "hatArt.ts"),
  `// Synced from packages/ui/src/hats/art.ts by scripts/sync-design-assets.mjs.\n${readFileSync(resolve(shared, "src/hats/art.ts"), "utf8")}`,
);
// Metro takes each drawing by a path of its own.
const hatImages = readdirSync(resolve(shared, "src/hats/images")).map((file) => file.replace(/\.webp$/, ""));
out(
  resolve(target, "hatImages.ts"),
  `// Generated from packages/ui/src/hats/images by scripts/sync-design-assets.mjs.\nexport const HAT_IMAGES: Record<string, number> = {\n${hatImages
    .sort()
    .map((name) => `  ${name}: require("../../../../packages/ui/src/hats/images/${name}.webp"),`)
    .join("\n")}\n};\n`,
);

// A hat kept in a file, read and written as the panel does.
mkdirSync(resolve(mobile, "src/hats"), { recursive: true });
out(
  resolve(mobile, "src/hats/file.ts"),
  `// Synced from apps/web/src/hats/file.ts by scripts/sync-design-assets.mjs.\n${readFileSync(resolve(mobile, "../web/src/hats/file.ts"), "utf8").replace('import type { HatForm } from "./store.ts"', 'import type { HatInFile as HatForm } from "./hats"')}`,
);

// The panel's minimal look, light and dark (dark overrides the light block), as plain native colors and numbers.
const css = readFileSync(resolve(shared, "src/styles/tokens.css"), "utf8");
const block = (selector) => {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`tokens.css: no ${selector} block`);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--apx-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const light = block('.apx,\n[data-apx-look="minimal"]');
// Hermes reads rgba(), not the CSS4 space syntax the stylesheet uses.
const native = (value) =>
  value.replace(/rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/, (_, r, g, b, a) => `rgba(${r}, ${g}, ${b}, ${a})`);
const nativeTokens = (vars) => {
  const tokens = {};
  for (const [name, value] of Object.entries(vars)) {
    // Colors and sizes only: the rest are web-only choices (fonts, text transforms, shadows).
    if (!/^(#|rgb|\d+px$)/.test(value)) continue;
    const key = name.replace(/-(\w)/g, (_, c) => c.toUpperCase());
    tokens[key] = /^\d+px$/.test(value) ? Number.parseInt(value, 10) : native(value);
  }
  return tokens;
};
const palettes = {
  light: nativeTokens(light),
  dark: nativeTokens({ ...light, ...block('[data-apx-look="minimal"][data-apx-mode="dark"]') }),
};
// APX Kit's card measures, as a narrow screen takes them: the kit's :root, then its narrow-screen :root.
const kitCards = readFileSync(resolve(mobile, "../../packages/surfaces/src/kit/apx-kit-cards.css"), "utf8");
const cardVars = (from) => {
  const start = kitCards.indexOf(":root {", from);
  if (start < 0) throw new Error("apx-kit-cards.css: no :root block with the card measures");
  const body = kitCards.slice(start, kitCards.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/--apx-card-([\w-]+):\s*([\d.]+)(?:px)?;/g)].map((m) => [m[1], Number(m[2])]),
  );
};
const narrow = kitCards.indexOf("@media (max-width: 480px)");
if (narrow < 0) throw new Error("apx-kit-cards.css: no narrow-screen block");
const cardMeasures = { ...cardVars(0), ...cardVars(narrow) };
for (const name of ["pad-y", "pad-x", "gap", "line", "line-opacity", "option-pad-y", "option-pad-x"]) {
  if (!(name in cardMeasures)) throw new Error(`apx-kit-cards.css: no --apx-card-${name}`);
}
const card = Object.fromEntries(
  Object.entries(cardMeasures).map(([name, value]) => [name.replace(/-(\w)/g, (_, c) => c.toUpperCase()), value]),
);
out(
  resolve(target, "tokens.ts"),
  `// Generated from packages/ui/src/styles/tokens.css (minimal look) and APX Kit's cards\n// (packages/surfaces/src/kit/apx-kit-cards.css) by scripts/sync-design-assets.mjs.\nexport const palettes = ${JSON.stringify(palettes, null, 2)} as const;\n\nexport const card = ${JSON.stringify(card, null, 2)} as const;\n`,
);

mkdirSync(resolve(mobile, "assets"), { recursive: true });
out(resolve(mobile, "assets/logo.png"), readFileSync(resolve(mobile, "../web/src/assets/logo.png")));

// The action kinds and human labels stay aligned with the panel.
out(
  resolve(target, "chat/toolKind.ts"),
  `// Synced from apps/web/src/chat/parts/toolKind.ts by scripts/sync-design-assets.mjs.\n${readFileSync(resolve(mobile, "../web/src/chat/parts/toolKind.ts"), "utf8")}`,
);

// What "/" offers and how it is matched, so the phone and the panel list the same.
out(
  resolve(mobile, "src/chat/slash.ts"),
  `// Synced from apps/web/src/chat/composer/slash.ts by scripts/sync-design-assets.mjs.\n${readFileSync(resolve(mobile, "../web/src/chat/composer/slash.ts"), "utf8")}`,
);

// The week as both apps order it, which the routines' cron reading below imports.
mkdirSync(resolve(mobile, "src/common"), { recursive: true });
out(
  resolve(mobile, "src/common/week.ts"),
  `// Synced from apps/web/src/common/week.ts by scripts/sync-design-assets.mjs.\n${readFileSync(resolve(mobile, "../web/src/common/week.ts"), "utf8")}`,
);

// The panel's routine activation slots and weekly-cron reading, so both apps draw the same bars.
mkdirSync(resolve(mobile, "src/routines"), { recursive: true });
for (const file of ["slots.ts", "cron.ts"]) {
  const code = readFileSync(resolve(mobile, "../web/src/routines", file), "utf8").replace(
    'from "@apx/protocol"',
    'from "../../../../packages/protocol/src/index.ts"',
  );
  out(
    resolve(mobile, "src/routines", file),
    `// Synced from apps/web/src/routines/${file} by scripts/sync-design-assets.mjs.\n${code}`,
  );
}

// The lists of Tasks, a task's look and icon, how it stands and what can be done to it, the chat it is talked in, its due
// dates and the way its history reads, so the phone and the panel say the same.
mkdirSync(resolve(mobile, "src/tasks"), { recursive: true });
const TASK_FILES = [
  "when.ts",
  "history.ts",
  "taskLists.ts",
  "taskLook.ts",
  "taskIcon.ts",
  "taskStands.ts",
  "talkOf.ts",
];
for (const file of TASK_FILES) {
  const code = readFileSync(resolve(mobile, "../web/src/tasks", file), "utf8")
    .replace('from "@apx/protocol"', 'from "../../../../packages/protocol/src/index.ts"')
    .replace('from "@apx/protocol/task-talk"', 'from "../../../../packages/protocol/src/task-talk.ts"')
    .replace('from "../data/newChat.ts"', 'from "../chat/newChat.ts"');
  out(
    resolve(mobile, "src/tasks", file),
    `// Synced from apps/web/src/tasks/${file} by scripts/sync-design-assets.mjs.\n${code}`,
  );
}

// The bodies the About portrait draws, inlined: its WebView loads nothing from outside.
const FACES = ["orbita", "perla", "caracol", "menta", "papa", "parche"];
const faces = Object.fromEntries(
  FACES.map((key) => [
    key,
    `data:image/webp;base64,${readFileSync(resolve(shared, `src/blobs/bodies/${key}.webp`)).toString("base64")}`,
  ]),
);
mkdirSync(resolve(mobile, "src/about"), { recursive: true });
out(
  resolve(mobile, "src/about/faces.ts"),
  `// Generated from packages/ui/src/blobs/bodies by scripts/sync-design-assets.mjs.\nexport const faces: Record<string, string> = ${JSON.stringify(faces, null, 2)};\n`,
);

out(
  resolve(target, "channelMarks.ts"),
  `// Synced from packages/ui/src/channel-marks.ts by scripts/sync-design-assets.mjs.\n${readFileSync(resolve(shared, "src/channel-marks.ts"), "utf8")}`,
);

if (behind.length) {
  console.error(
    `These phone files are behind the panel, APX Kit or packages/ui:\n  ${behind.join("\n  ")}\nRun npm run sync:design in apps/mobile and commit them with the change.`,
  );
  process.exitCode = 1;
}
