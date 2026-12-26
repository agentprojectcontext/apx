import type { ChannelInfo } from "@apx/protocol";
import { Button, IconButton, Icons } from "@apx/ui";
import { useState } from "react";
import { AgentSelect } from "../../common/pickers/AgentSelect.tsx";
import { fold } from "../../common/pickers/SearchSelect.tsx";
import { useData, useShownAgents } from "../../data/state.ts";
import { useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";
import { AnswererDialog } from "./AnswererDialog.tsx";
import { putBack, useChanged, useOpenedWith } from "./answerer.ts";
import type { PaneProps } from "./types.ts";

type Props = Pick<PaneProps, "draft" | "set" | "leave"> & { channel: ChannelInfo };

/** Closes the settings (asking first when something is not saved) and opens the agent, to go on making it. */
export const openAgent = (agent: string, leave: PaneProps["leave"]) =>
  leave(() => {
    go.closeChannelDialogs();
    go.agent(agent);
  });

/**
 * Who answers the people on an account in use: an agent made for that, a new one (asked for in a step of its own), or
 * whoever answered when the settings opened, who stays in the list to go back to.
 */
export function AnswererSelect({
  channel,
  draft,
  set,
  leave,
  none,
}: Props & {
  /** The label of "nobody but me"; without it somebody must be picked. */
  none?: string;
}) {
  const t = useT();
  const agents = useShownAgents();
  const boss = useData((s) => Object.values(s.agents).find((a) => a.kind === "secretary"));
  const opened = useOpenedWith(channel.id);
  const [making, setMaking] = useState(false);
  const answerer = draft.contacts_agent_id ?? draft.agent_id;
  const alone = draft.owner_only === true;
  const keep = [answerer, channel.contacts_agent_id ?? channel.agent_id, opened?.contacts_agent_id ?? opened?.agent_id];
  const pick = (id: string) => set({ contacts_agent_id: id, owner_only: undefined });
  const missing = boss && !keep.includes(boss.id) ? boss.name : undefined;
  return (
    <>
      {agents[answerer]?.serving && !alone && (
        <IconButton
          size="sm"
          label={t("who.open", { agent: agents[answerer]?.name ?? "" })}
          icon={<Icons.ExternalLink size={14} />}
          onClick={() => openAgent(answerer, leave)}
        />
      )}
      <AgentSelect
        size="sm"
        className="tgagent"
        channel="people"
        label={t("who.pick")}
        {...(none ? { none } : {})}
        value={none && alone ? undefined : answerer}
        keep={keep.filter((id) => id !== undefined)}
        emptyLabel={(q) =>
          missing && fold(missing).includes(fold(q.trim())) ? t("who.bossAway", { agent: missing }) : undefined
        }
        onChange={(id) => {
          if (id) pick(id);
          else if (none) set({ owner_only: true });
        }}
        footer={(close) => (
          <Button
            size="sm"
            variant="ghost"
            leadingIcon={<Icons.Plus size={14} />}
            onClick={() => {
              close();
              setMaking(true);
            }}
          >
            {t("who.new")}
          </Button>
        )}
      />
      {making && (
        <AnswererDialog
          channel={channel}
          current={answerer}
          onClose={() => setMaking(false)}
          onDone={(done) => {
            setMaking(false);
            if (!done.people.length) pick(done.agent);
          }}
        />
      )}
    </>
  );
}

/** Under who answers: what just changed, with the way back and the way to the agent. */
export function AnswererNote({ channel, draft, set, leave }: Props) {
  const t = useT();
  const agents = useShownAgents();
  const opened = useOpenedWith(channel.id);
  const changed = useChanged(channel.id);
  const [busy, setBusy] = useState(false);
  if (!opened) return null;
  const start = opened.contacts_agent_id ?? opened.agent_id;
  const now = draft.contacts_agent_id ?? draft.agent_id;
  const moved = now !== start || Boolean(draft.owner_only) !== Boolean(opened.owner_only);
  const made = changed?.people.length || changed?.agent === now ? changed : undefined;
  if (!made && !moved) return null;
  const to = made ? made.before.agent : opened.contacts_agent_id;
  const was = to ?? opened.agent_id;
  const back = async () => {
    setBusy(true);
    const ok = !made || (await putBack(channel.id, made));
    setBusy(false);
    if (ok && !made?.people.length) set({ contacts_agent_id: to, owner_only: opened.owner_only });
  };
  const agent = agents[made?.agent ?? now];
  return (
    <div className="acct__note">
      <span>
        {made?.people.length
          ? t(made.people.length === 1 ? "who.moved.one" : "who.moved.other", {
              agent: agent?.name ?? "",
              n: made.people.length,
            })
          : opened.owner_only
            ? t("who.beforeNobody")
            : t("who.before", { agent: agents[was]?.name ?? "" })}
      </span>
      <span className="acct__notedo">
        <Button size="sm" variant="link" loading={busy} onClick={() => void back()}>
          {t("who.undo")}
        </Button>
        {made && agent && (
          <Button size="sm" variant="link" onClick={() => openAgent(agent.id, leave)}>
            {t("who.open", { agent: agent.name })}
          </Button>
        )}
      </span>
    </div>
  );
}
