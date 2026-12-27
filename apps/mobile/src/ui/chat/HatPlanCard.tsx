import { randomUUID } from "expo-crypto";
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import type { Agent, Thread } from "../../hooks/useWorkspace";
import { t } from "../../i18n";
import { type ApxClient, letUseHat, type Message, offersHats } from "../../protocol";
import { Button, HatMark } from "../kit";
import { OptionSheet } from "../OptionSheet";
import { PlanLine, usePlanStyles } from "./PlanLine";

type HatPlan = Extract<Message["parts"][number], { type: "hat_plan" }>;

/** The chat the card is in and who could wear the hat; without it the card has no next step. */
export type HatChat = {
  thread: Thread;
  projects: ReadonlyArray<{ id: string; name: string; hats?: string | undefined }>;
  agents: readonly Agent[];
  openThread: (id: string) => void;
};

/** A hat an agent wrote, or its change to one, whole. Only this button saves it (DECISIONS.md#d-349). */
export function HatPlanCard({
  part,
  messageId,
  client,
  chat,
}: {
  part: HatPlan;
  messageId: string;
  client?: ApxClient | undefined;
  chat?: HatChat | undefined;
}) {
  const s = usePlanStyles();
  // The core's answer shows at once; the message's own update follows.
  const [applied, setApplied] = useState<HatPlan>();
  const plan = part.state === "offered" && applied ? applied : part;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const attempt = useRef<string | undefined>(undefined);
  if (plan.state === "closed")
    return (
      <View style={s.card}>
        <Text style={s.detail}>{t("chPlanClosed")}</Text>
      </View>
    );
  const save = async () => {
    if (busy || !client) return;
    setBusy(true);
    setProblem("");
    attempt.current ??= randomUUID();
    try {
      setApplied((await client.call("hats.accept", { message: messageId, plan: plan.plan_id }, attempt.current)).part);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    attempt.current = undefined;
    setBusy(false);
  };
  return (
    <View style={s.card}>
      <View style={s.head}>
        <Text style={s.where}>{t(plan.base ? "hatPlanChange" : "hatPlanNew")}</Text>
        {plan.state === "saved" ? <Text style={s.on}>{t("hatPlanSaved")}</Text> : null}
      </View>
      <View style={s.named}>
        <HatMark look={{ shape: plan.shape }} size={56} />
        <View style={s.text}>
          <Text accessibilityRole="header" style={s.name}>
            {plan.name}
          </Text>
          {plan.description ? <Text style={s.detail}>{plan.description}</Text> : null}
        </View>
      </View>
      <PlanLine icon="ListChecks" title={t("hatsHow")} words={plan.instructions} />
      {plan.skills.length ? <PlanLine icon="BookOpen" title={t("hatsSkills")} detail={plan.skills.join(", ")} /> : null}
      {plan.project ? <PlanLine icon="Folder" title={t("hatPlanProject", { project: plan.project.name })} /> : null}
      {problem ? (
        <Text accessibilityRole="alert" style={s.problem}>
          {t(plan.state === "saved" ? "hatPlanNextFailed" : "hatPlanFailed", { error: problem })}
        </Text>
      ) : null}
      {plan.state === "offered" ? (
        <View style={s.actions}>
          <Button size="sm" label={t("save")} busy={busy} disabled={busy || !client} onPress={() => void save()} />
          <Text style={s.hint}>{t("chPlanChange")}</Text>
        </View>
      ) : null}
      {plan.state === "saved" && plan.hat && client && chat ? (
        <HatNext hat={plan.hat} project={plan.project?.id} client={client} chat={chat} say={setProblem} />
      ) : null}
    </View>
  );
}

/** What to do with it now: put it on this chat's agent, or start a session with one that can wear it. */
function HatNext({
  hat,
  project,
  client,
  chat: { thread, projects, agents, openThread },
  say,
}: {
  hat: string;
  project?: string | undefined;
  client: ApxClient;
  chat: HatChat;
  say: (problem: string) => void;
}) {
  const s = usePlanStyles();
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const nameOf = (id?: string) => agents.find((a) => a.id === id)?.name ?? "";
  const places = projects.filter((p) => nameOf(p.hats) && (!project || p.id === project));
  const run = async (what: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    say("");
    await what().catch((error: unknown) => say(error instanceof Error ? error.message : String(error)));
    setBusy(false);
  };
  const start = (place: string) =>
    run(async () => {
      await letUseHat(client, place, hat);
      openThread((await client.call("threads.create", { kind: "loose", agent_id: hat, project_id: place })).id);
    });
  const here = thread.project_id && offersHats(thread, projects) ? thread.project_id : undefined;
  const wear = (place: string) =>
    run(async () => {
      await letUseHat(client, place, hat);
      await client.call("threads.hat", { thread: thread.id, hat });
    });
  const only = places.length === 1 ? places[0] : undefined;
  const variant = here ? "secondary" : "primary";
  if (!here && !places.length) return null;
  return (
    <View style={s.actions}>
      {here && thread.hat === hat ? (
        <Text style={s.hint}>{t("hatPlanWorn", { agent: nameOf(thread.agent_ids[0]) })}</Text>
      ) : here ? (
        <Button
          size="sm"
          label={t("hatPlanWear", { agent: nameOf(thread.agent_ids[0]) })}
          disabled={busy}
          onPress={() => void wear(here)}
        />
      ) : null}
      {places.length ? (
        <Button
          size="sm"
          variant={variant}
          label={only ? t("hatPlanSession", { agent: nameOf(only.hats) }) : t("hatPlanSessionWith")}
          disabled={busy}
          onPress={() => (only ? void start(only.id) : setPicking(true))}
        />
      ) : null}
      {picking ? (
        <OptionSheet
          title={t("hatPlanSessionWith")}
          options={places.map((p) => ({ value: p.id, label: nameOf(p.hats), sub: p.name }))}
          onPick={(place) => void start(place)}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </View>
  );
}
