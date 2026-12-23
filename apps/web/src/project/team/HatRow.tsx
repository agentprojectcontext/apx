import type { Hat, HatsLimit } from "@apx/protocol";
import { AgentAvatar } from "@apx/ui";
import { blobOf } from "../../data/identity.ts";
import type { T } from "../../i18n/index.ts";

/** A hat as a row: whose it is, and what held that agent back and will not hold the one that wears it. */
export function HatRow({ hat, t, lost = [], agent = "" }: { hat: Hat; t: T; lost?: HatsLimit[]; agent?: string }) {
  const notes = [
    ...lost.map((l) => t(`team.hats.lost.${l}`, { agent })),
    ...(hat.model ? [t(hat.model_used ? "team.hats.model" : "team.hats.modelOut", { model: hat.model })] : []),
  ];
  return (
    <li className="hats__row">
      <AgentAvatar name={hat.name} blob={blobOf(hat)} size={28} animated={false} />
      <span className="hats__name">
        <b>{hat.name}</b>
        {hat.role && <span>{hat.role}</span>}
        {notes.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </span>
    </li>
  );
}
