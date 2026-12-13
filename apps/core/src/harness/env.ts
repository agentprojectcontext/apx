import path from "node:path";
import { withUsualDirs } from "../programs.ts";

/** The folder of the core's own `apx` launcher (harness/apx-command.ts), set once the core listens. */
let commandBin: string | undefined;

/** Whether agents' PATH gets the usual program folders: only for a core the desktop app or a service started. */
let usualDirs = false;

/** A supervised core (desktop app, launchd, systemd) got the system's bare PATH; one started by hand keeps its own. */
export function useUsualDirs(on: boolean): void {
  usualDirs = on;
}

/** Puts this core's `apx` first on the PATH of everything agents run; undefined takes it off. */
export function useApxCommand(bin: string | undefined): void {
  commandBin = bin;
}

/**
 * An agent CLI (Claude Code, Codex, an ACP agent) gets the environment minus APX's own secrets, with this core's `apx`
 * first on its PATH and, for a supervised core, the usual program folders (Homebrew, ~/.local/bin) its PATH lacks.
 */
export function childEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("APX_")) env[k] = v;
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const own = env[key] ?? "";
  env[key] = [commandBin, usualDirs ? withUsualDirs(own) : own].filter(Boolean).join(path.delimiter);
  return env;
}

/** Variable names that usually hold credentials. */
export const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSW|CREDENTIAL|AUTH|COOKIE|SESSION|PRIVATE)/i;

/**
 * A command an agent runs gets less: no credentials at all. Agent CLIs may need their own keys; a shell command
 * started by a model must not be able to print them.
 */
export function commandEnv(): Record<string, string> {
  const env = childEnv();
  for (const k of Object.keys(env)) if (SECRET_NAME.test(k)) delete env[k];
  return { ...NO_PROMPTS, ...env };
}

/**
 * Nobody answers an agent's command: tools that would prompt take their default instead of aborting on a missing TTY
 * (pnpm purging node_modules, git asking for a password or an editor, npx asking to install). pnpm skips its purge
 * question only in CI mode, so it gets that alone, with the lockfile still updatable; a plain `CI=true` would change
 * what every other build and test runner does. The owner's own values win.
 */
const NO_PROMPTS: Readonly<Record<string, string>> = {
  pnpm_config_ci: "true",
  pnpm_config_frozen_lockfile: "false",
  npm_config_yes: "true",
  GIT_TERMINAL_PROMPT: "0",
  GIT_EDITOR: "true",
  GIT_PAGER: "cat",
  PAGER: "cat",
};

/** Keys that make an engine CLI bill an API account instead of the owner's own sign-in. See DECISIONS.md#d-313 */
const API_KEYS = {
  claude: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
  codex: ["OPENAI_API_KEY", "CODEX_API_KEY"],
} as const;

/** Whether the owner chose to bill this engine by API key (`APX_ENGINE_API_KEYS=claude,codex`); none by default. */
const apiBilled = (engine: string): boolean =>
  (process.env.APX_ENGINE_API_KEYS ?? "").split(",").some((s) => s.trim().toLowerCase() === engine);

/**
 * An agent harness process (Claude Code, Codex): the environment minus APX's own secrets and, unless the owner chose
 * API billing for that engine, minus the API keys it would prefer over their own sign-in; and who is calling: `agent`
 * marks its own commands as an agent's (APX_AGENT), as ours are.
 */
export function harnessEnv(engine: keyof typeof API_KEYS, agent?: string): Record<string, string> {
  const env = childEnv();
  if (!apiBilled(engine)) for (const k of API_KEYS[engine]) delete env[k];
  return { ...env, CLAUDE_AGENT_SDK_CLIENT_APP: "apx/2", ...(agent ? { APX_AGENT: agent } : {}) };
}
