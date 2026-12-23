import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { sentenceCase } from "../../format";
import { answerWorkOffer, type OfferRefusal, type WorkOffer } from "../../hooks/answerWorkOffer";
import type { Agent } from "../../hooks/useWorkspace";
import { type Key, t } from "../../i18n";
import type { ApxClient } from "../../protocol";
import { assignableAgents } from "../../tasks/fields";
import { Icon } from "../Icon";
import { AgentAvatar, Button } from "../kit";
import { OptionSheet } from "../OptionSheet";
import { makeStyles, useTheme } from "../theme";

const REFUSAL: Record<Exclude<OfferRefusal, "needs_assignee">, Key> = {
  project_moving: "workOfferProjectMoving",
  agent_inactive: "workOfferAgentInactive",
  task_closed: "workOfferTaskClosed",
  proposal_changed: "workOfferChanged",
  other: "workOfferFailed",
};

/**
 * Work apart the owner did not ask for, asked before it starts (DECISIONS.md#d-322): its own session, or a task in a
 * project. "Do it here" sends the owner's words to this chat; New session / New task starts it. Once answered it is
 * one line, with a link to where the work runs.
 */
export function WorkOfferCard({
  part,
  threadId,
  messageId,
  client,
  agents,
  projects,
  send,
  openThread,
}: {
  part: WorkOffer;
  threadId: string;
  messageId: string;
  client?: ApxClient | undefined;
  agents: Agent[];
  projects?: ReadonlyArray<{ id: string; name: string }> | undefined;
  send?: ((text: string) => Promise<unknown>) | undefined;
  openThread?: ((id: string) => void) | undefined;
}) {
  const theme = useTheme();
  const s = useStyles();
  // The core's answer shows at once; the message's own update follows.
  const [answered, setAnswered] = useState<WorkOffer>();
  const shown = part.state === "offered" && answered ? answered : part;
  const session = shown.kind === "session";
  const project = projects?.find((one) => one.id === shown.project_id)?.name ?? "";
  const [open, setOpen] = useState(false);
  const [remember, setRemember] = useState(false);
  const [sheet, setSheet] = useState<"options" | "who">();
  const [busy, setBusy] = useState<"start" | "here">();
  const [refusal, setRefusal] = useState<Exclude<OfferRefusal, "needs_assignee">>();
  const [description, setDescription] = useState<{ version?: string | undefined; text: string }>();
  // One key per attempt: a retry after a lost answer reuses it, so the core never starts the work twice.
  const attempt = useRef<{ intent: string; key: string } | undefined>(undefined);
  const taskId = !session && shown.state === "offered" ? shown.task_id : undefined;
  const version = shown.task_updated_at;
  useEffect(() => {
    if (!taskId || !client) return;
    let live = true;
    client
      .call("tasks.get", { task: taskId })
      .then((r) => live && setDescription({ version, text: r.task.description }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [taskId, client, version]);

  const answer = async (choice: "start" | "here", assignee?: string) => {
    if (busy || !client) return;
    // A task nobody is on yet: who does it is asked first (the core would refuse it with needs_assignee).
    if (choice === "start" && !assignee && !session && !shown.agent_id) return setSheet("who");
    const intent = `${choice}:${remember}:${assignee ?? ""}`;
    if (attempt.current?.intent !== intent) attempt.current = { intent, key: randomUUID() };
    setBusy(choice);
    setRefusal(undefined);
    const r = await answerWorkOffer(
      client,
      {
        thread: threadId,
        message: messageId,
        offer: shown.offer_id,
        choice,
        ...(remember ? { remember: true as const } : {}),
        ...(assignee ? { assignee } : {}),
      },
      attempt.current.key,
    );
    if (r.ok || r.final) attempt.current = undefined;
    setBusy(undefined);
    if (r.ok) {
      setAnswered(r.part);
      if (r.say) await send?.(r.say)?.catch(() => {});
    } else if (r.reason === "needs_assignee") setSheet("who");
    else setRefusal(r.reason);
    // The card now shows the task as it is: open it on what changed, to be read before it starts.
    if (!r.ok && r.reason === "proposal_changed") setOpen(true);
  };

  if (shown.state !== "offered") {
    const line =
      shown.state === "started"
        ? session
          ? t("workOfferStartedSession")
          : t("workOfferStartedTask", { project })
        : shown.state === "here"
          ? t("workOfferDoneHere")
          : t("workOfferClosed");
    const target = shown.state === "started" ? shown.thread_id : undefined;
    return (
      <View style={[s.card, s.done]}>
        <View style={s.line}>
          <Text style={s.name}>{shown.title}</Text>
          <Text style={s.state}>{line}</Text>
        </View>
        {target && openThread ? (
          <Pressable accessibilityRole="link" onPress={() => openThread(target)} style={s.link}>
            <Text style={s.linkText}>{t(session ? "workOfferOpenSession" : "workOfferOpenTask")}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const brief = (session ? shown.brief : description?.version === version ? description?.text : undefined)?.trim();
  const choiceLabel = t(remember ? "workOfferDontAsk" : "workOfferAskNext");
  return (
    <View style={s.card}>
      <View style={s.head}>
        <Text style={s.question}>
          {session
            ? project
              ? t("workOfferAskSessionIn", { project })
              : t("workOfferAskSession")
            : t("workOfferAskTask", { project })}
        </Text>
      </View>
      <View style={s.body}>
        {brief ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={() => setOpen((value) => !value)}
            style={s.titleRow}
          >
            <Text style={s.title}>{shown.title}</Text>
            <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={theme.fgMuted} />
          </Pressable>
        ) : (
          <Text style={s.title}>{shown.title}</Text>
        )}
        {open && brief ? (
          <Text selectable style={s.brief}>
            {brief}
          </Text>
        ) : null}
        <View style={s.options}>
          <Text style={s.label}>{t("workOfferOptions")}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t("workOfferOptions")}: ${choiceLabel}`}
            onPress={() => setSheet("options")}
            style={s.choice}
          >
            <Text style={s.choiceText}>{choiceLabel}</Text>
            <Icon name="ChevronDown" size={14} color={theme.fgMuted} />
          </Pressable>
        </View>
        {refusal ? (
          <Text accessibilityRole="alert" style={s.refusal}>
            {t(REFUSAL[refusal])}
          </Text>
        ) : null}
        <View style={s.actions}>
          <Button
            size="sm"
            variant="ghost"
            label={t("workOfferHere")}
            busy={busy === "here"}
            disabled={Boolean(busy) || !client}
            onPress={() => void answer("here")}
          />
          <Button
            size="sm"
            label={t(session ? "workOfferNewSession" : "workOfferNewTask")}
            busy={busy === "start"}
            disabled={Boolean(busy) || !client}
            onPress={() => void answer("start")}
          />
        </View>
      </View>
      {sheet === "options" ? (
        <OptionSheet
          title={t("workOfferOptions")}
          value={remember ? "dont" : "ask"}
          options={[
            { value: "ask", label: t("workOfferAskNext") },
            { value: "dont", label: t("workOfferDontAsk") },
          ]}
          onPick={(value) => setRemember(value === "dont")}
          onClose={() => setSheet(undefined)}
        />
      ) : null}
      {sheet === "who" ? (
        <OptionSheet
          title={t("tkAssignee")}
          options={assignableAgents(agents, shown.project_id).map((agent) => ({
            value: agent.id,
            label: agent.name,
            sub: agent.kind === "secretary" ? t("superAgent") : sentenceCase(agent.role),
            leading: <AgentAvatar name={agent.name} blob={agent.blob} id={agent.id} size={28} />,
          }))}
          onPick={(id) => void answer("start", id)}
          onClose={() => setSheet(undefined)}
        />
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  card: {
    alignSelf: "stretch",
    overflow: "hidden",
    borderRadius: theme.radiusLg,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  head: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
    backgroundColor: theme.fill,
  },
  question: { color: theme.fg, fontSize: 14, lineHeight: 20 },
  body: { gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 6, minHeight: 24 },
  title: { flexShrink: 1, color: theme.fg, fontSize: 14, lineHeight: 20 },
  brief: { color: theme.fgMuted, fontSize: 13, lineHeight: 18 },
  options: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 4 },
  label: { color: theme.fgMuted, fontSize: 14 },
  choice: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 40 },
  choiceText: { color: theme.fgMuted, fontSize: 14 },
  refusal: { color: theme.danger, fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: 8 },
  done: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  line: { flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", columnGap: 8, rowGap: 2 },
  name: { color: theme.fg, fontSize: 14, fontWeight: "500" },
  state: { color: theme.fgMuted, fontSize: 14 },
  link: { minHeight: 40, justifyContent: "center" },
  linkText: { color: theme.info, fontSize: 13 },
}));
