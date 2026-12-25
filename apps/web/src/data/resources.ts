// Resource calls return undefined on failure; screens with inline recovery can handle the notice themselves.
import type { McpServerStatus, Params, SecretInfo, SkillCandidate, SkillImportSource, SkillInfo } from "@apx/protocol";
import { t } from "../i18n/index.ts";
import { client } from "./client.ts";
import { notify } from "./notices.ts";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type FailureOptions = { quiet?: boolean; onError?(error: unknown): void };

async function attempt<T>(work: () => Promise<T>, options: FailureOptions = {}): Promise<T | undefined> {
  try {
    return await work();
  } catch (e) {
    options.onError?.(e);
    if (!options.quiet) notify(t("res.error", { error: errText(e) }));
    return undefined;
  }
}

const scoped = (project: string | undefined) => (project ? { project } : {});

export const listSkills = (project?: string) =>
  attempt(async () => (await client.call("skills.list", scoped(project))).skills);

export const getSkill = (name: string, project?: string) =>
  attempt(() => client.call("skills.get", { name, ...scoped(project) }));

/** One of its files, to read; without `text` it cannot be shown here. */
export const getSkillFile = (name: string, file: string, project?: string) =>
  attempt(() => client.call("skills.file", { name, file, ...scoped(project) }));

/** Shows its SKILL.md in Finder, on the core's computer. */
export const revealSkill = (name: string, project?: string) =>
  attempt(() => client.call("skills.reveal", { name, ...scoped(project) }));

export const saveSkill = (name: string, target: "global" | "project", content: string, project?: string) =>
  attempt(async () => (await client.call("skills.save", { name, target, content, ...scoped(project) })).skill);

/** Reads a folder, zip or repository and lists the skills in it (nothing is kept). */
export const previewSkillImport = (source: SkillImportSource, project?: string) =>
  attempt(
    async () =>
      (await client.call("skills.preview", { source, target: project ? "project" : "global", ...scoped(project) }))
        .candidates,
  );

/** Copies the picked skills (by candidate id) into APX's skills, or the project's with `project`. */
export const importSkills = (source: SkillImportSource, pick: string[], replace: boolean, project?: string) =>
  attempt(() =>
    client.call("skills.import", { source, pick, replace, target: project ? "project" : "global", ...scoped(project) }),
  );

export const toggleSkill = (name: string, on: boolean, project?: string) =>
  attempt(() => client.call("skills.toggle", { name, on, ...scoped(project) }));

export const listMcp = (project?: string, options?: FailureOptions) =>
  attempt(async () => (await client.call("mcp.list", scoped(project))).servers, options);

export const toggleMcp = (project: string, server: string, on: boolean) =>
  attempt(async () => (await client.call("mcp.toggle", { project, server, on })).servers);

export const trustMcp = (project: string | undefined, server: string, trusted: boolean) =>
  attempt(async () => (await client.call("mcp.trust", { ...scoped(project), server, trusted })).server);

export const testMcp = (s: McpServerStatus) =>
  attempt(() =>
    client.call("mcp.test", { scope: s.scope, server: s.name, ...(s.project_id ? { project: s.project_id } : {}) }),
  );

/** Finishes a sign-in whose page ended, in a browser on another device, on an address that did not load. */
export const finishMcpSignIn = (s: Pick<McpServerStatus, "scope" | "name" | "project_id">, url: string) =>
  attempt(
    async () =>
      (
        await client.call("mcp.finishSignIn", {
          scope: s.scope,
          server: s.name,
          url,
          ...(s.project_id ? { project: s.project_id } : {}),
        })
      ).server,
    { quiet: true },
  );

export const signInMcp = (s: McpServerStatus) =>
  attempt(
    async () =>
      (
        await client.call("mcp.signIn", {
          scope: s.scope,
          server: s.name,
          ...(s.connection_generation ? { connection_generation: s.connection_generation } : {}),
          ...(s.project_id ? { project: s.project_id } : {}),
        })
      ).server,
  );

export type McpDraft = {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
  project?: string | null;
  /** A global server: the projects it is turned off in. */
  off_in?: string[];
};

