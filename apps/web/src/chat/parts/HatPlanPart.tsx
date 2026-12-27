import "../../styles/chat-cards.css";
import "./channel-plan.css";
import type { HatPlan } from "@apx/protocol";
import { secureRequestKey } from "@apx/protocol/client";
import { offersHats } from "@apx/protocol/hat-place";
import { Badge, Button, Icons, Menu } from "@apx/ui";
import { useRef, useState } from "react";
import { HatMark } from "../../common/Hats.tsx";
import { acceptHat, sessionWith, wearHere } from "../../data/hatPlan.ts";
import { useData } from "../../data/state.ts";
import { usePack, useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";
import { Line, Words } from "./PlanLines.tsx";

type Props = { part: HatPlan; threadId: string; messageId: string };

/** A hat an agent wrote, or its change to one, whole. Only this button saves it (DECISIONS.md#d-349). */
export function HatPlanPart(props: Props) {
  return usePack("cards") ? <Plan {...props} /> : null;
}

function Plan({ part, threadId, messageId }: Props) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const attempt = useRef<string>(undefined);
  if (part.state === "closed")
    return (
      <div className="inputcard chplan chplan--closed">
        <span>{t("chPlan.closed")}</span>
      </div>
    );
  const saved = part.state === "saved";
  const save = async () => {
    setBusy(true);
    setProblem("");
    attempt.current ??= secureRequestKey();
    const why = await acceptHat(threadId, messageId, part.plan_id, attempt.current);
    attempt.current = undefined;
    setBusy(false);
    if (why) setProblem(why);
  };
  const change = () => {
    const chat = box.current?.closest(".chat") ?? document;
    chat.querySelector<HTMLElement>(".chat__composer textarea")?.focus();
  };
  return (
    <div ref={box} className="inputcard chplan">
      <div className="chplan__head">
        <span className="chplan__where">{t(part.base ? "hatPlan.change" : "hatPlan.new")}</span>
        {saved && (
          <Badge tone="brand" dot>
            {t("hatPlan.saved")}
          </Badge>
        )}
      </div>
      <div className="chplan__hat">
        <HatMark look={{ shape: part.shape }} size={56} />
        <span className="chplan__text">
          <h3 className="chplan__title">{part.name}</h3>
          {part.description && <span className="chplan__detail">{part.description}</span>}
        </span>
      </div>
      <Words icon={<Icons.ListChecks size={16} />} title={t("hatPlan.how")} text={part.instructions} />
      {part.skills.length > 0 && (
        <Line icon={<Icons.BookOpen size={16} />} title={t("hatPlan.skills")} detail={part.skills.join(", ")} />
      )}
      {part.project && (
        <Line icon={<Icons.Folder size={16} />} title={t("hatPlan.project", { project: part.project.name })} />
      )}
      {problem && (
        <p className="inputcard__reason" role="alert">
          {t(saved ? "hatPlan.nextFailed" : "hatPlan.failed", { error: problem })}
        </p>
      )}
      <div className="chplan__actions">
        {saved ? (
          <HatNext hat={part.hat ?? ""} project={part.project?.id} threadId={threadId} say={setProblem} />
        ) : (
          <>
            <Button size="sm" loading={busy} onClick={() => void save()}>
              {t("hatPlan.save")}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={change}>
              {t("chPlan.change")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** What to do with it now: put it on this chat's agent, or start a session with one that can wear it. */
function HatNext({
  hat,
  project,
  threadId,
  say,
}: {
  hat: string;
  project?: string | undefined;
  threadId: string;
  say: (problem: string) => void;
}) {
  const t = useT();
  const thread = useData((s) => s.threads[threadId]);
  const projects = useData((s) => s.projects);
  const agents = useData((s) => s.agents);
  const [busy, setBusy] = useState(false);
  const nameOf = (id?: string) => (id ? (agents[id]?.name ?? "") : "");
  const places = projects.filter((p) => p.hats && agents[p.hats] && (!project || p.id === project));
  const run = async (what: () => Promise<string | undefined>) => {
    setBusy(true);
    say("");
    const why = await what();
    setBusy(false);
    if (why) say(why);
  };
  const start = (place: string) => run(() => sessionWith(place, hat, secureRequestKey(), go.inboxThread));
  const here = thread?.project_id && offersHats(thread, projects) ? thread.project_id : undefined;
  const only = places.length === 1 ? places[0] : undefined;
  const variant = here ? "secondary" : "primary";
  return (
    <>
      {here &&
        (thread?.hat === hat ? (
          <span className="chplan__detail">{t("hatPlan.worn", { agent: nameOf(thread.agent_ids[0]) })}</span>
        ) : (
          <Button size="sm" disabled={busy} onClick={() => void run(() => wearHere(threadId, here, hat))}>
            {t("hatPlan.wear", { agent: nameOf(thread?.agent_ids[0]) })}
          </Button>
        ))}
      {only ? (
        <Button size="sm" variant={variant} disabled={busy} onClick={() => void start(only.id)}>
          {t("hatPlan.session", { agent: nameOf(only.hats) })}
        </Button>
      ) : (
        places.length > 1 && (
          <Menu
            align="start"
            items={places.map((p) => ({
              label: nameOf(p.hats),
              description: p.name,
              onSelect: () => void start(p.id),
            }))}
            trigger={
              <Button size="sm" variant={variant} disabled={busy} trailingIcon={<Icons.ChevronDown size={14} />}>
                {t("hatPlan.sessionWith")}
              </Button>
            }
          />
        )
      )}
      <Button size="sm" variant="ghost" onClick={() => go.hats(hat)}>
        {t("hatPlan.open")}
      </Button>
    </>
  );
}
