import { client } from "./client.ts";
import { mediaUrl } from "./media.ts";

/** media.speak takes at most this many characters. */
const SPEAK_CHARS = 4000;

export async function prepareSpeech(text: string, current: () => boolean) {
  if (!current()) return;
  const r = await client.call("media.speak", { text: plainWords(text).slice(0, SPEAK_CHARS) });
  if (!current()) return;
  const url = await mediaUrl(r.media.id);
  if (current()) return new Audio(url);
}

/** Markdown as it would be said: no code fences, link targets, emphasis marks or list bullets. */
function plainWords(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(.+?)\1/g, "$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
