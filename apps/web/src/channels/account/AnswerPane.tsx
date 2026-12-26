import { channelKindRules } from "@apx/protocol/client";
import { SegmentedControl, SettingRow, Switch } from "@apx/ui";
import { About } from "../../common/About.tsx";
import { AgentSelect } from "../../common/pickers/AgentSelect.tsx";
import type { ChannelDraft } from "../../data/channels.ts";
import { useData } from "../../data/state.ts";
import { useT } from "../../i18n/index.ts";
import { accountName } from "../accountName.ts";
import { AnswererNote, AnswererSelect } from "./AnswererSelect.tsx";
import { ToolsRow } from "./ToolsRow.tsx";
import type { PaneProps } from "./types.ts";

/**
 * Who answers: the agent the owner talks to here (the super-agent, always first, or a project's head, found by project
 * in the picker), where the owner's words go (Home is the super-agent's conversation, so another agent answers in this
 * account's own chat), and who answers the contacts and rooms.
 */
export function AnswerPane({ channel, draft, set, leave }: Omit<PaneProps, "saveNow">) {
  const t = useT();
  const home = useData((s) => s.agents[draft.agent_id]?.kind === "secretary");
  const attends = draft.owner_only !== true;
  // A kind that fixes where the owner's words go (email: each mail in the account's own chat) offers no choice.
  const fixed = channelKindRules(channel.type).ownerThread;
  return (
    <>
      <SettingRow
        title={t("tg.ownerAgent")}
        help={<About what={t("tg.ownerAgent")}>{t("tg.ownerAgentHint", { channel: accountName(channel, t) })}</About>}
      >
        <AgentSelect
          size="sm"
          className="tgagent"
          channel
          value={draft.agent_id}
          onChange={(id) => id && set({ agent_id: id })}
        />
      </SettingRow>
      {!fixed && (
        <SettingRow
          title={t("tg.ownerThread")}
          help={
            <About what={t("tg.ownerThread")}>
              {home ? t("tg.ownerThreadHint", { channel: accountName(channel, t) }) : t("tg.ownerThreadOwnOnly")}
            </About>
          }
        >
          <SegmentedControl
            size="sm"
            label={t("tg.ownerThread")}
            disabled={!home}
            value={home ? draft.owner_thread : "own"}
            onValueChange={(v) => set({ owner_thread: v as ChannelDraft["owner_thread"] })}
            options={[
              { value: "home", label: t("tg.ownerThread.home") },
              { value: "own", label: t("tg.ownerThread.own") },
            ]}
          />
        </SettingRow>
      )}
      <SettingRow
        title={t("acct.answersOthers")}
        help={
          <About
            what={t("acct.answersOthers")}
            items={[
              { term: t("acct.answersOthers.on"), text: t("acct.answersOthersOn") },
              { term: t("acct.answersOthers.off"), text: t("acct.answersOthersOff") },
            ]}
          />
        }
      >
        <Switch
          size="sm"
          checked={attends}
          onCheckedChange={(on) => set({ owner_only: !on })}
          aria-label={t("acct.answersOthers")}
        />
      </SettingRow>
      {attends && (
        <SettingRow title={t("simple.who")} help={<About what={t("simple.who")}>{t("who.help")}</About>}>
          <AnswererSelect channel={channel} draft={draft} set={set} leave={leave} />
        </SettingRow>
      )}
      <AnswererNote channel={channel} draft={draft} set={set} leave={leave} />
      {attends && (
        <ToolsRow
          key={channel.id}
          channel={channel}
          answerer={draft.contacts_agent_id ?? draft.agent_id}
          leave={leave}
        />
      )}
    </>
  );
}
