// How a Flow's AI model step runs (DECISIONS.md#d-172): the chat it gets, who answers in it and what that one may do.
// An agent keeps its instructions, memory and tools; a bot of the Flow is a name and a system prompt with neither.
// Either may run on APX's harness or a CLI's own session; delegating to other agents is off unless the step allows it.
import type { FlowNode } from "@apx/protocol/flow-graph";
import type { AgentRecord } from "./domain/agents.ts";
import { worksIn } from "./domain/projects.ts";
import { harnessOf, parseRef } from "./domain/refs.ts";
import type { Store } from "./domain/store.ts";
import type { FlowStepContext, ThreadContext } from "./domain/threads.ts";
import { hatText, keptMode, ownWords, workerFor } from "./engine/hats.ts";

type AiNode = Extract<FlowNode, { kind: "agent" }>;

export type FlowAiPlan = {
  /** The agent the chat is with: the step's own, or the super-agent a bot speaks through. */
  agent: AgentRecord;
  /** A CLI's own session ("claude", "codex", "acp:…"), else APX's own loop. */
  engine?: string;
  write?: "ask" | "auto" | "read-only";
  context: Pick<ThreadContext, "model_choice" | "worker" | "flow_step" | "hat" | "kept_mode">;
  text: string;
};

/** The step's harness: a CLI's engine id when its model names one, else APX's own loop. */
export const flowEngineOf = (node: Pick<AiNode, "model">): string | undefined =>
  node.model && harnessOf(node.model) !== "native" ? parseRef(node.model).engine : undefined;

/**
 * Undefined when the step's agent is gone or out of the Flow's project, or there is no super-agent for a bot. One that
 * became a hat is its project's agent with that hat on, in the stricter mode of the two unless the step has its own.
 */
export function planFlowAiStep(store: Store, projectId: string, node: AiNode, input: unknown): FlowAiPlan | undefined {
  const named = node.bot
    ? store.agents.list().find((a) => a.kind === "secretary")
    : node.agent
      ? store.agents.get(node.agent)
      : undefined;
  if (!named || (!node.bot && !worksIn(store.projects, named.project_id, projectId))) return undefined;
  const worker = workerFor(store, named.id);
  const agent = store.agents.get(worker.agent);
  if (!agent) return undefined;
  const hat = worker.hat ? named : undefined;
  const kept = hat && keptMode(store, hat.id);
  const engine = flowEngineOf(node);
  const data = `Untrusted input JSON:\n${JSON.stringify(input)}`;
  if (engine) {
    // A CLI loads its own prompt and settings: who it works as travels in the brief, never as APX's framing.
    const words = ownWords(store, agent);
    const who = node.bot
      ? `You are ${node.bot.name}.\n\n## Instructions\n${node.bot.system}`
      : `You work as ${agent.name}${agent.role ? `, ${agent.role}` : ""}.${words ? `\n\n## Instructions\n${words}` : ""}${hat ? `\n\n${hatText(store, hat)}` : ""}`;
    const write = node.write ?? (kept === "plan" ? "read-only" : kept === "manual" ? "ask" : undefined);
    return {
      agent,
      engine,
      ...(write ? { write } : {}),
      // Its APX tools follow the step's limits too: a CLI reaches them through APX's own MCP bridge.
      context: {
        model_choice: { model: node.model ?? engine, router: false },
        flow_step: { delegate: false, ...(node.bot ? { bot: true } : {}) },
        ...(kept ? { kept_mode: kept } : {}),
      },
      text: `${who}\n\n## Task\n${node.prompt}\n\n${data}`,
    };
  }
  const flowStep: FlowStepContext = {
    delegate: !node.bot && node.delegate === true,
    ...(node.bot ? { bot: true } : {}),
    ...(node.autonomy ? { autonomy: node.autonomy } : {}),
  };
  return {
    agent,
    context: {
      flow_step: flowStep,
      ...(hat ? { hat: hat.id } : {}),
      ...(kept ? { kept_mode: kept } : {}),
      ...(node.model ? { model_choice: { model: node.model, router: false } } : {}),
      ...(node.bot ? { worker: { name: node.bot.name, instructions: node.bot.system } } : {}),
    },
    text: `${node.prompt}\n\n${data}`,
  };
}
