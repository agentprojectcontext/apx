import fs from "node:fs";
import type { Store } from "../domain/store.ts";
import type { McpDef } from "./config.ts";
import type { SignInServer } from "./oauth.ts";

/** Where the server of a kept sign-in runs now ("gone": nowhere; undefined: it cannot be told at the moment). */
export function signInNow<T>(
  store: Store,
  s: SignInServer,
  find: (scope: McpDef["scope"], name: string, project?: string) => McpDef | undefined,
  at: (d: McpDef) => T | undefined,
): T | "gone" | undefined {
  const projectId = s.project_id ?? s.values_of;
  const project = projectId ? store.projects.get(projectId) : undefined;
  if (projectId && (!project || project.registered === false)) return "gone";
  // Its folder is away (a disk not mounted): the server is not removed.
  if (s.scope === "project" && project?.path && !(project.present && fs.existsSync(project.path))) return undefined;
  const extension = s.extension_id ? store.extensions.get(s.extension_id) : undefined;
  if (s.extension_id && !extension) return "gone";
  const d = find(s.scope, s.name, projectId);
  // One turned off is still there; one its new version dropped is not.
  if (!d && extension && Object.keys(extension.manifest.mcp).some((n) => `${extension.id}-${n}` === s.name))
    return undefined;
  if (!d?.url || d.extension_id !== s.extension_id || d.values_of !== s.values_of) return "gone";
  return at(d);
}
