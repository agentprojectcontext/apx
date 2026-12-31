// The tools of one service, for picking what an agent may use with other people: those that only look things up are in
// sight, the simplest first; those that change something and those that cannot be added wait folded, told by how many.
import type { AttentionOffer } from "@apx/protocol";
import { Badge, Disclosure, EmptyState, PickRow, SearchField, Tag } from "@apx/ui";
import { useState } from "react";
import { useT } from "../../../i18n/index.ts";
import { offerGroups } from "./offerGroups.ts";

/** Past this many, there is a box to search in and those that change something wait folded. */
const MANY = 7;

export function ToolList({
  tools,
  empty,
  onPick,
}: {
  tools: readonly AttentionOffer[];
  /** What it says when the service has none. */
  empty: string;
  onPick(offer: AttentionOffer): void;
}) {
  const t = useT();
  const [q, setQ] = useState("");
  const { has, looks, changes, blocked } = offerGroups(tools, q);
  const found = has.length + looks.length + changes.length + blocked.length;
  const searching = q.trim().length > 0;
  // Folded only in a long list, and where it leaves something in sight; what was searched for is never hidden.
  const open = searching || tools.length <= MANY || has.length + looks.length === 0;
  const rows = (list: readonly AttentionOffer[]) => (
    <div className="others__list">
      {list.map((x) => (
        <PickRow
          key={x.tool}
          title={x.title}
          description={x.description}
          muted={Boolean(x.blocked)}
          trailing={
            x.allowed ? (
              <Badge tone="brand">{t("others.has")}</Badge>
            ) : (
              x.needs_proof && <Tag>{t("others.asksMore")}</Tag>
            )
          }
          {...(x.blocked ? {} : { onClick: () => onPick(x) })}
        />
      ))}
    </div>
  );
  return (
    <>
      {tools.length > MANY && (
        <SearchField
          aria-label={t("others.search")}
          placeholder={t("others.searchIn", { n: tools.length })}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
        />
      )}
      {!found && <EmptyState variant="plain">{tools.length ? t("others.noMatch") : empty}</EmptyState>}
      {has.length > 0 && rows(has)}
      {looks.length > 0 && (
        <section className="others__group">
          <h3 className="others__grouptitle">{t("others.looks")}</h3>
          {rows(looks)}
        </section>
      )}
      {changes.length > 0 && (
        <Disclosure
          key={`changes:${open}`}
          defaultOpen={open}
          title={t("others.changing", { n: changes.length })}
          description={t("others.changingHint")}
        >
          {rows(changes)}
        </Disclosure>
      )}
      {blocked.length > 0 && (
        <Disclosure
          key={`blocked:${searching}`}
          defaultOpen={searching}
          title={t("others.cannot", { n: blocked.length })}
          description={t("others.cannotHint")}
        >
          {rows(blocked)}
        </Disclosure>
      )}
    </>
  );
}
