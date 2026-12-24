import type { Thread } from "@apx/protocol";
import { hatName, hatsOf } from "@apx/protocol/hat-place";
import { Button, IconButton, Icons, Menu } from "@apx/ui";
import { HatMark } from "../common/Hats.tsx";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { hatEntries } from "./hatEntries.tsx";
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
  const name = !thread.hat ? t("team.hats.chat.none") : on ? hatName(on) : t("team.hats.chat.gone");
  const items = hatEntries(t, { agent, hats, on: thread.hat, onPick: (h) => wear(h?.id ?? null) });
  return (
    <span className="hatchip__pair">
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
      {thread.hat && (
        <IconButton
          size="sm"
          shape="circle"
          label={t("team.hats.chat.takeOff", { hat: name })}
          icon={<Icons.X size={13} />}
          onClick={() => wear(null)}
        />
      )}
    </span>
  );
}
