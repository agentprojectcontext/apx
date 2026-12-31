import { randomUUID } from "expo-crypto";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { t } from "../../i18n";
import type { ApxClient, Message } from "../../protocol";
import { Button } from "../kit";
import { PlanLine, usePlanStyles } from "./PlanLine";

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
  const s = usePlanStyles();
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
      <PlanLine
        key={`${d.service} ${d.tool}`}
        icon={d.mode === "alone" ? "Check" : "Hand"}
        title={d.title}
        detail={d.state === "look" ? t("chPlanLook") : [d.service_name, whose].filter(Boolean).join(" · ")}
      />
    );
  };
  const a = plan.appointments;
  const booking = a ? (
    <PlanLine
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
  const web = plan.web;
  const webLine = web ? (
    <PlanLine
      icon={web.who === "off" ? "X" : "Globe"}
      title={t(`chPlanWeb_${web.who}`)}
      detail={
        web.who === "off"
          ? t("chPlanWebStays")
          : [
              web.sites?.only.length ? t("chPlanWebOnly", { sites: web.sites.only.join(", ") }) : t("chPlanWebAny"),
              web.sites?.never.length ? t("chPlanWebNever", { sites: web.sites.never.join(", ") }) : "",
            ]
              .filter(Boolean)
              .join(" · ")
      }
    />
  ) : null;
  const searches = web !== undefined && web.who !== "off";
  const names = plan.called_by?.names;
  const comments = plan.comments;
  const commentsLine = comments ? (
    <PlanLine
      icon={comments === "alone" ? "Check" : comments === "ask" ? "Hand" : "X"}
      title={t(`chPlanComments_${comments}`)}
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
      {alone.length || comments === "alone" || a?.how === "book" || searches || plan.knowledge ? (
        <Lane title={t("chPlanAlone")}>
          {alone.map(line)}
          {comments === "alone" ? commentsLine : null}
          {a?.how === "book" ? booking : null}
          {searches ? webLine : null}
          {plan.knowledge ? <PlanLine icon="Check" title={t("chPlanKnows")} words={plan.knowledge} /> : null}
        </Lane>
      ) : null}
      {asks.length || comments === "ask" || a?.how === "note" ? (
        <Lane title={t("chPlanAsks")}>
          {asks.map(line)}
          {comments === "ask" ? commentsLine : null}
          {a?.how === "note" ? booking : null}
        </Lane>
      ) : null}
      {plan.rules || names ? (
        <Lane title={t("chPlanRules")}>
          {names ? (
            <PlanLine
              icon="MessageSquare"
              title={t("chPlanCalled")}
              detail={names.length ? t("chPlanCalledNames", { names: names.join(", ") }) : t("chPlanCalledMention")}
            />
          ) : null}
          {plan.rules ? <PlanLine icon="ListChecks" title={t("chPlanRulesRead")} words={plan.rules} /> : null}
        </Lane>
      ) : null}
      <Lane title={t("chPlanCannot")}>
        {web?.who === "off" ? webLine : null}
        {comments === "keep" ? commentsLine : null}
        {plan.cannot.map((c) => (
          <PlanLine key={c.what} icon="X" title={c.what} detail={c.why} />
        ))}
        <PlanLine icon="X" title={t("chPlanRest")} detail={t("chPlanRestNever")} />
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
  const s = usePlanStyles();
  return (
    <View style={s.lane}>
      <Text style={s.laneTitle}>{title}</Text>
      {children}
    </View>
  );
}
