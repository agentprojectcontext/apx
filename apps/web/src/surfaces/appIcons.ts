import type { SurfaceSummary } from "@apx/protocol";
import { useSyncExternalStore } from "react";
import { notify } from "../data/notices.ts";
import { t } from "../i18n/index.ts";

// An artifact with an icon of its own outside APX (Applications on a Mac, the desktop and Start on Windows, the app
// menu on Linux): the desktop app writes it, the panel draws its face. See rules/DECISIONS.md#d-296.

type Platform = "darwin" | "win32" | "linux";

let withIcon: ReadonlySet<string> = new Set();
const subs = new Set<() => void>();
let loaded = false;

function set(ids: Iterable<string>): void {
  withIcon = new Set(ids);
  for (const f of subs) f();
}

async function load(): Promise<void> {
  const list = await window.apxDesktop?.appIcons?.().catch(() => []);
  set((list ?? []).map((i) => i.id));
}

function subscribe(f: () => void): () => void {
  if (!loaded) {
    loaded = true;
    void load();
  }
  subs.add(f);
  return () => subs.delete(f);
}

/** The system this desktop app runs on, when it can give an artifact an icon; undefined on the web. */
export function appIconPlatform(): Platform | undefined {
  const desktop = window.apxDesktop;
  if (!desktop?.addAppIcon) return undefined;
  const p = desktop.platform;
  return p === "darwin" || p === "win32" ? p : "linux";
}

/** Re-renders when an icon is added or removed. */
export function useAppIcons(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => withIcon);
}

export function hasAppIcon(id: string): boolean {
  return withIcon.has(id);
}

// Tile tones whose strong color carries white text; the artifact's id picks one, so two apps rarely match.
const TONES = ["brand", "violet", "info", "warning"] as const;

function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619);
  return h >>> 0;
}

/** The first character a person reads in the title (an emoji or a letter), upper case. */
export function iconGlyph(title: string): string {
  const text = title.trim();
  const first = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)][0]?.segment;
  return (first ?? "A").toLocaleUpperCase();
}

/** The design system's colors in the light theme, whatever the panel shows now, so an icon looks the same. */
function lightTokens(names: string[]): Record<string, string> {
  const probe = document.createElement("span");
  probe.setAttribute("data-apx-look", document.documentElement.getAttribute("data-apx-look") ?? "minimal");
  probe.setAttribute("data-apx-mode", "light");
  probe.hidden = true;
  document.body.append(probe);
  const css = getComputedStyle(probe);
  const out = Object.fromEntries(names.map((n) => [n, css.getPropertyValue(n).trim()]));
  probe.remove();
  return out;
}

/** The artifact's face as a 1024 px PNG: its first letter on a rounded square, inside the macOS icon grid. */
function drawAppIcon(s: Pick<SurfaceSummary, "id" | "title">): string | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const g = canvas.getContext("2d");
  if (!g) return undefined;
  const tone = TONES[hash(s.id) % TONES.length];
  const c = lightTokens([
    `--apx-${tone}`,
    `--apx-${tone}-soft-fg`,
    "--apx-accent-fg",
    "--apx-overlay",
    "--apx-font-sans",
  ]);
  // macOS draws apps as an 824 px rounded square centred in 1024 px; Windows and Linux show that shape well too.
  const fill = g.createLinearGradient(0, 100, 0, 924);
  fill.addColorStop(0, c[`--apx-${tone}`] ?? "");
  fill.addColorStop(1, c[`--apx-${tone}-soft-fg`] ?? "");
  g.shadowColor = c["--apx-overlay"] ?? "";
  g.shadowBlur = 28;
  g.shadowOffsetY = 12;
  g.beginPath();
  g.roundRect(100, 100, 824, 824, 186);
  g.fillStyle = fill;
  g.fill();
  g.shadowBlur = 0;
  g.shadowOffsetY = 0;
  g.fillStyle = c["--apx-accent-fg"] ?? "";
  g.font = `600 460px ${c["--apx-font-sans"] || "system-ui"}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const glyph = iconGlyph(s.title);
  const m = g.measureText(glyph);
  // Centred on the glyph's own ink, not the font's line box.
  const y = 512 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  g.fillText(glyph, 512, y, 680);
  return canvas.toDataURL("image/png");
}

const MADE = {
  darwin: "artifact.appIconMadeMac",
  win32: "artifact.appIconMadeWin",
  linux: "artifact.appIconMadeLinux",
} as const;

export async function addAppIcon(s: SurfaceSummary): Promise<void> {
  const platform = appIconPlatform();
  const image = drawAppIcon(s);
  const made = platform && image ? await window.apxDesktop?.addAppIcon?.(s.id, s.title, image).catch(() => null) : null;
  if (!made || !platform) {
    notify(t("artifact.appIconFailed"));
    return;
  }
  set([...withIcon, s.id]);
  notify(t(MADE[platform], { name: made.name }), "info");
}

export async function removeAppIcon(s: SurfaceSummary): Promise<void> {
  await window.apxDesktop?.removeAppIcon?.(s.id).catch(() => false);
  await load();
}
