import type { Agent } from "@apx/protocol";
import { baseFace } from "@apx/protocol/hat-place";
import { AgentAvatar } from "@apx/ui";
import { Suspense } from "react";
import { blobOf } from "../data/identity.ts";
import { WornHat } from "../lazy.ts";

/** A routine names its assignment, not necessarily the agent that executes it. */
export function RoutineFace({ agent, name, size }: { agent: Agent | undefined; name: string; size: number }) {
  const base = baseFace(agent);
  const blob = base ? "base-robot" : blobOf(agent);
  return (
    <AgentAvatar
      name={agent?.name ?? name}
      blob={blob}
      size={size}
      animated={false}
      hat={
        base && agent?.look ? (
          <Suspense fallback={null}>
            <WornHat look={agent.look} blob={blob} />
          </Suspense>
        ) : undefined
      }
    />
  );
}
