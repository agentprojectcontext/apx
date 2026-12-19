import { memo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { isSkipAnswer } from "../chat/signals";
import { listWhen } from "../format";
import { channelIdentity, channelName, chatPreview, chatTitle, isWorking, routineName } from "../hooks/chatSelectors";
import { type InboxNode, nodeFailed, nodeThreads } from "../hooks/inboxTree";
import { rowState } from "../hooks/rowState";
import type { Agent, Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { scheduleText } from "../routines/view";
import { ChannelMark } from "../ui/ChannelMark";
import { EngineIcon } from "../ui/EngineIcon";
import { Icon } from "../ui/Icon";
import { AgentAvatar, AgentPair, CountBadge, Spinner, useType } from "../ui/kit";
import { PersonAvatar } from "../ui/PersonAvatar";
import { makeStyles, useTheme } from "../ui/theme";

const agentOf = (id: string | undefined, agents: Agent[]) => agents.find((agent) => agent.id === id);
/** One face in the list: small enough that more chats fit, big enough to tell agents apart. */
export const LIST_FACE = 30;
/** A face under another row. */
const NESTED_FACE = 24;
/** Room the tree's line takes left of a row under another, and how far down that row's middle is. */
const BRANCH = 14;
const NESTED_MIDDLE = 26;
const RISE = 8;

export function inboxTitle(node: InboxNode, data: Workspace): string {
  if (node.kind === "routine") return data.routines.find((r) => r.id === node.ref)?.name ?? routineName(node.thread);
  if (node.kind === "task") return data.tasks.find((task) => task.id === node.ref)?.title ?? node.thread.title;
  if (node.kind === "channel") return accountName(node.ref, data);
  if (node.kind === "calls") return t("voiceCalls");
  if (node.thread.kind === "call") return t(node.thread.call?.mode === "quick" ? "voiceRequest" : "voiceManualCall");
  return chatTitle(node.thread);
}

/** A channel account by the name the owner gave it, or its app's. */
function accountName(account: string, data: Pick<Workspace, "channels">): string {
  const channel = data.channels.find((item) => item.id === account);
  return channel?.label || (channel ? channelName(channel.type) : account);
}

/** The size a pair of faces takes in the list: a little more than one face. */
export const PAIR_SIZE = 36;

/**
 * Delegations show the target first, and the caller second, including single-agent sessions. A contact's chat shows the
 * contact, with their app's mark, when `data` knows the channels.
 */
export function ThreadAvatar({
  thread,
  agents,
  size,
  caller,
  data,
}: {
  thread: Thread;
  agents: Agent[];
  size: number;
  caller?: string | undefined;
  data?: Pick<Workspace, "channels" | "persons">;
}) {
  if (thread.engine === "claude" || thread.engine === "codex") return <EngineIcon engine={thread.engine} size={size} />;
  const contact = data && channelIdentity(thread, data);
  if (contact) return <PersonAvatar person={contact.person} name={contact.name} size={size} channel={contact.type} />;
  const ids = thread.kind === "a2a" ? [thread.agent_ids[0], caller ?? thread.agent_ids[1]] : thread.agent_ids;
  const [a, b] = ids.map((id) => agentOf(id, agents) ?? (id ? { id, name: id } : undefined));
  if (a && b && (thread.kind !== "a2a" || a.id !== b.id)) {
    const pairSize = thread.kind === "a2a" ? size : size === LIST_FACE ? PAIR_SIZE : size + 4;
    const label =
      thread.kind === "a2a"
        ? t("delegationPair", { target: a.name, caller: b.name })
        : t("groupAgents", { first: a.name, second: b.name });
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={{ width: pairSize, height: pairSize }}
      >
        <AgentPair first={a} second={b} size={pairSize} />
      </View>
    );
  }
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={a?.name ?? thread.title}
      style={{ width: size, height: size }}
    >
      <AgentAvatar name={a?.name ?? thread.title} blob={a?.blob} id={a?.id} size={size} />
    </View>
  );
}

