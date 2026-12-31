import { sentenceCase } from "../format";
import { channelName, listedThreads } from "../hooks/chatSelectors";
import type { Agent, Channel, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import type { SectionId } from "../nav/places";
import { ChannelMark } from "../ui/ChannelMark";
import { AgentAvatar, Dot, EmptyState, IconTile, ListGroup, ListRow, Page, Screen, TopBar } from "../ui/kit";
import { useTheme } from "../ui/theme";

/** The plain lists of the menu: agents (tap to chat), projects (and a new one) and channels. */
export function MoreDetailPage({
  id,
  data,
  chatWith,
  openProject,
  openChannel,
  newProject,
}: {
  id: Extract<SectionId, "agents" | "projects" | "channels">;
  data: Workspace;
  chatWith: (agent: Agent) => void;
  openProject: (id: string) => void;
  openChannel: (channel: Channel) => void;
  newProject: () => void;
}) {
  const theme = useTheme();
  const agentName = (agentId: string) => data.agents.find((agent) => agent.id === agentId)?.name ?? agentId;
  const body = () => {
    if (id === "agents")
      return data.agents.length ? (
        <ListGroup>
          {data.agents.map((agent) => (
            <ListRow
              key={agent.id}
              label={agent.name}
              sub={sentenceCase(agent.description || agent.role)}
              leading={<AgentAvatar name={agent.name} blob={agent.blob} id={agent.id} size={36} />}
              onPress={() => chatWith(agent)}
            />
          ))}
        </ListGroup>
      ) : (
        <EmptyState title={t("agents")} body={t("nothingHere")} icon="Bot" />
      );
    if (id === "projects") {
      const projects = data.projects.filter((project) => project.registered !== false);
      return (
        <ListGroup>
          {projects.map((project) => (
            <ListRow
              key={project.id}
              label={project.name}
              sub={project.description}
              detail={String(listedThreads(data.threads).filter((thread) => thread.project_id === project.id).length)}
              leading={<IconTile icon="Folder" tone="violet" />}
              onPress={() => openProject(project.id)}
            />
          ))}
        </ListGroup>
      );
    }
    if (id === "channels")
      return data.channels.length ? (
        <ListGroup>
          {data.channels.map((channel) => (
            <ListRow
              key={channel.id}
              label={channel.label || channelName(channel.type)}
              sub={`${channelName(channel.type)} · ${agentName(channel.agent_id)}`}
              leading={<IconTile icon={<ChannelMark type={channel.type} size={21} />} />}
              trailing={<Dot color={channel.enabled ? theme.brand : theme.fgSubtle} />}
              onPress={() => openChannel(channel)}
            />
          ))}
        </ListGroup>
      ) : (
        <EmptyState title={t("channels")} body={t("channelsHow")} icon="Send" />
      );
    return null;
  };
  return (
    <Page>
      <TopBar
        title={t(id)}
        actions={id === "projects" ? [{ icon: "Plus", label: t("pjNew"), onPress: newProject }] : []}
      />
      <Screen>{body()}</Screen>
    </Page>
  );
}
