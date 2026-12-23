import type { Hat } from "@apx/protocol";
import { AgentAvatar } from "@apx/ui";
import { blobOf } from "../../data/identity.ts";
import type { T } from "../../i18n/index.ts";

/** A hat as a row: whose it is, and what it holds the agent to. */
export function HatRow({ hat, t }: { hat: Hat; t: T }) {
  const limits = [
    ...(hat.mode ? [t(`team.autonomy.${hat.mode}`)] : []),
    ...(hat.model ? [t(hat.model_used ? "team.hats.model" : "team.hats.modelOut", { model: hat.model })] : []),
  ];
  return (
    <li className="hats__row">
      <AgentAvatar name={hat.name} blob={blobOf(hat)} size={28} animated={false} />
      <span className="hats__name">
        <b>{hat.name}</b>
        {hat.role && <span>{hat.role}</span>}
        {limits.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </span>
    </li>
  );
}