/** Adds or replaces one of the owner's servers (or, with `project`, one in its .apx/mcps.json); null removes it. */
export const setMcp = (name: string, server: McpDraft | null, project?: string) =>
  attempt(async () => (await client.call("mcp.set", { name, server, ...(project ? { project } : {}) })).servers);

/** Turns a server it can edit on or off everywhere, keeping how it is defined. */
export const setMcpOn = (s: McpServerStatus, on: boolean) =>
  s.definition
    ? setMcp(s.name, { ...s.definition, enabled: on }, s.scope === "project" ? s.project_id : undefined)
    : Promise.resolve(undefined);

export const listSecrets = (project?: string, options?: FailureOptions) =>
  attempt(async () => (await client.call("secrets.list", scoped(project))).secrets, options);

/** Stores (or with null removes) a variable; its value never comes back to the panel. */
/** `project`: that project's own value, over the global one there. */
export const setSecret = (name: string, value: string | null, project?: string) =>
  attempt(() => client.call("secrets.set", { name, value, ...(project ? { project } : {}) }));

/** Stores a variable with what it is for, or a sign-in (`login`: a username and a password). */
export const saveSecret = (params: Params<"secrets.set">) => attempt(() => client.call("secrets.set", params));

/** Where agents may sign in with a stored variable; an empty list takes them all away. */
export const setSecretSites = (name: string, sites: SecretInfo["sites"], project?: string) =>
  attempt(() => client.call("secrets.set_sites", { name, sites, ...(project ? { project } : {}) }));

/** Moves a stored variable to another project's own (or, without `to`, to the global ones); the value stays in the core. */
export const moveSecret = (name: string, project: string | undefined, to: string | undefined) =>
  attempt(() => client.call("secrets.move", { name, to: to ?? null, ...(project ? { project } : {}) }));

export type { McpServerStatus, SecretInfo, SkillCandidate, SkillImportSource, SkillInfo };

export const getInheritance = (project: string) => attempt(() => client.call("resources.inheritance", { project }));

export const setInheritance = (project: string, kind: "skills" | "mcp", on: boolean) =>
  attempt(() => client.call("resources.inherit", { project, kind, on }));

export const listApprovals = (options?: FailureOptions) =>
  attempt(async () => (await client.call("tools.approvals", {})).approvals, options);
export const revokeApproval = (key: string, thread?: string, agent?: string, options?: FailureOptions) =>
  attempt(
    () => client.call("tools.revoke", { key, ...(thread ? { thread } : {}), ...(agent ? { agent } : {}) }),
    options,
  );
const permissionTarget = (s: McpServerStatus, project?: string) => ({
  scope: s.scope,
  server: s.name,
  ...scoped(s.scope === "project" ? (s.project_id ?? project) : (s.values_of ?? s.project_id)),
  ...(s.scope === "global" ? { values_of: s.values_of ?? null } : {}),
  ...(s.credential_key ? { credential_key: s.credential_key } : {}),
});

/** Its tools and their permissions, or why the server did not start (`error`). */
export const mcpPermissions = (s: McpServerStatus, project?: string) =>
  attempt(() => client.call("mcp.tools", permissionTarget(s, project)));
export const approveMcpTool = (s: McpServerStatus, tool: string, project?: string) =>
  attempt(() => client.call("mcp.approveTool", { ...permissionTarget(s, project), tool }));

/** "all": every tool, those the server adds later too; "ask": none. A server setting: it needs no running server. */
export const setMcpToolMode = (s: McpServerStatus, mode: "ask" | "all", project?: string) =>
  attempt(async () => {
    await client.call("mcp.toolMode", { ...permissionTarget(s, project), mode });
    return { ok: true };
  });

/** Only these tools, picked one by one (new ones will ask); a failure stops the batch and shows a notice. */
export const pickMcpTools = (s: McpServerStatus, tools: string[], project?: string) =>
  attempt(async () => {
    await client.call("mcp.toolMode", { ...permissionTarget(s, project), mode: "ask" });
    for (const tool of tools) await client.call("mcp.approveTool", { ...permissionTarget(s, project), tool });
    return { ok: true };
  });
