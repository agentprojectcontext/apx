import type { HatsSwitch } from "@apx/protocol";
import { type HatsState, hatsStep } from "@apx/protocol/hats-step";
import { useEffect, useState } from "react";
import { client } from "../data/client.ts";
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
  const [hidden, setHidden] = useState<string>();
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
  if (!state) return null;
  const last = state.switch;
  const step = hatsStep(state);
  if (step === "ask")
    return (
      <AskOneAgent
        key={state.due.join()}
        due={state.due}
        failed={last?.state === "stopped" ? last.error : undefined}
        onStarted={(s) => setState({ due: [], switch: s })}
      />
    );
  if (!step || !last) return null;
  if (step === "going") return hidden === last.id ? null : <SwitchGoing now={last} onHide={() => setHidden(last.id)} />;
  return <SwitchDone now={last} onSeen={() => setState({ due: [], switch: { ...last, seen: true } })} />;
}
