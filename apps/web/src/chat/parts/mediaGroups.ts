// A message's pictures and videos as blocks of their own: side by side they form one grid or one carousel.
import type { Part } from "@apx/protocol";
import { stickerDisplayText, withoutStickerNote } from "@apx/protocol/sticker-display";

export type ImageLike = Extract<Part, { type: "image" }> | Extract<Part, { type: "file" }>;
export type VideoPart = Extract<Part, { type: "file" }>;

export type MediaBlock =
  | { kind: "images"; parts: ImageLike[]; key: string }
  | { kind: "videos"; parts: VideoPart[]; key: string }
  | { kind: "part"; part: Part; index: number };

const isImage = (p: Part): p is ImageLike =>
  p.type === "image"
    ? Boolean((p.media_id && !p.removed_at) || p.url)
    : p.type === "file" && !p.document && !p.removed_at && p.mime.startsWith("image/");
const isVideo = (p: Part): p is VideoPart =>
  p.type === "file" && !p.document && !p.removed_at && p.mime.startsWith("video/");

/** A picture whose file was removed to free space, as the file chip that says so. */
export function removedImage(p: Extract<Part, { type: "image" }>): VideoPart | undefined {
  if (!p.removed_at || !p.media_id) return undefined;
  return {
    type: "file",
    media_id: p.media_id,
    mime: p.mime ?? "image/*",
    name: p.alt,
    bytes: 0,
    removed_at: p.removed_at,
  };
}

/** `skip`: parts shown elsewhere (tool calls fold into their own group), which do not split a run of media. */
export function mediaBlocks(parts: readonly Part[], skip: (p: Part) => boolean = () => false): MediaBlock[] {
  const out: MediaBlock[] = [];
  parts.forEach((part, index) => {
    if (skip(part)) return;
    const last = out.at(-1);
    if (isImage(part)) {
      if (last?.kind === "images") last.parts.push(part);
      else out.push({ kind: "images", parts: [part], key: `m:${index}` });
    } else if (isVideo(part)) {
      if (last?.kind === "videos") last.parts.push(part);
      else out.push({ kind: "videos", parts: [part], key: `m:${index}` });
    } else out.push({ kind: "part", part, index });
  });
  return out;
}

/**
 * Voice notes and the files that are not pictures or videos (those show as media blocks), shown in a bubble; a
 * picture or video whose file was removed shows here too, as a chip that says so.
 */
export function bubbleFiles(parts: readonly Part[]): Array<Extract<Part, { type: "file" | "audio" }>> {
  return parts.flatMap((p): Array<Extract<Part, { type: "file" | "audio" }>> => {
    if (p.type === "audio") return [p];
    if (p.type === "image") return removedImage(p) ? [removedImage(p) as VideoPart] : [];
    if (p.type !== "file") return [];
    return p.document || p.removed_at || !/^(image|video)\//.test(p.mime) ? [p] : [];
  });
}

/**
 * A channel message that was only files says so in words for the agent, and a sticker says what it means; where the
 * files show, those words go.
 */
export function withoutFilesNote(parts: readonly Part[], text: string): string {
  const attached = parts.some((p) => p.type === "file" || p.type === "image" || p.type === "audio");
  if (!attached) return stickerDisplayText(text);
  // Bare notes and identical human captions need provenance; see HISTORY.md#attachment-note-provenance.
  const source = parts.find((p) => p.type === "text" && p.text === text);
  if (source?.type === "text") {
    for (const note of (source.attachment_notes ?? []).toReversed()) {
      if (text === note) text = "";
      else if (text.endsWith(`\n${note}`)) text = text.slice(0, -note.length - 1);
      else break;
    }
  }
  return text.trim() === "[attached files]" ? "" : withoutStickerNote(text);
}