/** Memoized: a list re-render (a sheet opening, another chat changing) leaves the rows that did not change alone. */
export const InboxRow = memo(function InboxRow({
  node,
  data,
  open,
  menu,
  taskMenu,
  searching = false,
  caller,
  nested = false,
  label,
}: {
  node: InboxNode;
  data: Workspace;
  /** Opens a chat; a task's or a routine's row opens its latest one. */
  open: (thread: Thread) => void;
  /** A long press: the chat's own actions (read, archive, delete…). */
  menu?: (thread: Thread) => void;
  /** A long press on a task's row: the task's options instead of its latest chat's, with every chat it holds. */
  taskMenu?: (taskId: string, threads: Thread[]) => void;
  searching?: boolean;
  caller?: string | undefined;
  /** Under another row: a smaller face, the same two lines. */
  nested?: boolean;
  /** Under a task's row every chat has the task's title: who works in it tells them apart. */
  label?: string | undefined;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [expanded, setExpanded] = useState(false);
  // A routine is one row: its past runs are picked inside its chat, not listed here.
  const folds = node.kind !== "routine" && node.children.length > 0;
  const shown = folds && (searching || expanded);
  const title = label ?? inboxTitle(node, data);
  const threads = nodeThreads(node);
  const unread = threads.reduce((n, thread) => n + thread.unread, 0);
  const busy = threads.some((thread) => isWorking(thread.state));
  const waiting = threads.some((thread) => thread.state === "input-required");
  const failed = nodeFailed(node);
  const toggle = () => setExpanded((value) => !value);
  // How many chats the task has, or runs the routine has: not the sessions under them.
  const members =
    node.kind === "channel" || node.kind === "calls"
      ? node.children.length
      : [node, ...node.children].filter((item) =>
          node.kind === "routine" ? item.thread.kind === "routine" : sameTask(item.thread),
        ).length;
  const routine = node.kind === "routine" ? data.routines.find((r) => r.id === node.ref) : undefined;
  const task = node.kind === "task" ? data.tasks.find((item) => item.id === node.ref) : undefined;
  const channel = node.kind === "channel";
  const calls = node.kind === "calls";
  const bundle = channel || calls;
  const state =
    node.kind === "task" || node.kind === "routine" ? rowState(node.kind, { task, busy, waiting, failed }) : undefined;
  const last = chatPreview(node.thread);
  const said = !last ? t("noMessagesYet") : isSkipAnswer(last) ? t("quietAnswer") : last;
  // A channel's row says who wrote last before what they said.
  const preview = channel ? `${chatTitle(node.thread)}: ${said}` : said;
  const face = nested ? NESTED_FACE : LIST_FACE;
  // A session an agent opened says so: delegated or the owner's is how sessions are told apart (DECISIONS.md#d-322).
  const delegated = node.kind === "thread" && Boolean(node.thread.parent_id || node.thread.kind === "a2a");
  const longPress = bundle
    ? undefined
    : node.kind === "task" && taskMenu
      ? () => taskMenu(node.ref, threads)
      : menu
        ? () => menu(node.thread)
        : undefined;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={calls ? `${title}, ${members}` : title}
        {...(bundle ? { accessibilityState: { expanded: shown } } : {})}
        // A channel's row unfolds its chats; any other opens its chat.
        onPress={bundle ? toggle : () => open(node.thread)}
        onLongPress={longPress}
        delayLongPress={350}
        style={({ pressed }) => [s.row, nested && s.nestedRow, pressed && { backgroundColor: theme.fill }]}
      >
        <View style={[s.avatar, { width: face, height: face }]}>
          {calls || node.thread.kind === "call" ? (
            <Icon
              name={calls || node.thread.call?.mode !== "quick" ? "Phone" : "Mic"}
              size={face - 6}
              color={theme.fgMuted}
            />
          ) : channel ? (
            <ChannelMark type={data.channels.find((item) => item.id === node.ref)?.type} size={face - 4} />
          ) : (
            <ThreadAvatar
              thread={node.thread}
              agents={data.agents}
              data={data}
              size={face}
              caller={data.threads.find((thread) => thread.id === node.thread.parent_id)?.agent_ids[0] ?? caller}
            />
          )}
        </View>
        <View style={s.copy}>
          <View style={s.line}>
            {node.kind === "task" || node.kind === "routine" || node.thread.kind === "routine" ? (
              <Icon name={node.kind === "task" ? "ListChecks" : "Clock"} size={12} color={theme.fgSubtle} />
            ) : null}
            <Text numberOfLines={1} style={[s.title, nested && s.nestedTitle, unread > 0 && { fontWeight: "600" }]}>
              {title}
            </Text>
            {folds && calls ? (
              <View
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={s.fold}
              >
                <Icon name={shown ? "ChevronDown" : "ChevronRight"} size={13} color={theme.fgMuted} />
              </View>
            ) : folds ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(shown ? "collapseSessions" : "expandSessions", { name: title })}
                accessibilityState={{ expanded: shown }}
                hitSlop={12}
                onPress={toggle}
                style={({ pressed }) => [s.fold, pressed && { backgroundColor: theme.fillHover }]}
              >
                <Icon name={shown ? "ChevronDown" : "ChevronRight"} size={13} color={theme.fgMuted} />
              </Pressable>
            ) : null}
            <View style={s.spacer} />
            {busy ? <Spinner size={11} /> : null}
            <Text
              style={[
                type.meta,
                !state && waiting && { color: theme.warning },
                !state && failed && { color: theme.danger },
              ]}
            >
              {state
                ? listWhen(node.thread.updated_at)
                : busy
                  ? t("working")
                  : waiting
                    ? t("waitsForYou")
                    : failed
                      ? t("inboxFailed")
                      : listWhen(node.thread.updated_at)}
            </Text>
          </View>
          <View style={s.line}>
            {state ? (
              <View style={s.state}>
                <View style={[s.stateDot, { backgroundColor: theme[state.color] }]} />
                <Text style={[s.stateText, { color: theme[state.color] }]}>{t(state.label)}</Text>
              </View>
            ) : null}
            {bundle || (node.kind !== "thread" && members > 1) ? (
              <Count icon={calls ? "Phone" : node.kind === "routine" ? "RefreshCw" : "MessageCircle"} n={members} />
            ) : null}
            {delegated ? <Text style={s.tag}>{t("delegated")} ·</Text> : null}
            <Text numberOfLines={1} style={[s.preview, unread > 0 && { color: theme.fg }]}>
              {routine
                ? scheduleText(routine.schedule)
                : !calls && node.thread.kind === "call"
                  ? [
                      agentOf(node.thread.agent_ids[0], data.agents)?.name,
                      node.thread.call?.mode === "quick" ? t("voiceHandsFree") : undefined,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : preview}
            </Text>
            {unread > 0 ? <CountBadge count={unread} small /> : null}
          </View>
        </View>
      </Pressable>
      {shown ? (
        <View style={s.nested}>
          {node.children.map((child, i) => (
            <View key={child.key} style={s.branch}>
              {/* A line from the row above to each chat under it; the last one ends in a curve. */}
              {i < node.children.length - 1 ? <View style={s.trunk} /> : null}
              <View style={s.elbow} />
              <InboxRow
                node={child}
                data={data}
                open={open}
                {...(menu ? { menu } : {})}
                searching={searching}
                caller={node.thread.agent_ids[0]}
                label={
                  node.kind === "task" && sameTask(child.thread)
                    ? agentOf(child.thread.agent_ids[0], data.agents)?.name
                    : undefined
                }
                nested
              />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
});

/** A chat kept for a task (the task's own or one an agent works it in), not a session one of them started. */
const sameTask = (thread: Thread) => Boolean(thread.task_id) || thread.kind === "task";

/** How many chats a task has, or runs a routine has, before the second line's words. */
function Count({ icon, n }: { icon: "MessageCircle" | "RefreshCw" | "Phone"; n: number }) {
  const theme = useTheme();
  const s = useStyles();
  return (
    <View style={s.count}>
      <Icon name={icon} size={11} color={theme.fgSubtle} />
      <Text style={s.countText}>{n}</Text>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9, paddingHorizontal: 16 },
  nestedRow: { paddingVertical: 7, paddingLeft: 4 },
  avatar: { alignItems: "center", justifyContent: "center" },
  copy: { flex: 1, minWidth: 0, gap: 1 },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flexShrink: 1, color: theme.fg, fontSize: 15, fontWeight: "500" },
  nestedTitle: { fontSize: 14 },
  spacer: { flex: 1, minWidth: 4 },
  fold: { width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  preview: { flex: 1, color: theme.fgMuted, fontSize: 13 },
  count: { flexDirection: "row", alignItems: "center", gap: 3 },
  state: { flexDirection: "row", alignItems: "center", gap: 4 },
  stateDot: { width: 6, height: 6, borderRadius: 3 },
  stateText: { fontSize: 12 },
  countText: { color: theme.fgSubtle, fontSize: 12 },
  tag: { color: theme.fgSubtle, fontSize: 12, flexShrink: 0 },
  // Under the face of the row above: each chat hangs from one line, like the panel's tree.
  nested: { marginLeft: 30 },
  branch: { paddingLeft: BRANCH },
  // Both start under the face of the row above, not at the edge of the row.
  trunk: { position: "absolute", left: 0, top: -RISE, bottom: 0, width: 1, backgroundColor: theme.border },
  elbow: {
    position: "absolute",
    left: 0,
    top: -RISE,
    width: BRANCH - 2,
    height: NESTED_MIDDLE + RISE,
    borderLeftWidth: 1,
    borderBottomWidth: 1,
    borderBottomLeftRadius: 8,
    borderColor: theme.border,
  },
}));
