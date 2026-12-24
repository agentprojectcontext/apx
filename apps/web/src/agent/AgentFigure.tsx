import type { Agent } from "@apx/protocol";
import { AgentAvatar } from "@apx/ui";
import { WornHat } from "../common/Hats.tsx";
import { blobOf } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { hatNow } from "./who.ts";

/** An agent drawn with the hat it has on. */
export function AgentFigure({
  agent,
  size,
  blob,
  animated = false,
}: {
  agent: Agent;
  size: number;
  /** A face being tried on, before it is saved. */
  blob?: string | undefined;
  animated?: boolean;
}) {
  const face = blob ?? blobOf(agent);
  const look = useData((s) => s.former[hatNow(agent.id, s.threads) ?? ""]?.look);
  return (
    <AgentAvatar
      name={agent.name}
      blob={face}
      size={size}
      animated={animated}
      hat={<WornHat look={look} blob={face} />}
    />
  );
}
