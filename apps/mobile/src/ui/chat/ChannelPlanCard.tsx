import { randomUUID } from "expo-crypto";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../../i18n";
import type { ApxClient, Message } from "../../protocol";
import { Icon, type IconName } from "../Icon";
import { Button } from "../kit";
import { makeStyles, useTheme } from "../theme";

type ChannelPlan = Extract<Message["parts"][number], { type: "channel_plan" }>;
type Does = ChannelPlan["does"][number];

const WEEK = [1, 2, 3, 4, 5, 6, 0];
/** 2024-01-07 was a Sunday: the day's name in the phone's language. */
const dayName = (day: number) => new Date(2024, 0, 7 + day).toLocaleDateString(undefined, { weekday: "short" });

/**
 * How an account will answer people, as the agent proposes it in the chat that sets it up (DECISIONS.md#d-347). Only
 * this button turns it on; what the owner has to decide first is decided on the computer.
 */
export function ChannelPlanCard({
  part,
  messageId,
  client,
}: {
  part: ChannelPlan;
  messageId: string;
  client?: ApxClient | undefined;
}) {
  const s = useStyles();
  // The core's answer shows at once; the message's own update follows.
  const [applied, setApplied] = useState<ChannelPlan>();
  const plan = part.state === "offered" && applied ? applied : part;
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const attempt = useRef<string | undefined>(undefined);
  useEffect(() => {
    let live = true;
    client
      ?.call("channels.list", {})
      .then((r) => {
        const c = r.channels.find((one) => one.id === part.channel);
        if (live && c) setName(c.label);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, part.channel]);

  if (plan.state === "closed")
    return (
      <View style={s.card}>
        <Text style={s.detail}>{t("chPlanClosed")}</Text>
      </View>
    );
  const turnOn = async () => {
    if (busy || !client) return;
    setBusy(true);
    setProblem("");
    attempt.current ??= randomUUID();
    try {
      const r = await client.call("channels.setup.apply", { message: messageId, plan: plan.plan_id }, attempt.current);
      setApplied(r.part);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    attempt.current = undefined;
    setBusy(false);
  };
  const line = (d: Does) => {
    const whose = d.whose && t(d.whose === "own" ? "chPlanOwn" : "chPlanPublic");
    return (
      <Line
        key={`${d.service} ${d.tool}`}
        icon={d.mode === "alone" ? "Check" : "Hand"}
        title={d.title}
        detail={d.state === "look" ? t("chPlanLook") : [d.service_name, whose].filter(Boolean).join(" · ")}
      />
    );
  };
  const a = plan.appointments;
  const booking = a ? (
    <Line
      key="appointments"
      icon={a.how === "book" ? "Calendar" : "Hand"}
      title={t(a.how === "book" ? "chPlanBook" : "chPlanNote")}
      detail={[
        a.hours &&
          `${WEEK.filter((d) => a.hours?.days.includes(d))
            .map(dayName)
            .join(", ")} ${a.hours.from}–${a.hours.to}`,
        a.how === "book" && a.minutes ? t("chPlanMinutes", { n: a.minutes }) : "",
        a.how === "book" && a.no_calendar ? t("chPlanNoCalendar") : "",
      ]
        .filter(Boolean)
        .join(" · ")}
    />
  ) : null;
  const alone = plan.does.filter((d) => d.mode === "alone");
  const asks = plan.does.filter((d) => d.mode === "ask");
  return (
    <View style={s.card}>
      <View style={s.head}>
        <Text style={s.where}>{name ? t("chPlanWhere", { account: name }) : t("chPlanPeople")}</Text>
        {plan.state === "on" ? <Text style={s.on}>{t("chPlanOn")}</Text> : null}
      </View>
      <Text accessibilityRole="header" style={s.title}>
        {t("chPlanTitle")}
      </Text>
      {alone.length || a?.how === "book" || plan.knowledge ? (
        <Lane title={t("chPlanAlone")}>
          {alone.map(line)}
          {a?.how === "book" ? booking : null}
          {plan.knowledge ? <Line icon="Check" title={t("chPlanKnows")} words={plan.knowledge} /> : null}
        </Lane>
      ) : null}
      {asks.length || a?.how === "note" ? (
        <Lane title={t("chPlanAsks")}>
          {asks.map(line)}
          {a?.how === "note" ? booking : null}
        </Lane>
      ) : null}
      {plan.rules ? (
        <Lane title={t("chPlanRules")}>
          <Line icon="ListChecks" title={t("chPlanRulesRead")} words={plan.rules} />
        </Lane>
      ) : null}
      <Lane title={t("chPlanCannot")}>
        {plan.cannot.map((c) => (
          <Line key={c.what} icon="X" title={c.what} detail={c.why} />
        ))}
        <Line icon="X" title={t("chPlanRest")} detail={t("chPlanRestNever")} />
      </Lane>
      {problem ? (
        <Text accessibilityRole="alert" style={s.problem}>
          {t("chPlanFailed", { error: problem })}
        </Text>
      ) : null}
      {plan.state === "offered" ? (
        <View style={s.actions}>
          <Button
            size="sm"
            label={t("chPlanTurnOn")}
            busy={busy}
            disabled={busy || !client}
            onPress={() => void turnOn()}
          />
          <Text style={s.hint}>{t("chPlanChange")}</Text>
        </View>
      ) : null}
    </View>
  );
}

function Lane({ title, children }: { title: string; children: ReactNode }) {
  const s = useStyles();
  return (
    <View style={s.lane}>
      <Text style={s.laneTitle}>{title}</Text>
      {children}
    </View>
  );
}

function Line({
  icon,
  title,
  detail,
  words,
}: {
  icon: IconName;
  title: string;
  detail?: string | undefined;
  /** Text shown whole on a tap: the owner reads all of what people are answered with. */
  words?: string;
}) {
  const s = useStyles();
  const theme = useTheme();
  const long = words !== undefined && (words.length > 220 || words.split("\n").length > 4);
  const [all, setAll] = useState(!long);
  return (
    <View style={s.line}>
      <View style={s.icon}>
        <Icon name={icon} size={16} color={theme.fgMuted} />
      </View>
      <View style={s.text}>
        <Text style={s.what}>{title}</Text>
        {detail ? <Text style={s.detail}>{detail}</Text> : null}
        {words ? (
          <Text selectable style={s.detail} {...(all ? {} : { numberOfLines: 4 })}>
            {words}
          </Text>
        ) : null}
        {long ? (
          <Pressable accessibilityRole="button" onPress={() => setAll((v) => !v)} style={s.more}>
            <Text style={s.moreText}>{t(all ? "chPlanLess" : "chPlanMore")}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  card: {
    alignSelf: "stretch",
    gap: 14,
    padding: 16,
    borderRadius: theme.radiusLg,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  head: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  where: { flexShrink: 1, color: theme.fgMuted, fontSize: 12 },
  on: { color: theme.fg, fontSize: 12, fontWeight: "600" },
  title: { marginTop: -6, color: theme.fg, fontSize: 16, fontWeight: "600" },
  lane: { gap: 10 },
  laneTitle: { color: theme.fgMuted, fontSize: 12, fontWeight: "500" },
  line: { flexDirection: "row", gap: 10 },
  icon: { paddingTop: 2 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  what: { color: theme.fg, fontSize: 14, lineHeight: 20, fontWeight: "500" },
  detail: { color: theme.fgMuted, fontSize: 13, lineHeight: 18 },
  more: { minHeight: 40, justifyContent: "center" },
  moreText: { color: theme.info, fontSize: 13 },
  problem: { color: theme.danger, fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 },
  hint: { flexShrink: 1, color: theme.fgMuted, fontSize: 13 },
}));
