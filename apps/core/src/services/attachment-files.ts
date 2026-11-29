import fs from "node:fs";
import path from "node:path";
import { DOCUMENT_MAX_BYTES } from "@apx/protocol/client";
import type { Store } from "../domain/store.ts";
import type { FileBinding } from "./file-binding.ts";
import { readFileIsolated } from "./file-reader.ts";
import { saveUpload } from "./uploads.ts";

const MAX_BYTES = 20 * 1024 * 1024;
const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  flac: "audio/flac",
  aac: "audio/aac",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

/** A file's type by its extension. */
export const mimeOf = (name: string): string =>
  MIME[path.extname(name).slice(1).toLowerCase()] ?? "application/octet-stream";

/** Reads stored media without following links, blocking on special files or growing beyond the size limit. */
export function readStoredAttachment(file: string): Buffer {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES || !stat.size) throw new Error("file unavailable or over 20 MB");
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) throw new Error("file changed while attaching");
      offset += count;
    }
    if (fs.fstatSync(fd).size !== stat.size) throw new Error("file changed while attaching");
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

/** Reads stored media without letting a stalled filesystem hold the core. */
export const readStoredAttachmentAsync = (file: string) => readFileIsolated({ file, maxBytes: MAX_BYTES });

/** Takes a bounded snapshot; subsequent edits or deletion cannot break the chat attachment. */
export async function saveLocalAttachment(
  home: string,
  store: Store,
  base: string,
  thread: string,
  file: string,
  document = false,
  beforeSave?: () => void,
  binding?: FileBinding,
) {
  if (document && !/\.(md|markdown|txt)$/i.test(file))
    throw new Error("documents must be .md, .markdown or .txt files");
  const bytes = await readFileIsolated({
    file,
    base,
    maxBytes: document ? DOCUMENT_MAX_BYTES : MAX_BYTES,
    document,
    binding,
  });
  beforeSave?.();
  const name = path.basename(file);
  return saveUpload(home, store, { name, mime: mimeOf(name), bytes, thread }, MAX_BYTES);
}
