import path from "node:path";
import { worksForOwner } from "../domain/owner-work.ts";
import type { Store } from "../domain/store.ts";
import { isInside } from "../paths.ts";
import type { FilePolicy, MetadataRequest } from "../services/file-metadata.ts";
import {
  type Access,
  artifactSources,
  type FolderThread,
  type Root,
  readOnlyFolders,
  scratchDir,
  scratchRoot,
  workDir,
} from "./folders.ts";

function* request<T>(operation: MetadataRequest): FilePolicy<T> {
  return (yield operation) as T;
}
function* trees(store: Store, project: string | undefined): FilePolicy<string[]> {
  const p = project ? store.projects.get(project) : undefined;
  return yield* request<string[]>({
    op: "worktrees",
    project: p?.path ? { path: p.path, present: p.present } : undefined,
  });
}
const ownersChat = (store: Store, id: string) => {
  const thread = store.threads.get(id);
  return !!thread && worksForOwner(store, thread);
};

export const folderPolicyVersion = (store: Store, thread: { id: string }): string => {
  const current = store.threads.get(thread.id);
  return JSON.stringify({
    projects: store.projects
      .list()
      .map((p) => ({ id: p.id, path: p.path, present: p.present, read_only_folders: p.read_only_folders }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    protection: store.projectProtection.list(),
    migrations: store.agentMigrationPending.list(),
    scope: thread,
    current: current && {
      project_id: current.project_id,
      cwd: current.cwd,
      write: current.write,
      parent_id: current.parent_id,
      channel: current.channel,
    },
  });
};

export function checkFolderPolicy(store: Store, thread: { id: string }, version: string): void {
  if (folderPolicyVersion(store, thread) !== version) throw new Error("folder permissions changed; try again");
}

/** One policy, driven synchronously for legacy callers or by the isolated reader for file requests. */
export function* rootsPolicy(store: Store, home: string, thread: FolderThread): FilePolicy<Root[]> {
  const restricted = thread.principal?.owner
    ? []
    : store.projectProtection
        .list()
        .filter((p) => p.project !== (thread.principal ? thread.principal.project : thread.project_id));
  const pending = thread.principal?.owner
    ? []
    : store.agentMigrationPending.list().flatMap((p) => [{ project: p.source }, { project: p.destination }]);
  const denied: string[] = [];
  for (const p of [...restricted, ...pending]) {
    const project = store.projects.get(p.project);
    if (project?.path) denied.push(project.path, ...(yield* trees(store, p.project)));
  }
  const kept =
    Boolean(thread.cwd) && (thread.write === "read-only" || thread.reach === "fenced" || thread.confined === true);
  const own: Root[] = [];
  if (!kept) {
    const p = thread.project_id ? store.projects.get(thread.project_id) : undefined;
    const dirs = [...(thread.cwd && p?.path && p.present ? [p.path] : []), ...(yield* trees(store, thread.project_id))];
    own.push(...dirs.map((dir) => ({ dir, write: true, scratch: false })));
  }
  const closed = new Set([...restricted, ...pending].map((p) => p.project));
  const temp: Root[] = [];
  if (!thread.confined && (thread.reach === "read" || thread.reach === "all") && ownersChat(store, thread.id)) {
    const root = scratchRoot(home);
    for (const name of yield* request<string[]>({ op: "names", path: root })) {
      const project = store.threads.get(name)?.project_id;
      if ((project && closed.has(project)) || !ownersChat(store, name)) continue;
      temp.push({ dir: path.join(root, name), write: false, scratch: true });
    }
  }
  temp.push({ dir: scratchRoot(home), write: false, scratch: true, off: true });
  if (!thread.confined) {
    const dirs = yield* request<string[]>({ op: "temp", home });
    temp.push(...dirs.map((dir) => ({ dir, write: true, scratch: true })));
  }
  const others: Root[] = [];
  if (thread.reach === "read" && !kept) {
    const apx = yield* request<string>({ op: "real", path: home });
    for (const p of store.projects.list()) {
      if (!p.path || !p.present || p.id === thread.project_id) continue;
      const at = yield* request<string>({ op: "real", path: p.path });
      if (isInside(at, apx) || isInside(apx, at)) continue;
      for (const dir of [p.path, ...(yield* trees(store, p.id))]) {
        let locked = false;
        for (const d of denied) {
          if (yield* request<boolean>({ op: "inside", base: d, path: dir })) {
            locked = true;
            break;
          }
        }
        if (!locked) others.push({ dir, write: true, scratch: false });
      }
    }
  }
  return [
    { dir: workDir(store, home, thread), write: true, scratch: false },
    ...denied.map((dir) => ({ dir, write: false, scratch: false, off: true, protected: true })),
    { dir: scratchDir(store, home, thread), write: true, scratch: true },
    { dir: artifactSources(home, thread.project_id), write: true, scratch: false },
    ...own,
    ...readOnlyFolders(store, thread).map((dir) => ({ dir, write: false, scratch: false })),
    ...temp,
    ...others,
    ...(thread.granted ?? []).map((dir) => ({ dir, write: true, scratch: false })),
    ...(thread.lent ?? []).map((dir) => ({ dir, write: thread.lentWrite === true, scratch: false, lent: true })),
    ...(thread.reach === "all" || thread.reach === "read"
      ? [{ dir: path.parse(home).root, write: thread.reach === "all", scratch: false, anywhere: { home } }]
      : []),
  ];
}

export function* accessPolicy(
  store: Store,
  home: string,
  thread: FolderThread,
  file: string,
  o: { cwd?: string | undefined; write?: boolean; bind?: boolean } = {},
): FilePolicy<Access> {
  const roots = yield* rootsPolicy(store, home, thread);
  const where = { home, project: Boolean(thread.project_id) };
  let from = roots[0]?.dir ?? home;
  if (o.cwd !== undefined) {
    const dir = yield* request<Access>({ op: "judge", roots, file: o.cwd, from, options: where });
    if ("refused" in dir) return dir;
    from = dir.at;
  }
  const name = o.cwd === undefined || path.isAbsolute(file) ? file : path.join(o.cwd, file);
  return yield* request<Access>({
    op: "judge",
    roots,
    file,
    from,
    options: { ...where, write: o.write ?? false, bind: o.bind ?? false, name },
  });
}
