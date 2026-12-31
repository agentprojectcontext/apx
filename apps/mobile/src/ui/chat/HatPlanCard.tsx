import { randomUUID } from "expo-crypto";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Agent, Thread } from "../../hooks/useWorkspace";
import { t } from "../../i18n";
import { type ApxClient, BASE_PROJECT_ID, letUseHat, type Message, offersHats } from "../../protocol";
import { AgentAvatar, Button, HatMark } from "../kit";
import { OptionSheet } from "../OptionSheet";
import { PlanLine, usePlanStyles } from "./PlanLine";

/** The pick that puts it on this chat, among the projects a session can start in. */
const WEAR = "here";
const HOME = "home-session";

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
  if (plan.state === "saved") return <SavedHat plan={plan} client={client} chat={chat} />;
  const uses = (plan.projects ?? (plan.project ? [plan.project] : [])).map((p) => p.name);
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
      {uses.length ? (
        <PlanLine
          icon="Folder"
          title={t(uses.length === 1 ? "hatPlanProject" : "hatPlanProjects", { project: uses.join(", ") })}
        />
      ) : null}
      {problem ? (
        <Text accessibilityRole="alert" style={s.problem}>
          {t("hatPlanFailed", { error: problem })}
        </Text>
      ) : null}
      <View style={s.actions}>
        <Button size="sm" label={t("save")} busy={busy} disabled={busy || !client} onPress={() => void save()} />
        <Text style={s.hint}>{t("chPlanChange")}</Text>
      </View>
    </View>
  );
}

/** Once saved, one line: what it is and that it is there. A press offers what to do with it. */
function SavedHat({
  plan,
  client,
  chat,
}: {
  plan: HatPlan;
  client?: ApxClient | undefined;
  chat?: HatChat | undefined;
}) {
  const s = usePlanStyles();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [picking, setPicking] = useState(false);
  const { thread, projects = [], agents = [] } = chat ?? {};
  const hat = plan.hat ?? "";
  const nameOf = (id?: string) => agents.find((a) => a.id === id)?.name ?? "";
  const only = plan.projects ?? (plan.project && [plan.project]);
  const places = projects.filter((p) => nameOf(p.hats) && (!only || only.some((x) => x.id === p.id)));
  const answers = agents.find((a) => a.id === thread?.agent_ids[0]);
  const inBase = !only || only.some((x) => x.id === BASE_PROJECT_ID);
  const here = thread && offersHats(thread, projects, answers) && (inBase || !!thread.project_id) ? thread : undefined;
  // Outside projects any agent may wear it: the one of this chat, or the super-agent from a project's.
  const free = here && !here.project_id ? answers : agents.find((a) => a.kind === "secretary");
  const worn = here?.hat === hat;
  const wearer = nameOf(thread?.agent_ids[0]);
  const pick = async (place: string) => {
    if (busy || !client || !chat) return;
    setBusy(true);
    setProblem("");
    try {
      if (place === WEAR && here) {
        await letUseHat(client, here.project_id, hat);
        await client.call("threads.hat", { thread: chat.thread.id, hat });
      } else if (place === HOME) {
        if (!free) return;
        await letUseHat(client, undefined, hat);
        const made = await client.call("threads.create", { kind: "loose", agent_id: free.id });
        await client.call("threads.hat", { thread: made.id, hat });
        chat.openThread(made.id);
      } else {
        await letUseHat(client, place, hat);
        const made = await client.call("threads.create", { kind: "loose", agent_id: hat, project_id: place });
        chat.openThread(made.id);
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };
  const face = (a: Agent | undefined) =>
    a ? <AgentAvatar id={a.id} name={a.name} blob={a.blob} size={28} hat={{ shape: plan.shape }} /> : null;
  const options = [
    ...(here && !worn
      ? [
          {
            value: WEAR,
            label: t("hatPlanWear", { agent: wearer }),
            leading: <HatMark look={{ shape: plan.shape }} size={24} />,
          },
        ]
      : []),
    ...(inBase && free
      ? [
          {
            value: HOME,
            label: t("hatPlanSession", { agent: free.name }),
            sub: t("defaultProject"),
            leading: face(free),
          },
        ]
      : []),
    ...places.map((p) => ({
      value: p.id,
      label: t("hatPlanSession", { agent: nameOf(p.hats) }),
      sub: p.name,
      leading: face(agents.find((a) => a.id === p.hats)),
    })),
  ];
  return (
    <View style={[s.card, s.small]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("hatPlanMore", { name: plan.name })}
        disabled={!options.length || !client || busy}
        onPress={() => setPicking(true)}
        style={s.named}
      >
        <HatMark look={{ shape: plan.shape }} size={32} />
        <View style={s.text}>
          <Text numberOfLines={1} style={s.what}>
            {plan.name}
          </Text>
          {worn || plan.description ? (
            <Text numberOfLines={1} style={s.detail}>
              {worn ? t("hatPlanWorn", { agent: wearer }) : plan.description}
            </Text>
          ) : null}
        </View>
        <Text style={s.on}>{t(plan.base ? "hatPlanUpdated" : "hatPlanSaved")}</Text>
      </Pressable>
      {problem ? (
        <Text accessibilityRole="alert" style={s.problem}>
          {t("hatPlanNextFailed", { error: problem })}
        </Text>
      ) : null}
      {picking ? (
        <OptionSheet
          title={plan.name}
          options={options}
          onPick={(place) => void pick(place)}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </View>
  );
}
