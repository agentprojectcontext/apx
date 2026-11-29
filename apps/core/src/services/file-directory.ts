import fs from "node:fs";

export class DirectoryLimitError extends Error {}

export function directoryEntries(file: string): fs.Dirent[] {
  const dir = fs.opendirSync(file);
  const result: fs.Dirent[] = [];
  let bytes = 0;
  try {
    for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
      bytes += Buffer.byteLength(entry.name);
      if (result.length >= 8192 || bytes > 512 * 1024)
        throw new DirectoryLimitError("folder listing is over the file-reader limit");
      result.push(entry);
    }
    return result;
  } finally {
    dir.closeSync();
  }
}

export function smallTextFile(file: string): string {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 16 * 1024)
      throw new DirectoryLimitError("worktree pointer is not a bounded regular file");
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const read = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!read) throw new Error("worktree pointer changed while reading");
      offset += read;
    }
    return bytes.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}
