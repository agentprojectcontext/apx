import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { needsComputerReview } from "../approvalReview";
import { listWhen } from "../format";
import type { InboxAction, InboxItem } from "../hooks/inboxItems";
import type { Notice, Task, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import type { Answer } from "../protocol";
import { StartSheet } from "../tasks/StartSheet";
import type { TaskActions } from "../tasks/TaskMenu";
import { EngineIcon } from "../ui/EngineIcon";
import { Icon } from "../ui/Icon";
import { AgentAvatar, Button, Card, EmptyState, Page, Screen, Tag, TopBar, useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

export function InboxPage({
  data,
  items,
  open,
  openTask,
  openPlace,
  openFolder,
  answerAccess,
  read,
  respond,
  rerun,
  continueSession,
  muteEvent,
  startTask,
}: {
  data: Workspace;
  items: InboxItem[];
  /** Opens a conversation; false when it could not, so its card stays. */
  open: (threadId: string) => Promise<boolean>;
  openTask: (id: string) => void;
  openPlace: (place: "tasks" | "memory") => void;
  /** The project's two versions of its agents, to pick one. */
  openFolder: (project: string) => void;
  /** Lets in, or not, someone who wrote on a channel. */
  answerAccess: (code: string, decision: "contact" | "deny") => Promise<void>;
  read: (notice: Notice) => Promise<void>;
  respond: (input: string, response: Answer) => Promise<void>;
  rerun: (routine: string) => Promise<void>;
  continueSession: (session: string) => Promise<void>;
  muteEvent: (series: string, title: string) => Promise<void>;
  /** Gives what a person asked to an agent. */
  startTask: TaskActions["start"];
}) {
  const [starting, setStarting] = useState<{ task: Task; notice?: Notice }>();
  const act = async (item: InboxItem, action: InboxAction) => {
    if (action.kind === "start") {
      const task = data.tasks.find((entry) => entry.id === action.task);
      // Its card stays until an agent has it.
      if (task) setStarting({ task, notice: item.notice });
      return;
    }
    if (action.kind === "approve") {
      const input = data.inputs.find((input) => input.id === action.input);
      if (item.reviewOnComputer || (input && needsComputerReview(input))) return;
      await respond(action.input, { decision: "approve", ...(action.scope ? { scope: action.scope } : {}) });
    }
    if (action.kind === "rerun") await rerun(action.routine);
    if (action.kind === "continue") await continueSession(action.session);
    if (action.kind === "muteEvent") await muteEvent(action.series, action.title);
    if (action.kind === "pairing") await answerAccess(action.code, action.decision);
    if (action.kind === "open" && action.thread && !(await open(action.thread))) return;
    if (action.kind === "task") openTask(action.task);
    if (action.kind === "folder") openFolder(action.project);
    if (action.kind === "place") openPlace(action.place);
    if (item.notice) await read(item.notice);
  };
  const subtitle =
    items.length === 0
      ? t("inboxNothing")
      : items.length === 1
        ? t("inboxOneWaiting")
        : t("inboxWaiting", { n: items.length });
  return (
    <Page>
      <TopBar title={t("navInbox")} sub={subtitle} />
      <Screen>
        {items.length ? (
          items.map((item) => <InboxCard key={item.id} item={item} data={data} act={act} />)
        ) : (
          <EmptyState title={t("inboxEmpty")} body={t("inboxEmptyBody")} />
        )}
      </Screen>
      {starting ? (
        <StartSheet
          task={starting.task}
          data={data}
          start={startTask}
          onStarted={() => starting.notice && void read(starting.notice)}
          onClose={() => setStarting(undefined)}
        />
      ) : null}
    </Page>
  );
}

function InboxCard({
  item,
  data,
  act,
}: {
  item: InboxItem;
  data: Workspace;
  act: (item: InboxItem, action: InboxAction) => Promise<void>;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [busy, setBusy] = useState<string>();
  const agent = data.agents.find((a) => a.id === item.agentId);
  const press = (which: string, action: InboxAction) => {
    setBusy(which);
    act(item, action)
      .catch((error) => Alert.alert(t(item.label), error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(undefined));
  };
  return (
    <Card style={s.card}>
      <View style={s.top}>
        <Tag tone={item.tone}>{t(item.label)}</Tag>
        <Text numberOfLines={1} style={[type.meta, { flex: 1 }]}>
          {item.context}
        </Text>
        <Text style={type.meta}>{listWhen(item.at)}</Text>
      </View>
      <View style={s.body}>
        {(item.engine === "claude" || item.engine === "codex") && !item.icon ? (
          <EngineIcon engine={item.engine} size={32} />
        ) : agent && !item.icon ? (
          <AgentAvatar name={agent.name} blob={agent.blob} id={agent.id} size={32} />
        ) : (
          <View style={s.iconCircle}>
            <Icon name={item.icon ?? "Bell"} size={16} color={theme.fgMuted} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.title}>{item.title}</Text>
          {item.from ? (
            <Text style={type.muted}>
              <Text selectable style={s.from}>
                {item.from}
              </Text>
              {`\n${t("accessName")}`}
            </Text>
          ) : null}
          {item.body ? (
            <Text numberOfLines={4} style={type.muted}>
              {item.body}
            </Text>
          ) : null}
        </View>
      </View>
      {item.reviewOnComputer ? <Text style={type.muted}>{t("artifactReviewOnComputer")}</Text> : null}
      {item.quote ? <Text style={s.quote}>{item.quote}</Text> : null}
      <View style={s.actions}>
        <Button
          size="sm"
          label={t(item.primary.label)}
          busy={busy === "primary"}
          disabled={Boolean(busy)}
          onPress={() => press("primary", item.primary.action)}
        />
        {(item.more ?? []).map((m) => (
          <Button
            key={m.label}
            size="sm"
            label={t(m.label)}
            variant="secondary"
            busy={busy === m.label}
            disabled={Boolean(busy)}
            onPress={() => press(m.label, m.action)}
          />
        ))}
        {/* A notice with no chat to open has one thing to do: one button, not the same one twice. */}
        {item.secondary.label === item.primary.label ? null : (
          <Button
            size="sm"
            label={t(item.secondary.label)}
            variant="secondary"
            busy={busy === "secondary"}
            disabled={Boolean(busy)}
            onPress={() => press("secondary", item.secondary.action)}
          />
        )}
      </View>
    </Card>
  );
}

const useStyles = makeStyles((theme) => ({
  card: { gap: 10 },
  top: { flexDirection: "row", alignItems: "center", gap: 8 },
  body: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  iconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: theme.fill,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: theme.fg, fontSize: 15, fontWeight: "500" },
  from: { color: theme.fg, fontSize: 15 },
  quote: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: theme.radiusMd,
    backgroundColor: theme.fill,
    color: theme.fg,
    fontSize: 14,
    overflow: "hidden",
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
}));
