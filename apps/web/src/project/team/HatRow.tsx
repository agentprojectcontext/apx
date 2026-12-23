import type { Hat, HatsLimit } from "@apx/protocol";
import { HatMark } from "../../common/Hats.tsx";
import type { T } from "../../i18n/index.ts";

/** A hat as a row: whose it is, and what held that agent back and will not hold the one that wears it. */
export function HatRow({ hat, t, lost = [], agent = "" }: { hat: Hat; t: T; lost?: HatsLimit[]; agent?: string }) {
  const notes = [
    ...(hat.was ? [t("team.hats.was", { name: hat.was })] : []),
    ...lost.map((l) => t(`team.hats.lost.${l}`, { agent })),
    ...(hat.model ? [t(hat.model_used ? "team.hats.model" : "team.hats.modelOut", { model: hat.model })] : []),
  ];
  const what = hat.description || hat.role;
  return (
    <li className="hats__row">
      {hat.look && <HatMark look={hat.look} size={34} />}
      <span className="hats__name">
        <b>{hat.name}</b>
        {what && what !== hat.name && <span>{what}</span>}
        {notes.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </span>
    </li>
  );
}
