import type { Agent, Thread } from "@apx/protocol";
import { offersHats } from "@apx/protocol/hat-place";
import { EngineIcon, IconButton, Icons, Menu, Tag, Tooltip } from "@apx/ui";
import { Suspense } from "react";
import { useAgentHint } from "../common/AgentFace.tsx";
import { ChatProcesses } from "../common/ChatProcesses.tsx";
import { useEngineLabel } from "../common/useEngineLabel.ts";
import { isNewChat } from "../data/newChat.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { chatHeaderTitle } from "../inbox/chatTitle.ts";
import { ProjectBadge } from "../inbox/ProjectBadge.tsx";
import { ThreadAvatar } from "../inbox/ThreadAvatar.tsx";
import { PinMark } from "../inbox/ThreadRow.tsx";
import { useThreadChannel } from "../inbox/useThreadChannel.ts";
import { useThreadMenu } from "../inbox/useThreadMenu.ts";
import {
  CallAgain,
  CallVoiceTag,
  ChannelFace,
  DelegationActions,
  EngineModelRequest,
  GroupPart,
  HatChip,
  RoomPill,
  StartedBy,
  TaskOfChat,
} from "../lazy.ts";
import { PanelSwitcher } from "../panel/PanelSwitcher.tsx";
import { go, useNav } from "../shell/nav.ts";

