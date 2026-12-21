import { spawn } from "node:child_process";
import type { McpServerStatus } from "@apx/protocol";
import type { ApxClient } from "@apx/protocol/client";
import { clean } from "../presentation.ts";

const WAIT_MS = 5 * 60_000;
const EVERY_MS = 2_000;

type Target = { scope: "global" | "project"; server: string; project?: string | undefined };

/** Opens a page in this computer's browser (only when the core runs here: its sign-in comes back to this machine). */
function openPage(url: string): void {
  if (process.env.APX_URL) return;
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open";
  const child = spawn(command, [url], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

/**
 * A server APX signs in to itself: its page opens in the browser and this waits, up to five minutes, until the
 * owner finished there and the server is ready (or it failed). Returns its last state.
 */
export async function waitForSignIn(client: ApxClient, target: Target, s: McpServerStatus): Promise<McpServerStatus> {
  if (!s.oauth || s.status !== "needs-sign-in" || !s.sign_in_url) return s;
  openPage(s.sign_in_url);
  console.log(
    `${clean(target.server)}: sign in on the page that opened in your browser (waiting up to 5 min)\n${s.sign_in_url}`,
  );
  const until = Date.now() + WAIT_MS;
  let now = s;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, EVERY_MS));
    const { servers } = await client.call("mcp.list", target.project ? { project: target.project } : {});
    const next = servers.find((x) => x.name === target.server && x.scope === target.scope);
    if (!next) return now;
    now = next;
    if (now.status === "ready" || now.status === "error" || (now.status === "needs-sign-in" && !now.sign_in_url))
      return now;
  }
  return now;
}

/** One line on how a sign-in ended. */
export function signInOutcome(server: string, s: McpServerStatus): string {
  if (s.status === "ready") return `${clean(server)}: signed in · ${s.tools} tools`;
  if (s.status === "needs-sign-in") return `${clean(server)}: not signed in yet · apx mcps signin ${clean(server)}`;
  return `${clean(server)}: ${s.status}${s.error ? `\n${clean(s.error)}` : ""}`;
}
