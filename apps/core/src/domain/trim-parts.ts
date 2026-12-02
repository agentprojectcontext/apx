// What threads.get sends of the parts a transcript shows folded; threads.part reads one whole.
import type { Message, Part } from "@apx/protocol";

/** Characters of a tool call's detail kept as its preview. */
export const TOOL_DETAIL_PREVIEW = 400;

/** A tool call's detail cut to its start, and a change's files without their diffs (files.diff reads one). */
function trimPart(part: Part): Part {
  if (part.type === "tool" && part.detail && part.detail.length > TOOL_DETAIL_PREVIEW)
    return { ...part, detail: part.detail.slice(0, TOOL_DETAIL_PREVIEW), detail_size: part.detail.length };
  if (part.type === "changes" && part.files.some((f) => f.diff !== undefined))
    return { ...part, files: part.files.map(({ diff: _diff, ...file }) => file) };
  return part;
}

export function trimMessage(message: Message): Message {
  const parts = message.parts.map(trimPart);
  return parts.some((p, i) => p !== message.parts[i]) ? { ...message, parts } : message;
}