export function ChatHeader({
  thread,
  agent,
  wide,
  compact = false,
  paneTitled = false,
}: {
  thread: Thread;
  agent: Agent | undefined;
  wide: boolean;
  /** Phone width: a back button returns to the chat list. */
  compact?: boolean;
  paneTitled?: boolean;
}) {
  const t = useT();
  const agentHint = useAgentHint(agent, true);
  const projects = useData((s) => s.projects);
  const project = projects.find((p) => p.id === thread.project_id);
  const tools = useNav((s) => s.tools);
  const sub = thread.kind === "a2a" || thread.parent_id != null;
  // What a call asked the super-agent: its chat says it came from the call.
  const fromCall = useData((s) => (thread.parent_id ? s.threads[thread.parent_id]?.kind === "call" : false));
  // An engine session is the engine itself: its name and icon, not the agent that owns the run.
  const engine = useEngineLabel(thread.engine);
  const agents = useData((s) => s.agents);
  const role =
    thread.kind === "call" ? t("call.personal") : agent?.kind === "secretary" ? t("agent.super") : agent?.role;
  // A group's or room's chat (a channel chat with nobody behind it) opens its card from here.
  const room = Boolean(thread.channel && !thread.channel.person_id);
  const channelKind = useThreadChannel(thread);
  const group = thread.kind === "group";
  // A new chat is not made yet: a hat goes on it by name, with its first message.
  const hasMenu = !sub && !isNewChat(thread.id);
  const offersHat = Boolean(thread.hat || (offersHats(thread, projects, agent) && !isNewChat(thread.id)));
  const hatInMenu = paneTitled && hasMenu && offersHat;
  const hatAgents = useData((s) => (hatInMenu ? s.former : undefined));
  const actions = useThreadMenu(thread, {
    t,
    agent,
    header: { folder: Boolean(thread.cwd || (project?.path && project.present)), tools, hatAgents },
  });
  const hatChip = offersHat && !hatInMenu && (
    <Suspense fallback={null}>
      <HatChip thread={thread} agent={agent?.name ?? ""} />
    </Suspense>
  );

  return (
    <header
      className={`chat__header${compact ? " chat__header--compact" : ""}${paneTitled ? " chat__header--pane" : ""}`}
    >
      {compact && !(sub && thread.parent_id) && (
        <IconButton size="sm" label={t("chat.toList")} icon={<Icons.ArrowLeft size={14} />} onClick={go.showList} />
      )}
      {sub && thread.parent_id && (
        <IconButton
          label={t("chat.back")}
          size="sm"
          icon={<Icons.ArrowLeft size={14} />}
          onClick={() => thread.parent_id && go.thread(thread.parent_id)}
        />
      )}
      <ThreadAvatar
        thread={thread}
        agent={agent}
        size={paneTitled ? 22 : 28}
        slot={paneTitled ? 26 : 32}
        editable
        online={!sub}
        animated
      />
      <div className="chat__titles">
        <div className="chat__identity">
          <div className="chat__title">
            {!paneTitled ? (
              <span className="chat__name">
                {thread.pinned && <PinMark />}
                {chatHeaderTitle(thread, agents, t)}
              </span>
            ) : thread.pinned ? (
              <PinMark />
            ) : null}
            {project && (
              <ProjectBadge id={project.id} name={project.name} channel={channelKind} showHint={paneTitled} />
            )}
            <ChatProcesses thread={thread.id} onOpen={go.processes} />
          </div>
          {/* A session made the owner's carries more on this line: dotted apart, and on a phone it grows. */}
          <div
            className={
              (thread.promoted_from && !thread.from_task) || thread.follows ? "chat__crumb is-task" : "chat__crumb"
            }
          >
            {group && (
              <Suspense fallback={null}>
                <GroupPart part="members" thread={thread} />
              </Suspense>
            )}
            {agent && !group && !engine && !thread.channel && !sub && !thread.task_id && (
              <Tooltip content={agentHint}>
                <button type="button" className="chat__agentbtn" onClick={() => go.agent(agent.id)}>
                  {agent.name}
                  {role && <span className="chat__agentrole">{` · ${role}`}</span>}
                </button>
              </Tooltip>
            )}
            {compact && hatChip}
            {thread.call && (
              <Suspense fallback={null}>
                <CallVoiceTag thread={thread} />
              </Suspense>
            )}
            {engine && <span>{t("chat.headerEngine", { engine })}</span>}
            {engine && agent && thread.parent_id && (
              <Suspense fallback={null}>
                <StartedBy agent={agent} from={thread.parent_id} />
              </Suspense>
            )}
            {((thread.promoted_from && !thread.from_task) || thread.follows) && (
              <Suspense fallback={null}>
                <DelegationActions session={thread.id} move="back" />
              </Suspense>
            )}
            {sub && !engine && <Tag>{t(fromCall ? "call.from" : "thread.delegated")}</Tag>}
            {thread.flow && (
              <Tooltip content={t("flows.fromFlowHint")}>
                <button
                  type="button"
                  className="chat__task"
                  onClick={() => go.flows(thread.project_id, thread.flow?.id)}
                >
                  <Icons.GitBranch size={11} />
                  {t("flows.fromFlow")}
                </button>
              </Tooltip>
            )}
            {thread.channel && (
              <Suspense fallback={null}>
                <ChannelFace thread={thread} labelOnly />
              </Suspense>
            )}
            {thread.cwd && thread.write && (
              <Tooltip content={thread.cwd}>
                <span className="chat__code">
                  {thread.engine || agent?.harness ? (
                    <EngineIcon engine={thread.engine ?? agent?.harness ?? ""} size={12} />
                  ) : (
                    <Icons.Code size={12} />
                  )}
                  <span className="chat__cwd">{thread.cwd}</span>
                  <Tag>{t(`write.${thread.write ?? "ask"}`)}</Tag>
                </span>
              </Tooltip>
            )}
          </div>
        </div>
        {engine && (
          <Suspense fallback={null}>
            <EngineModelRequest thread={thread} engine={engine} />
          </Suspense>
        )}
      </div>
      <div className="chat__tools">
        {!compact && hatChip}
        <Suspense fallback={null}>
          {thread.kind === "call" && <CallAgain thread={thread.id} agent={thread.agent_ids[0]} />}
        </Suspense>
        {thread.task_id && (
          <Suspense fallback={null}>
            <TaskOfChat taskId={thread.task_id} named={wide && !compact} />
          </Suspense>
        )}
        {(room || group) && (
          <Suspense fallback={null}>
            <RoomPill thread={thread} compact={compact} />
          </Suspense>
        )}
        {/* A new chat has nothing to rename, archive or compact until its first message makes it. */}
        {hasMenu && (
          <Menu
            align="end"
            trigger={
              <IconButton size="sm" variant="secondary" label={t("chat.more")} icon={<Icons.Ellipsis size={14} />} />
            }
            items={actions.items}
            onOpenChange={actions.load}
          />
        )}
        {/* Usage opens from the composer's context chip; read-only chats have no composer, so it stays here. */}
        <PanelSwitcher wide={wide} skipUsage={!sub} />
      </div>
    </header>
  );
}
