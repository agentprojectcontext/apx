import type { Agent, Thread } from "@apx/protocol";
import { offersHats } from "@apx/protocol/hat-place";
import { EngineIcon, IconButton, Icons, Menu, Tag, Tooltip } from "@apx/ui";
import { Suspense } from "react";
import { useAgentHint } from "../common/AgentFace.tsx";
import { ChatProcesses } from "../common/ChatProcesses.tsx";
import { namedTitle } from "../common/mentionNames.ts";
import { useEngineLabel } from "../common/useEngineLabel.ts";
import { isNewChat } from "../data/newChat.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { chatTitle } from "../inbox/chatTitle.ts";
import { ProjectBadge } from "../inbox/ProjectBadge.tsx";
import { ThreadAvatar } from "../inbox/ThreadAvatar.tsx";
import { PinMark } from "../inbox/ThreadRow.tsx";
import { useThreadChannel } from "../inbox/useThreadChannel.ts";
import { useThreadMenu } from "../inbox/useThreadMenu.ts";
import {
  CallAgain,
  CallButton,
  CallVoiceTag,
  ChannelFace,
  DelegationActions,
  EngineModelRequest,
  GroupPart,
  HatChip,
  RoomPill,
  StartedBy,
  TaskCrumb,
  TaskStateButton,
} from "../lazy.ts";
import { PanelSwitcher } from "../panel/PanelSwitcher.tsx";
import { go, useNav } from "../shell/nav.ts";

export function ChatHeader({
  thread,
  agent,
  wide,
  compact = false,
  task,
}: {
  thread: Thread;
  agent: Agent | undefined;
  wide: boolean;
  /** A task's conversation: the task's title (its chat keeps the one it was created with). */
  task?: string;
  /** Phone width: a back button returns to the chat list. */
  compact?: boolean;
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
  // One an agent opened is still the engine's: the agent shows only as who started it (DECISIONS.md#d-274).
  const name = thread.channel
    ? thread.title
    : engine
      ? chatTitle(thread, t)
      : sub
        ? namedTitle(thread.title, agents, thread.agent_ids[0])
        : (agent?.name ?? thread.title);
  // A group's or room's chat (a channel chat with nobody behind it) opens its card from here.
  const room = Boolean(thread.channel && !thread.channel.person_id);
  const channelKind = useThreadChannel(thread);
  const group = thread.kind === "group";
  // A call to the agent of a one-agent chat, as long as it is still on the team (the top bar has the super-agent's).
  const callable = useData((s) =>
    agent && !engine && !thread.channel && ["home", "agent", "loose"].includes(thread.kind)
      ? Boolean(s.agents[agent.id])
      : false,
  );
  const actions = useThreadMenu(thread, {
    t,
    agent,
    header: { folder: Boolean(project?.path && project.present), tools },
  });

  // A new chat is not made yet: a hat goes on it by name, with its first message.
  const hatChip = (thread.hat || (offersHats(thread, projects) && !isNewChat(thread.id))) && (
    <Suspense fallback={null}>
      <HatChip thread={thread} agent={agent?.name ?? ""} />
    </Suspense>
  );

  return (
    <header className={compact ? "chat__header chat__header--compact" : "chat__header"}>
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
      <ThreadAvatar thread={thread} agent={agent} size={28} slot={32} editable online={!sub} animated />
      <div className="chat__titles">
        {/* The chat first, with its project; under it who answers there. */}
        <div className="chat__title">
          <span className="chat__name">
            {thread.pinned && <PinMark />}
            {sub || thread.channel || engine ? name : (task ?? chatTitle(thread, t))}
          </span>
          {project && <ProjectBadge id={project.id} name={project.name} channel={channelKind} />}
          <ChatProcesses thread={thread.id} onOpen={go.processes} />
        </div>
        {/* A task's and a session made the owner's carry more on this line: dotted apart, and on a phone it grows. */}
        <div
          className={
            thread.task_id || thread.promoted_from || task !== undefined ? "chat__crumb is-task" : "chat__crumb"
          }
        >
          {thread.task_id && (
            <Suspense fallback={null}>
              <TaskCrumb thread={thread} taskId={thread.task_id} />
            </Suspense>
          )}
          {task !== undefined && <span>{t("tasks.header.task")}</span>}
          {group && (
            <Suspense fallback={null}>
              <GroupPart part="members" thread={thread} />
            </Suspense>
          )}
          {agent && !group && !engine && !thread.channel && !sub && !thread.task_id && (
            <Tooltip content={agentHint}>
              <button type="button" className="chat__agentbtn" onClick={() => go.agent(agent.id)}>
                {thread.kind === "call"
                  ? `${agent.name} · ${t("call.personal")}`
                  : agent.kind === "secretary"
                    ? t("chat.headerSuper", { name: agent.name })
                    : agent.role
                      ? `${agent.name} · ${agent.role}`
                      : agent.name}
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
          {thread.promoted_from && (
            <Suspense fallback={null}>
              <DelegationActions session={thread.id} move="back" />
            </Suspense>
          )}
          {sub && !engine && <Tag>{t(fromCall ? "call.from" : "thread.delegated")}</Tag>}
          {thread.flow && (
            <Tooltip content={t("flows.fromFlowHint")}>
              <button type="button" className="chat__task" onClick={() => go.flows(thread.project_id, thread.flow?.id)}>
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
        {engine && (
          <Suspense fallback={null}>
            <EngineModelRequest thread={thread} engine={engine} />
          </Suspense>
        )}
      </div>
      <div className="chat__tools">
        {!compact && hatChip}
        <Suspense fallback={null}>
          {callable && agent && <CallButton agent={agent} />}
          {thread.kind === "call" && <CallAgain thread={thread.id} agent={thread.agent_ids[0]} />}
        </Suspense>
        {thread.task_id && (
          <Suspense fallback={null}>
            <TaskStateButton taskId={thread.task_id} />
          </Suspense>
        )}
        {(room || group) && (
          <Suspense fallback={null}>
            <RoomPill thread={thread} compact={compact} />
          </Suspense>
        )}
        {/* A new chat has nothing to rename, archive or compact until its first message makes it. */}
        {!sub && !isNewChat(thread.id) && (
          <Menu
            align="end"
            trigger={<IconButton size="sm" label={t("chat.more")} icon={<Icons.Ellipsis size={14} />} />}
            items={actions.items}
            onOpenChange={actions.load}
          />
        )}
        <span className="chat__toolsdiv" />
        {/* Usage opens from the composer's context chip; read-only chats have no composer, so it stays here. */}
        <PanelSwitcher wide={wide} skipUsage={!sub} />
      </div>
    </header>
  );
}
