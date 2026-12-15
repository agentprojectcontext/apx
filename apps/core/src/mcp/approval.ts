import { createHash } from "node:crypto";
import type { ApprovalTarget } from "../domain/approvals.ts";
import type { McpDef } from "./config.ts";

export type McpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string };
};

export const serverApprovalId = (d: Pick<McpDef, "scope" | "project_id" | "name">) =>
  JSON.stringify([d.scope, d.project_id ?? "", d.name]);

type Seen = Pick<McpDef, "scope" | "project_id" | "name" | "values_of" | "credential_key">;

/** One connection as the core runs it: scope, project, whose values it uses, their identity when a project's, name. */
export const connectionKey = (d: Seen) =>
  `${d.scope}:${d.project_id ?? ""}:${d.values_of ?? ""}${d.credential_key ? `:${d.credential_key}` : ""}:${d.name}`;

/** The connection a `connectionKey` names; a server's name may hold colons, a credential identity is a sha256. */
export function connectionOf(key: string): Seen {
  const [scope, project = "", valuesOf = "", ...rest] = key.split(":");
  const credential = rest.length > 1 && /^[0-9a-f]{64}$/.test(rest[0] ?? "") ? rest.shift() : undefined;
  return {
    scope: scope === "project" ? "project" : "global",
    project_id: project || undefined,
    values_of: valuesOf || undefined,
    ...(credential ? { credential_key: credential } : {}),
    name: rest.join(":"),
  };
}

/** The tool name a server-wide grant ("allow all") is stored under. */
const ALL_TOOLS = "*";

/**
 * "Allow all" for one server: bound to its definition and credential scope like a tool's grant, but to no tool
 * contract, so tools the server adds later are covered too. DECISIONS.md#d-219
 */
export function mcpServerApproval(
  d: Pick<McpDef, "scope" | "project_id" | "name" | "hash" | "values_of" | "only" | "credential_key">,
): ApprovalTarget {
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        serverApprovalId(d),
        d.hash,
        d.values_of ?? "",
        ...(d.credential_key ? [d.credential_key] : []),
        ALL_TOOLS,
      ]),
    )
    .digest("hex");
  return {
    key,
    server: serverApprovalId(d),
    credential_scope: d.values_of ?? null,
    tool: ALL_TOOLS,
    ...((d.project_id ?? d.values_of ?? d.only) ? { project_id: d.project_id ?? d.values_of ?? d.only } : {}),
    permanent: false,
  };
}

/** Definition, credential scope and tool contract bind approval; names alone are not authority. */
export function mcpApproval(d: McpDef, t: McpTool): ApprovalTarget {
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        serverApprovalId(d),
        d.hash,
        d.values_of ?? "",
        ...(d.credential_key ? [d.credential_key] : []),
        t.name,
        t.inputSchema,
        t.annotations,
      ]),
    )
    .digest("hex");
  return {
    key,
    server: serverApprovalId(d),
    credential_scope: d.values_of ?? null,
    tool: t.name,
    ...((d.project_id ?? d.values_of ?? d.only) ? { project_id: d.project_id ?? d.values_of ?? d.only } : {}),
    permanent: t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint !== true,
    group: mcpServerApproval(d).key,
  };
}
