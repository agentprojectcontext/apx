import { randomUUID } from "expo-crypto";
import { useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { answerWorkOffer, type OfferRefusal, type WorkOffer } from "../../hooks/answerWorkOffer";
import type { Agent } from "../../hooks/useWorkspace";
import { type Key, t } from "../../i18n";
import type { ApxClient } from "../../protocol";
import { Icon } from "../Icon";
import { Button } from "../kit";
import { OptionSheet } from "../OptionSheet";
import { makeStyles, useTheme } from "../theme";
import { type Destination, useProposal } from "./ProposalFields";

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
  former,
  send,
  openThread,
}: {
  part: WorkOffer;
  threadId: string;
  messageId: string;
  client?: ApxClient | undefined;
  agents: Agent[];
  projects?: Destination["projects"] | undefined;
  former?: Agent[] | undefined;
  send?: ((text: string) => Promise<unknown>) | undefined;
  openThread?: ((id: string) => void) | undefined;
}) {
  const theme = useTheme();
  const s = useStyles();
  // The core's answer shows at once; the message's own update follows.
  const [answered, setAnswered] = useState<WorkOffer>();
  const shown = part.state === "offered" && answered ? answered : part;
  const session = shown.kind === "session";
  const project = projects?.find((one) => one.id === shown.project_id)?.name ?? t("defaultProject");
  const [open, setOpen] = useState(false);
  const [remember, setRemember] = useState<boolean>();
  const [options, setOptions] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<"start" | "here" | "discard">();
  const [refusal, setRefusal] = useState<Exclude<OfferRefusal, "needs_assignee">>();
  const [brief, setBrief] = useState("");
  const d = useProposal({ part: shown, agents, former: former ?? [], projects: projects ?? [], client });
  const startsSession = session && !d.dated;
  const attempt = useRef<{ intent: string; key: string } | undefined>(undefined);
  const answer = async (choice: "start" | "here" | "discard") => {
    if (!client || busy) return;
    if (choice === "start" && !d.ready) return d.chooseAgent();
    const fields = {
      thread: threadId,
      message: messageId,
      offer: shown.offer_id,
      choice,
      ...(d.version ? { proposal_updated_at: d.version } : {}),
      ...(choice !== "discard"
        ? {
            ...d.fields,
            ...(remember === true
              ? { remember: true as const }
              : remember === false
                ? { preference: "ask" as const }
                : {}),
          }
        : {}),
      ...(choice === "here" ? { deliver: true as const } : {}),
      ...(choice === "start" && d.needsBrief ? { description: brief.trim() } : {}),
    };
    const intent = JSON.stringify(fields);
    if (attempt.current?.intent !== intent) attempt.current = { intent, key: randomUUID() };
    setBusy(choice);
    setRefusal(undefined);
    const r = await answerWorkOffer(client, fields, attempt.current.key);
    if (r.ok || r.final) attempt.current = undefined;
    setBusy(undefined);
    if (r.ok) {
      setAnswered(r.part);
      if (r.say) await send?.(r.say)?.catch(() => {});
    } else if (r.reason === "needs_assignee") d.chooseAgent();
    else {
      setRefusal(r.reason);
      if (r.reason === "proposal_changed") {
        setOpen(true);
        d.refresh();
      }
    }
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

  return (
    <View style={s.card}>
      <View style={s.head}>
        <View style={s.kind}>
          <Icon name={startsSession ? "MessageCircle" : "ListChecks"} color={theme.fg} size={16} />
          <Text style={s.question}>{t(startsSession ? "workOfferSessionHeading" : "workOfferHeading")}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("tkDrop")}
          disabled={!!busy}
          onPress={() => setConfirm(!confirm)}
          style={s.dismiss}
        >
          <Icon name="X" size={16} color={theme.fgMuted} />
        </Pressable>
      </View>
      <View style={s.body}>
        <Text style={s.title}>{d.title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={s.more}
        >
          <Text style={s.linkText}>{t(open ? "offerLess" : "offerMore")}</Text>
        </Pressable>
        {open ? (
          <Text selectable style={s.brief}>
            {d.detail}
          </Text>
        ) : null}
        {d.view}
        {d.needsBrief ? (
          <TextInput
            accessibilityLabel={t("offerBrief")}
            placeholder={t("offerBrief")}
            placeholderTextColor={theme.fgMuted}
            style={s.title}
            value={brief}
            onChangeText={setBrief}
            multiline
          />
        ) : null}
        {refusal ? (
          <Text accessibilityRole="alert" style={s.refusal}>
            {t(REFUSAL[refusal])}
          </Text>
        ) : null}
        {confirm ? (
          <View style={s.actions}>
            <Text style={s.label}>{t("offerConfirm")}</Text>
            <Button size="sm" variant="ghost" label={t("cancel")} disabled={!!busy} onPress={() => setConfirm(false)} />
            <Button
              size="sm"
              label={t("offerDiscard")}
              disabled={!client || !!busy}
              busy={busy === "discard"}
              onPress={() => void answer("discard")}
            />
          </View>
        ) : (
          <View style={s.actions}>
            {!d.capture ? (
              <Pressable accessibilityRole="button" style={s.choice} onPress={() => setOptions(true)}>
                <Text style={s.choiceText}>{t(remember ? "workOfferDontAsk" : "workOfferAskNext")}</Text>
                <Icon name="ChevronDown" size={14} color={theme.fgMuted} />
              </Pressable>
            ) : null}
            {!d.capture ? (
              <Button
                size="sm"
                variant="ghost"
                label={t("workOfferHere")}
                busy={busy === "here"}
                disabled={!!busy || !client}
                onPress={() => void answer("here")}
              />
            ) : null}
            <Button
              size="sm"
              label={t(
                d.capture
                  ? "offerSave"
                  : d.later
                    ? "tkSchedule"
                    : startsSession
                      ? "workOfferNewSession"
                      : "workOfferNewTask",
              )}
              busy={busy === "start"}
              disabled={!!busy || !client || d.invalid || (d.needsBrief && !brief.trim())}
              onPress={() => void answer("start")}
            />
          </View>
        )}
      </View>
      {options ? (
        <OptionSheet
          title={t("workOfferOptions")}
          value={remember ? "dont" : "ask"}
          options={[
            { value: "ask", label: t("workOfferAskNext") },
            { value: "dont", label: t("workOfferDontAsk") },
          ]}
          onPick={(value) => setRemember(value === "dont")}
          onClose={() => setOptions(false)}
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
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
    backgroundColor: theme.fill,
  },
  kind: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: theme.space1 },
  question: { flexShrink: 1, color: theme.fg, fontSize: 14, lineHeight: 20, fontWeight: "600" },
  body: { gap: 6, paddingHorizontal: 14, paddingVertical: 12 },
  dismiss: { minWidth: 40, minHeight: 40, alignItems: "center", justifyContent: "center" },
  more: { alignSelf: "flex-start", justifyContent: "center", minHeight: 32 },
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
