import type { McpDef } from "./config.ts";

export function isMcpRemote(server: { command?: string | undefined; args: string[] }): boolean {
  return (
    server.command === "mcp-remote" ||
    (server.command === "npx" && server.args.some((arg) => /^mcp-remote(?:@[^/]+)?$/.test(arg)))
  );
}

const TIENDANUBE_ARGS = ["-y", "mcp-remote@0.17.1", "https://admin-mcp.tiendanube.com/"];

/** The pinned official bridge only redirects after exchanging the code; this does not change its callback URI. */
export function bridgeArgs(
  d: Pick<McpDef, "extension_id" | "name" | "command" | "args">,
  official: boolean,
  panel?: { host: string; port: number },
): string[] {
  if (
    !panel ||
    !official ||
    d.extension_id !== "tiendanube" ||
    d.name !== "tiendanube-service" ||
    d.command !== "npx" ||
    d.args.length !== TIENDANUBE_ARGS.length ||
    !TIENDANUBE_ARGS.every((arg, i) => d.args[i] === arg)
  )
    return d.args;

  const host =
    panel.host === "::" || panel.host === "::1"
      ? "[::1]"
      : panel.host === "0.0.0.0" || panel.host === "127.0.0.1"
        ? "127.0.0.1"
        : panel.host === "localhost"
          ? "localhost"
          : undefined;
  return host ? [...d.args, "--auth-success-url", `http://${host}:${panel.port}/oauth/tiendanube`] : d.args;
}
