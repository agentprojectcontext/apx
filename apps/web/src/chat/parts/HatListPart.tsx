import "../../styles/chat-cards.css";
import "./channel-plan.css";
import type { HatList } from "@apx/protocol";
import { Badge, Button, PickRow } from "@apx/ui";
import { useState } from "react";
import { HatMark } from "../../common/Hats.tsx";
import { usePack, useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";

const TONE = { added: "brand", changed: "info", on: "brand", off: "neutral", removed: "danger" } as const;
const KINDS = ["added", "changed", "on", "off", "removed"] as const;
/** Rows before the rest waits behind a button. */
const SHOWN = 5;

/** What an agent did to the owner's hats in one turn, each with how it was left: changed, turned off, deleted. */
export function HatListPart({ part }: { part: HatList }) {
  const t = useT();
  const cards = usePack("cards");
  const [all, setAll] = useState(false);
  if (!cards) return null;
  const items = KINDS.flatMap((did) => part.items.filter((i) => i.did === did));
  const counts = KINDS.flatMap((did) => {
    const n = items.filter((i) => i.did === did).length;
    return n ? [t(n === 1 ? `hatList.n.${did}.one` : `hatList.n.${did}`, { n })] : [];
  });
  return (
    <section className="inputcard chplan hatlistcard" aria-label={t("hatList.title")}>
      <p className="chplan__where">{counts.join(" · ")}</p>
      <div className="hatlistcard__rows">
        {(all ? items : items.slice(0, SHOWN)).map((i) => (
          <PickRow
            key={i.id}
            title={i.name}
            {...(i.project ? { description: i.project } : {})}
            {...(i.look ? { leading: <HatMark look={i.look} size={28} /> } : {})}
            muted={i.did === "removed" || i.did === "off"}
            trailing={<Badge tone={TONE[i.did]}>{t(`hatList.${i.did}`)}</Badge>}
            {...(i.did === "removed" ? {} : { onClick: () => go.hats(i.id) })}
          />
        ))}
      </div>
      {items.length > SHOWN && (
        <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t("hatList.less") : t("hatList.all", { n: items.length })}
        </Button>
      )}
    </section>
  );
}
