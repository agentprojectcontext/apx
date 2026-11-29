import fs from "node:fs";
import { samePath } from "../paths.ts";

export type FileBinding = {
  path: string;
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
};

export function bindFile(file: string): FileBinding | undefined {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (stat.isSymbolicLink()) throw new Error("refusing to read a symbolic link");
  if (!samePath(fs.realpathSync(file), file)) throw new Error("file resolution changed while authorizing; try again");
  return { path: file, dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
}

export function checkFileBinding(binding: FileBinding, file: string, stat: fs.Stats): void {
  const now = fs.lstatSync(file);
  if (
    now.isSymbolicLink() ||
    now.dev !== binding.dev ||
    now.ino !== binding.ino ||
    now.size !== binding.size ||
    now.mtimeMs !== binding.mtimeMs ||
    now.ctimeMs !== binding.ctimeMs ||
    !samePath(binding.path, file) ||
    !samePath(fs.realpathSync(file), binding.path) ||
    stat.dev !== binding.dev ||
    stat.ino !== binding.ino ||
    stat.size !== binding.size ||
    stat.mtimeMs !== binding.mtimeMs ||
    stat.ctimeMs !== binding.ctimeMs
  )
    throw new Error("file changed after authorization; try again");
}
