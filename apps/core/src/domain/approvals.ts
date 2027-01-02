// Owner grants: durable for every agent or for one, or limited to one chat.
import { createHash } from "node:crypto";
import path from "node:path";
import { type ApprovalScope, COMPUTER_GRANT, STRICT_APPROVAL, ToolApproval } from "@apx/protocol";
import { z } from "zod";
import { type BrowserConsentContext, browserConsents } from "./browser-consents.ts";
import { settingsRepo } from "./settings.ts";
import { qb, type Sql } from "./sql.ts";

export type ApprovalTarget = {
  key: string;
  server: string;
  tool: string;
  /** Declared read-only: shown as such; any tool can be approved for good, the owner decides. */
  permanent: boolean;
  project_id?: string | undefined;
  credential_scope?: string | null | undefined;
  browser?: BrowserConsentContext | undefined;
  /** A grant under this key covers the tool too: an MCP server's "allow all" (mcp/approval.ts). */
  group?: string | undefined;
  /** Granted by APX's open default, not the owner (DECISIONS.md#d-279): it never covers a turn with outside content. */
  byDefault?: true | undefined;
};
/** Grants that are one agent's even "for this chat": another agent in that chat is not covered (DECISIONS.md#d-151). */
const PER_AGENT = new Set([COMPUTER_GRANT]);

/** The computer is a permission, not one call: this chat or for good (DECISIONS.md#d-151). */
export const approvalScopes = (a: ApprovalTarget): ApprovalScope[] =>
  a.browser
    ? ["once", "tab", "turn"]
    : a.key === COMPUTER_GRANT
      ? ["session", "always"]
      : a.key === DELETE_GRANT
        ? ["once", "session"]
        : ["once", "session", "always"];

/**
 * A forced deletion (`rm -r`/`rm -f`) and nothing else that always asks: its own key, so the owner's OK for this chat
 * covers deletions only, never `sudo` or a release; never for good, as an agent deletes only when asked (DECISIONS.md#d-266).
 */
export const DELETE_GRANT = "apx:delete";
export const deleteApproval: ApprovalTarget = {
  key: DELETE_GRANT,
  server: "apx",
  tool: "delete",
  permanent: false,
};

/** The server name of APX's own tools in grants (an MCP server's is its approval id). */
const APX_SERVER = "apx";

/**
 * One of APX's own tools: one key per tool name, so the owner's "always" for an agent covers that tool's calls that
 * would ask. Calls that always ask (a destructive command, a routine or agent change) use `strictApproval`'s key.
 */
export const nativeApproval = (tool: string): ApprovalTarget => ({
  key: `${APX_SERVER}:${tool}`,
  server: APX_SERVER,
  tool,
  permanent: false,
});

/**
 * The grant for a tool's calls that always ask: its own key, so an OK given for the tool's ordinary calls never
 * covers them, and an OK given for them never covers more than they are. DECISIONS.md#d-089
 */
export const strictApproval = ({ group: _g, ...a }: ApprovalTarget): ApprovalTarget => ({
  ...a,
  key: `${a.key}${STRICT_APPROVAL}`,
});

/** The key prefix of a folder an agent may change for good, from a folder card's "always" (DECISIONS.md#d-108). */
const WRITE_FOLDER = `${APX_SERVER}:write_folder:`;

/** The grant letting an agent change files in a folder outside its own; the folder shows as its condition. */
export const writeFolderApproval = (dir: string): ApprovalTarget => ({
  key: `${WRITE_FOLDER}${dir}`,
  server: APX_SERVER,
  tool: "write_folder",
  permanent: false,
});

