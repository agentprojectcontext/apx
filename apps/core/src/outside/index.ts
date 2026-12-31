// The owner's other programs that keep sessions on this computer, by engine: one table, so a program added here (or an
// ACP agent added in settings) is listed, read and messaged everywhere without another line about it.
import type { AcpAgent } from "../harness/acp/agents.ts";
import { acpEngine } from "../harness/acp/agents.ts";
import type { NativeHomes } from "../import/native-sessions.ts";
import { acpProgram } from "./acp.ts";
import { claudeMessenger, claudeProgram, type Messenger } from "./claude.ts";
import { codexProgram } from "./codex.ts";
import type { OutsideProgram } from "./types.ts";

export type { OutsideSession, OutsideTurn } from "./types.ts";

export type Outside = {
  /** The program behind an engine, when it keeps sessions APX can reach. */
  program(engine: string): OutsideProgram | undefined;
  /** Every engine with sessions of its own here. */
  engines(): string[];
};

export function createOutside(deps: {
  homes: NativeHomes;
  /** Where a program is started to ask for its list. */
  home: string;
  acp: () => AcpAgent[];
  binary: (name: string) => Promise<string | undefined>;
  messenger?: Messenger | undefined;
}): Outside {
  const own: Record<string, OutsideProgram> = {
    claude: claudeProgram(deps.homes, deps.messenger ?? claudeMessenger(() => deps.binary("claude"))),
    codex: codexProgram(deps.homes, () => deps.binary("codex")),
  };
  // Kept per agent as it is set now, so its list lives between looks and a changed command starts over.
  const acp = new Map<string, { as: string; program: OutsideProgram }>();
  return {
    engines: () => [...Object.keys(own), ...deps.acp().map(acpEngine)],
    program(engine) {
      if (own[engine]) return own[engine];
      const agent = deps.acp().find((a) => acpEngine(a) === engine);
      if (!agent) return undefined;
      const as = JSON.stringify(agent);
      const known = acp.get(engine);
      if (known?.as === as) return known.program;
      const program = acpProgram(agent, deps.home, () => deps.binary(agent.command));
      acp.set(engine, { as, program });
      return program;
    },
  };
}
