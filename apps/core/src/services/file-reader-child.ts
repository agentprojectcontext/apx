import fs from "node:fs";
import path from "node:path";
import { insideReal, real, samePath } from "../paths.ts";
import { bindFile, checkFileBinding } from "./file-binding.ts";
import { fileMetadata } from "./file-metadata.ts";
import type { FileReadRequest, ReaderRequest } from "./file-reader.ts";

function read(request: FileReadRequest): Buffer {
  const { file, base, maxBytes, document, followLinks } = request;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 20 * 1024 * 1024)
    throw new Error("invalid file limit");
  const at =
    base === undefined && !followLinks
      ? path.join(real(path.dirname(file)), path.basename(file))
      : real(path.resolve(base ?? ".", file));
  if (request.binding && !samePath(at, request.binding.path))
    throw new Error("file resolution changed after authorization; try again");
  if (base !== undefined) {
    const hidden = (p: string) => p.split(/[\\/]/).some((s) => s.toLowerCase() === ".git");
    if (!insideReal(base, file) || hidden(file) || hidden(path.relative(real(base), at)))
      throw new Error("file is outside the work folder or inside .git");
  }
  const binding = request.binding ?? bindFile(at);
  if (!binding) throw new Error("file does not exist");
  const fd = fs.openSync(at, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    checkFileBinding(binding, at, stat);
    if (!stat.isFile()) throw new Error("path is not a regular file");
    if (stat.size > maxBytes)
      throw new Error(
        document
          ? `document is over ${maxBytes} bytes`
          : maxBytes === 20 * 1024 * 1024
            ? "file is over 20 MB"
            : `file is over ${maxBytes} bytes`,
      );
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) throw new Error("file changed while reading");
      offset += count;
    }
    checkFileBinding(binding, at, fs.fstatSync(fd));
    if (document) {
      if (bytes.includes(0)) throw new Error("document is not a text file");
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error("document must contain valid UTF-8 text");
      }
    }
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

process.on("message", (request: ReaderRequest) => {
  try {
    const result = "read" in request ? read(request.read) : fileMetadata(request.metadata);
    if (!(result instanceof Buffer) && Buffer.byteLength(JSON.stringify(result)) > 1024 * 1024)
      throw new Error("folder metadata is over the file-reader limit");
    process.send?.({ result });
  } catch (err) {
    process.send?.({ error: err instanceof Error ? err.message : "file read failed" });
  }
});
process.on("disconnect", () => {
  process.removeAllListeners("message");
});
