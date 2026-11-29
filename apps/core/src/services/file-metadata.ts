import fs from "node:fs";
import { insideReal, real } from "../paths.ts";
import { type Access, diskWorktrees, type JudgeOptions, judge, type Root, tempAreas } from "../tools/folders.ts";
import { DirectoryLimitError, directoryEntries } from "./file-directory.ts";

export type MetadataRequest =
  | { op: "real"; path: string }
  | { op: "inside"; base: string; path: string }
  | { op: "names"; path: string }
  | { op: "stat"; path: string }
  | { op: "worktrees"; project: { path?: string; present?: boolean } | undefined }
  | { op: "temp"; home: string }
  | { op: "judge"; roots: Root[]; file: string; from: string; options: JudgeOptions };

export type MetadataResult = string | string[] | boolean | Access | { file: boolean; directory: boolean } | null;

export function fileMetadata(request: MetadataRequest): MetadataResult {
  switch (request.op) {
    case "real":
      return real(request.path);
    case "inside":
      return insideReal(request.base, request.path);
    case "names":
      try {
        return directoryEntries(request.path).map((entry) => entry.name);
      } catch (err) {
        if (err instanceof DirectoryLimitError) throw err;
        return [];
      }
    case "stat": {
      const stat = fs.statSync(request.path, { throwIfNoEntry: false });
      return stat ? { file: stat.isFile(), directory: stat.isDirectory() } : null;
    }
    case "temp":
      return tempAreas(request.home);
    case "judge":
      return judge(request.roots, request.file, request.from, request.options);
    case "worktrees":
      return diskWorktrees(request.project);
  }
}

export type FilePolicy<T> = Generator<MetadataRequest, T, MetadataResult>;
export function runFilePolicy<T>(policy: FilePolicy<T>): T {
  let step = policy.next();
  while (!step.done) {
    let result: MetadataResult;
    try {
      result = fileMetadata(step.value);
    } catch (err) {
      step = policy.throw(err);
      continue;
    }
    step = policy.next(result);
  }
  return step.value;
}