/** A host when the text is a URL, else undefined. */
const hostOf = (v: string): string | undefined => {
  if (!/^https?:\/\//i.test(v)) return undefined;
  try {
    return new URL(v).hostname.toLowerCase();
  } catch {
    return undefined;
  }
};

/**
 * Whether a call's arguments fall inside a grant's condition: one of its text arguments (lists too) starts with one of
 * the comma-separated patterns, or is a URL on that domain or under it. No arguments known: no match.
 */
export function matchesCondition(condition: string, args: unknown): boolean {
  const patterns = condition
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (!patterns.length) return true;
  if (!args || typeof args !== "object") return false;
  const values = Object.values(args as Record<string, unknown>).flatMap((v) =>
    typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [],
  );
  return values.some((v) => {
    const host = hostOf(v);
    return patterns.some((p) => {
      const pat = p.toLowerCase();
      if (host) return host === pat || host.endsWith(`.${pat}`);
      const norm = v.replace(/^\.\//, "");
      return norm === p || norm.startsWith(p.replace(/^\.\//, ""));
    });
  });
}

const live = (g: ToolApproval) => !g.expires_at || Date.parse(g.expires_at) > Date.now();

export function approvalsRepo(q: Sql) {
  const settings = settingsRepo(q);
  const browser = browserConsents((id, thread, agent) => {
    const run = q.one(qb.selectFrom("runs").select(["state", "thread_id", "agent_id"]).where("id", "=", id));
    return (
      !!run &&
      run.thread_id === thread &&
      run.agent_id === agent &&
      (run.state === "working" || run.state === "input-required")
    );
  });
  const listeners = new Set<() => void>();
  const onceSchema = z.array(
    z.object({ key: z.string(), until: z.number(), binding: z.string().optional(), server: z.string().optional() }),
  );
  const onceRead = () => {
    try {
      return onceSchema.parse(JSON.parse(settings.get("tool_once_grants") ?? "[]")).filter((g) => g.until > Date.now());
    } catch {
      return [];
    }
  };
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, canonical(v)]),
      );
    return value;
  };
  const onceKey = (thread: string, agent: string, tool: string, args: unknown, binding?: string) =>
    createHash("sha256")
      .update(JSON.stringify([thread, agent, tool, canonical(args), binding ?? ""]))
      .digest("hex");
  const sessionKey = (key: string, thread: string, agent?: string) =>
    JSON.stringify(PER_AGENT.has(key) ? [key, thread, agent ?? ""] : [key, thread]);
  // "For this chat" lasts as long as the chat, a core restart included; archiving or deleting it ends it.
  const sessions = new Map<string, ToolApproval>();
  const loadSessions = () => {
    const saved = ToolApproval.array().parse(JSON.parse(settings.get("tool_session_grants") ?? "[]"));
    sessions.clear();
    for (const g of saved) if (g.thread_id) sessions.set(sessionKey(g.key, g.thread_id, g.agent_id), g);
  };
  try {
    loadSessions();
  } catch {}
  const saveSessions = () => settings.set("tool_session_grants", JSON.stringify([...sessions.values()]));
  // One list of servers asks this once per tool: the same saved text is parsed once.
  let parsed: { saved: string; rows: readonly ToolApproval[] } | undefined;
  const read = (): ToolApproval[] => {
    try {
      const saved = settings.get("tool_approvals") ?? "[]";
      if (parsed?.saved !== saved) parsed = { saved, rows: ToolApproval.array().parse(JSON.parse(saved)) };
      // A grant past its date is gone: the next call asks again.
      return parsed.rows.filter(live);
    } catch {
      return [];
    }
  };
  const write = (rows: ToolApproval[]) => settings.set("tool_approvals", JSON.stringify(rows));
  let browserConsentGuard: ((context: BrowserConsentContext, agent: string) => boolean) | undefined;
  const repo = {
    reloadSessions(): void {
      loadSessions();
      for (const listener of listeners) listener();
    },
    setBrowserConsentGuard(guard: (context: BrowserConsentContext, agent: string) => boolean): void {
      browserConsentGuard = guard;
    },
    /**
     * Without `agent`, only grants for every agent count; a grant with a condition needs the call's `args`.
     * `ownersOnly`: only the owner's own grants count, not APX's open default (outside content is in the turn).
     */
    allows(a: ApprovalTarget, thread?: string, agent?: string, args?: unknown, ownersOnly = false): boolean {
      if (a.browser) return !!thread && !!agent && browser.allows(a.browser, thread, agent);
      return (
        read().some(
          (g) =>
            g.scope === "always" &&
            !(ownersOnly && g.by_default) &&
            (g.key === a.key || (!!a.group && g.key === a.group)) &&
            (!g.agent_id || g.agent_id === agent) &&
            (!g.condition || matchesCondition(g.condition, args)),
        ) ||
        (!!thread && sessions.has(sessionKey(a.key, thread, agent)))
      );
    },
    browserVersion(a: ApprovalTarget, thread: string, agent: string): number | undefined {
      return a.browser ? browser.version(a.browser, thread, agent) : undefined;
    },
    grant(a: ApprovalTarget, scope: ApprovalScope, thread: string, agent?: string, browserVersion?: number): void {
      // A folder card's `project` adds a read-only folder (inputs.respond), never a grant.
      if (scope === "once" || scope === "project") return;
      if (a.browser || scope === "tab" || scope === "turn") {
        if (!a.browser || !agent || (scope !== "tab" && scope !== "turn"))
          throw new Error("Invalid browser approval scope");
        if (browserVersion === undefined) throw new Error("Browser consent requires a freshly validated approval");
        if (scope === "tab" && browserConsentGuard && !browserConsentGuard(a.browser, agent)) return;
        browser.grant(a.browser, scope, thread, agent, browserVersion);
        for (const listener of listeners) listener();
        return;
      }
      const g: ToolApproval = {
        key: a.key,
        ...(a.credential_scope !== undefined ? { credential_scope: a.credential_scope } : {}),
        server: a.server,
        tool: a.tool,
        ...(a.project_id ? { project_id: a.project_id } : {}),
        scope,
        ...(scope === "session" ? { thread_id: thread } : {}),
        ...((scope === "always" || PER_AGENT.has(a.key)) && agent ? { agent_id: agent } : {}),
        granted_at: new Date().toISOString(),
        ...(scope === "always" && thread ? { from_thread: thread } : {}),
        ...(a.byDefault && scope === "always" && !agent ? { by_default: true as const } : {}),
        // A folder grant names its folder where the owner sees and narrows grants.
        ...(a.key.startsWith(WRITE_FOLDER) && a.key.length - WRITE_FOLDER.length <= 200
          ? { condition: a.key.slice(WRITE_FOLDER.length) }
          : {}),
      };
      if (scope === "session") {
        sessions.set(sessionKey(a.key, thread, agent), g);
        saveSessions();
      } else write([...read().filter((r) => r.key !== a.key || r.agent_id !== g.agent_id), g]);
      for (const listener of listeners) listener();
    },
    decline(a: ApprovalTarget, thread: string, agent: string): void {
      if (a.browser) browser.deny(a.browser, thread, agent);
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    grantOnce(thread: string, agent: string, tool: string, args: unknown, binding?: string, server?: string): void {
      const key = onceKey(thread, agent, tool, args, binding);
      settings.set(
        "tool_once_grants",
        JSON.stringify([
          ...onceRead().filter((g) => g.key !== key),
          { key, until: Date.now() + 30 * 60_000, binding, server },
        ]),
      );
    },
    takeOnce(thread: string, agent: string, tool: string, args: unknown, binding?: string): boolean {
      const key = onceKey(thread, agent, tool, args, binding);
      const grants = onceRead();
      const found = grants.some((g) => g.key === key);
      if (!found) return false;
      settings.set("tool_once_grants", JSON.stringify(grants.filter((g) => g.key !== key)));
      return found;
    },
    /** Narrows a grant for good to a condition, or gives it an end date ("" clears either). */
    update(
      key: string,
      agent: string | undefined,
      change: { condition?: string | undefined; expires_at?: string | undefined },
    ): ToolApproval | undefined {
      const rows = read();
      const at = rows.findIndex((g) => g.key === key && g.agent_id === agent);
      const cur = rows[at];
      if (!cur) return undefined;
      const { condition: _c, expires_at: _e, ...rest } = cur;
      const condition = change.condition !== undefined ? change.condition.trim() : cur.condition;
      const expires = change.expires_at !== undefined ? change.expires_at : cur.expires_at;
      const next: ToolApproval = {
        ...rest,
        ...(condition ? { condition } : {}),
        ...(expires ? { expires_at: expires } : {}),
      };
      rows[at] = next;
      write(rows);
      for (const listener of listeners) listener();
      return next;
    },
    /** The folders outside its own an agent may change for good; a grant narrowed by the owner covers its condition. */
    writeFolders(agent: string): string[] {
      return read()
        .filter((g) => g.scope === "always" && g.key.startsWith(WRITE_FOLDER) && (!g.agent_id || g.agent_id === agent))
        .flatMap((g) => (g.condition ? g.condition.split(",") : [g.key.slice(WRITE_FOLDER.length)]))
        .map((d) => d.trim())
        .filter((d) => path.isAbsolute(d));
    },
    list(thread?: string): ToolApproval[] {
      return [
        ...read(),
        ...[...sessions.values()].filter((g) => !thread || g.thread_id === thread),
        ...browser.list(thread),
      ];
    },
    /** Without `agent`, the grant for every agent; one agent's grants are revoked by naming it. */
    revoke(key: string, thread?: string, agent?: string): void {
      browser.revoke(key, thread, agent);
      if (!thread) write(read().filter((g) => g.key !== key || g.agent_id !== agent));
      settings.set("tool_once_grants", JSON.stringify(onceRead().filter((g) => g.binding !== key)));
      if (!agent)
        for (const [k, g] of sessions) if (g.key === key && (!thread || g.thread_id === thread)) sessions.delete(k);
      saveSessions();
    },
    /** Clear only the permanent grant for everybody, preserving chat and one-use decisions. */
    revokeOwnerWide(key: string): void {
      write(read().filter((g) => g.key !== key || Boolean(g.agent_id)));
      for (const listener of listeners) listener();
    },
    /** Every grant of one agent under a key, for good and for single chats. */
    revokeAgent(key: string, agent: string): void {
      write(read().filter((g) => g.key !== key || g.agent_id !== agent));
      for (const [k, g] of sessions) if (g.key === key && g.agent_id === agent) sessions.delete(k);
      saveSessions();
      for (const listener of listeners) listener();
    },
    /** What the owner let one chat do holds in the chat that goes on with its work; a browser consent never does. */
    carrySession(from: string, to: string): void {
      const given = [...sessions.values()].filter((g) => g.thread_id === from);
      for (const g of given) sessions.set(sessionKey(g.key, to, g.agent_id), { ...g, thread_id: to });
      if (given.length) saveSessions();
    },
    endSession(thread: string): void {
      browser.endThread(thread);
      const before = sessions.size;
      for (const [k, g] of sessions) if (g.thread_id === thread) sessions.delete(k);
      if (sessions.size !== before) saveSessions();
    },
    revokeServer(server: string): void {
      settings.set("tool_once_grants", JSON.stringify(onceRead().filter((g) => g.server !== server)));
      write(read().filter((g) => g.server !== server));
      for (const [k, g] of sessions) if (g.server === server) sessions.delete(k);
      saveSessions();
    },
  };
  return repo;
}
