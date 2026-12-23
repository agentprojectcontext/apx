import type { Thread } from "@apx/protocol";
import { hatsOf } from "@apx/protocol/hat-place";
import { Button, Icons, Menu, type MenuEntry } from "@apx/ui";
import { HatMark } from "../common/Hats.tsx";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import "../styles/hat-chip.css";

/** The hat a chat has on, in its header: which one, and another or none a click away (DECISIONS.md#d-322). */
export function HatChip({ thread, agent }: { thread: Thread; agent: string }) {
  const t = useT();
  const former = useData((s) => s.former);
  const on = thread.hat ? former[thread.hat] : undefined;
  const hats = hatsOf(Object.values(former), thread.project_id);
  const wear = (hat: string | null) =>
    void client
      .call("threads.hat", { thread: thread.id, hat })
      .catch(() => notify(t("team.hats.chat.error", { agent })));
  if (!thread.hat && !hats.length) return null;
  // One deleted for good has no name left.
  const name = !thread.hat ? t("team.hats.chat.none") : (on?.name ?? t("team.hats.chat.gone"));
  const items: MenuEntry[] = [
    { type: "label", label: t("team.hats.chat.works", { agent }) },
    ...hats.map((h) => ({
      label: h.name,
      ...(h.role ? { description: h.role } : {}),
      icon: h.look && <HatMark look={h.look} size={24} />,
      checked: h.id === thread.hat,
      onSelect: () => h.id !== thread.hat && wear(h.id),
    })),
    ...(thread.hat
      ? ([
          { type: "separator" },
          { label: t("team.hats.chat.off"), icon: <Icons.X size={14} />, onSelect: () => wear(null) },
        ] satisfies MenuEntry[])
      : []),
  ];
  return (
    <Menu
      align="end"
      items={items}
      trigger={
        <Button
          size="sm"
          variant="outline"
          className={thread.hat ? "hatchip" : "hatchip is-bare"}
          leadingIcon={on?.look && <HatMark look={on.look} size={20} />}
          trailingIcon={<Icons.ChevronDown size={11} />}
          aria-label={t("team.hats.chat.label", { hat: name })}
        >
          {name}
        </Button>
      }
    />
  );
}
