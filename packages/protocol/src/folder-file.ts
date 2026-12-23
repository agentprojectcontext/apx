// What a file of a project's APX folder is to its owner, the same in the panel and the phone.
export type FolderFile = { is: "agent"; name: string } | { is: "settings" } | { is: "memory" } | { is: "file" };

/** `path` as the core lists it, inside the folder; `file` for anything without a name of its own. */
export function folderFile(path: string): FolderFile {
  const file = path.replaceAll("\\", "/");
  const agent = /^agents\/(.+)\.md$/.exec(file)?.[1];
  if (agent) return { is: "agent", name: agent };
  if (file === "project.json") return { is: "settings" };
  return file === "memory.md" ? { is: "memory" } : { is: "file" };
}
