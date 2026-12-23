import { createHash } from "node:crypto";
import { lineage } from "../domain/projects.ts";
import type { Store } from "../domain/store.ts";
import { projectSecretName, type Secrets } from "../secrets.ts";
import type { McpDef } from "./config.ts";
import { definitionValues, secretNames } from "./definition-secrets.ts";

/** The variables a server runs with in a project, and the server as it runs there. */
export function projectValues(store: Store, secrets: Secrets) {
  /** A project's own values first, then its parent's for a subproject (domain/projects.ts lineage). */
  const valuesIn = (projectId: string | undefined) => lineage(store.projects, projectId);
  /** An owner's server in a project with its own value for one of its variables runs as a copy of its own there. */
  const inProject = (d: McpDef, projectId: string | undefined): McpDef => {
    if (!projectId) return d;
    const names = secretNames(d);
    if (!names.length) return d;
    const projects = valuesIn(projectId);
    const sources = names.sort().map((n) => {
      const p = projects.find((id) => secrets.has(`secret://${projectSecretName(id, n)}`));
      return [n, p] as const;
    });
    if (!sources.some(([, p]) => p)) return d;
    const revisions = new Map(secrets.list().map((s) => [s.name, s.updated_at]));
    const identity = sources.map(([n, p]) => [n, p ?? null, revisions.get(p ? projectSecretName(p, n) : n) ?? null]);
    const credential_key = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
    return { ...d, values_of: projectId, credential_key };
  };

  const valuesOf = (d: McpDef) => definitionValues(d, (ref) => secrets.resolveIn(ref, valuesIn(d.values_of)));
  /** The server as its sign-in knows it, at the address it runs at now; undefined while a variable it needs is unset. */
  const signsInAt = (d: McpDef) => {
    if (!d.url) return undefined;
    const { missing, fill } = valuesOf(d);
    return missing.length ? undefined : { ...d, address: fill(d.url) };
  };

  return { valuesIn, inProject, valuesOf, signsInAt };
}
