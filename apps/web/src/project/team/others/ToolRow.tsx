import type { AttentionTool } from "@apx/protocol";
import { Badge, Icons, IntegrationIcon, PickRow, Tag } from "@apx/ui";
import { useT } from "../../../i18n/index.ts";

/** One thing allowed for other people: what it is, where it does not go, and what needs a look. */
export function ToolRow({ tool: g, onClick, mode }: { tool: AttentionTool; onClick(): void; mode?: boolean }) {
  const t = useT();
  const off = g.accounts.filter((a) => a.how === "unknown").map((a) => a.label);
  const asks = g.choice.mode === "alone" ? g.accounts.filter((a) => a.how === "asks").map((a) => a.label) : [];
  const less = off.length
    ? t("others.row.unknown", { accounts: off.join(", ") })
    : asks.length
      ? t("others.row.asks", { accounts: asks.join(", ") })
      : undefined;
  const tag = mode
    ? t(g.choice.mode === "alone" ? "others.alone" : "others.asks")
    : g.choice.data !== "public" && t(g.choice.data === "own" ? "others.own" : "others.told");
  return (
    <PickRow
      leading={
        g.service_id === "own" ? (
          <Icons.Wrench size={18} />
        ) : (
          <IntegrationIcon id={g.service} name={g.service} size={24} />
        )
      }
      title={g.title}
      description={less ?? (g.service_id === "own" ? t("others.made") : g.service)}
      trailing={
        g.state !== "ready" ? (
          <Badge tone="warning">{t(g.state === "changed" ? "others.changed" : "others.off")}</Badge>
        ) : (
          tag && <Tag>{tag}</Tag>
        )
      }
      onClick={onClick}
    />
  );
}
