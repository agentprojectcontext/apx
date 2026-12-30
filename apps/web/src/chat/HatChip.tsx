import type { Thread } from "@apx/protocol";
import { Button, IconButton, Icons, Menu } from "@apx/ui";
import { HatMark } from "../common/Hats.tsx";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { chatHat } from "./hatEntries.tsx";
import "../styles/hat-chip.css";

/** The hat a chat has on, in its header: which one, and another or none a click away (DECISIONS.md#d-322). */
export function HatChip({ thread, agent }: { thread: Thread; agent: string }) {
  const t = useT();
  const former = useData((s) => s.former);
  const hat = chatHat(thread, former, agent, t);
  if (!hat) return null;
  const { name, look, items, wear } = hat;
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
            leadingIcon={look && <HatMark look={look} size={20} />}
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
