import type { HatsSwitch } from "@apx/protocol";
import { type HatsState, hatsStep } from "@apx/protocol/hats-step";
import { useEffect, useState } from "react";
import { client } from "../data/client.ts";
import { setOneAgentCard, useOneAgentCard } from "../data/oneAgentCard.ts";
import { useData } from "../data/state.ts";
import { AskOneAgent } from "./AskOneAgent.tsx";
import { SwitchDone, SwitchGoing } from "./SwitchStatus.tsx";
import "../styles/one-agent.css";

export type Switch = HatsSwitch;

/** Every project with one agent: what changes and the owner's start, how it goes, how it ended (DECISIONS.md#d-322). */
export function OneAgentNotice() {
  const projects = useData((s) => s.projects);
  const online = useData((s) => s.connection === "online");
  const [state, setState] = useState<HatsState>();
  const away = useOneAgentCard((s) => s.away);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `projects` is read again on each `team.updated`
  useEffect(() => {
    let live = true;
    if (online)
      client.call("projects.hats_switch", {}).then(
        (s) => live && setState(s),
        // An older core asks nothing.
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [projects, online]);
  const last = state?.switch;
  const step = state && hatsStep(state);
  const card = step === "going" && away === last?.id ? last : undefined;
  useEffect(() => setOneAgentCard({ now: card }), [card]);
  if (!state) return null;
  if (step === "ask")
    return (
      <AskOneAgent
        due={state.due}
        failed={last?.state === "stopped" ? last.error : undefined}
        onStarted={(s) => setState({ due: [], switch: s })}
      />
    );
  if (!step || !last) return null;
  if (step === "going")
    return card ? null : <SwitchGoing now={last} onHide={() => setOneAgentCard({ away: last.id })} />;
  return <SwitchDone now={last} onSeen={() => setState({ due: [], switch: { ...last, seen: true } })} />;
}
