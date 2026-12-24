import type { ChannelInfo } from "@apx/protocol";
import { Button, Icons } from "@apx/ui";
import { AgentSelect } from "../../common/pickers/AgentSelect.tsx";
import type { ChannelDraft } from "../../data/channels.ts";
import { useT } from "../../i18n/index.ts";
import type { PaneProps } from "./types.ts";
import { newAnswerer } from "./writes.ts";

/** Who answers the people on an account in use: an agent made for that, a new one, or whoever does it today. */
export function AnswererSelect({
  channel,
  draft,
  set,
  none,
}: Pick<PaneProps, "draft" | "set"> & {
  channel: ChannelInfo;
  /** The label of "nobody but me"; without it somebody must be picked. */
  none?: string;
}) {
  const t = useT();
  const answerer = draft.contacts_agent_id ?? draft.agent_id;
  const alone = draft.owner_only === true;
  const pick = (patch: Pick<ChannelDraft, "contacts_agent_id" | "owner_only">) => set(patch);
  return (
    <AgentSelect
      size="sm"
      className="tgagent"
      channel="people"
      label={t("who.pick")}
      {...(none ? { none } : {})}
      value={none && alone ? undefined : answerer}
      keep={answerer}
      onChange={(id) => {
        if (id) pick({ contacts_agent_id: id, owner_only: undefined });
        else if (none) pick({ owner_only: true });
      }}
      footer={(close) => (
        <Button
          size="sm"
          variant="ghost"
          leadingIcon={<Icons.Plus size={14} />}
          onClick={() => {
            close();
            // Kept at once: an agent waiting for Save would be left behind when the dialog is closed without it.
            void newAnswerer(channel.id).then((id) => id && pick({ contacts_agent_id: id, owner_only: undefined }));
          }}
        >
          {t("who.new")}
        </Button>
      )}
    />
  );
}
