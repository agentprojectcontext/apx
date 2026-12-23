import type { Hat, Thread } from "@apx/protocol";
import { AgentAvatar, Button, Icons, Menu, type MenuEntry } from "@apx/ui";
import { useState } from "react";
import { client } from "../data/client.ts";
import { blobOf, isPending } from "../data/identity.ts";
import { notify } from "../data/notices.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import "../styles/hat-chip.css";

/** The hat a chat has on, in its header: which one, and another or none a click away (DECISIONS.md#d-322). */
export function HatChip({ thread, agent }: { thread: Thread; agent: string }) {
  const t = useT();
  const on = useData((s) => (thread.hat ? s.former[thread.hat] : undefined));
  const [hats, setHats] = useState<readonly Hat[]>([]);
  // Its agent is at work: what holds the turn does not change under it.
  const busy = isPending(thread.state);
  const load = (open: boolean) => {
    if (!open || !thread.project_id) return;
    void client.call("projects.hats", { project: thread.project_id }).then(
      (r) => setHats(r.hats),
      () => setHats([]),
    );
  };
  const wear = (hat: string | null) =>
    void client
      .call("threads.hat", { thread: thread.id, hat })
      .catch(() => notify(t("team.hats.chat.error", { agent })));
  // One deleted for good has no name left, and still holds its chat.
  const name = on?.name ?? t("team.hats.chat.gone");
  const face = <AgentAvatar name={name} blob={on ? blobOf(on) : undefined} size={14} animated={false} />;
  const label = t("team.hats.chat.as", { hat: name });
  // Work a chat asked for keeps the hat of who asked.
  if (thread.parent_id || thread.kind === "a2a")
    return (
      <span className="hatchip">
        {face}
        {label}
      </span>
    );
  const items: MenuEntry[] = [
    { type: "label", label: t(busy ? "team.hats.chat.busy" : "team.hats.chat.works", { agent }) },
    ...hats.map((h) => ({
      label: h.name,
      ...(h.role ? { description: h.role } : {}),
      icon: <AgentAvatar name={h.name} blob={blobOf(h)} size={20} animated={false} />,
      checked: h.id === thread.hat,
      disabled: busy,
      onSelect: () => h.id !== thread.hat && wear(h.id),
    })),
    { type: "separator" },
    {
      label: t("team.hats.chat.off"),
      icon: <Icons.X size={14} />,
      disabled: busy,
      onSelect: () => wear(null),
    },
  ];
  return (
    <Menu
      items={items}
      onOpenChange={load}
      trigger={
        <Button
          size="sm"
          variant="outline"
          className="hatchip"
          leadingIcon={face}
          trailingIcon={<Icons.ChevronDown size={11} />}
          aria-label={t("team.hats.chat.label", { hat: name })}
        >
          {label}
        </Button>
      }
    />
  );
}
