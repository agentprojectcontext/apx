import "../../styles/chat-cards.css";
import "./channel-plan.css";
import type { HatPlan } from "@apx/protocol";
import { secureRequestKey } from "@apx/protocol/client";
import { BASE_PROJECT_ID, offersHats } from "@apx/protocol/hat-place";
import { Badge, Button, IconButton, Icons, Menu, type MenuEntry } from "@apx/ui";
import { useRef, useState } from "react";
import { HatMark } from "../../common/Hats.tsx";
import { acceptHat, baseSessionWith, sessionWith, wearHere } from "../../data/hatPlan.ts";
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
  if (part.state === "saved") return <Saved part={part} threadId={threadId} />;
  const uses = (part.projects ?? (part.project ? [part.project] : [])).map((p) => p.name);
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
      {uses.length > 0 && (
        <Line
          icon={<Icons.Folder size={16} />}
          title={t(uses.length === 1 ? "hatPlan.project" : "hatPlan.projects", { project: uses.join(", ") })}
        />
      )}
      {problem && (
        <p className="inputcard__reason" role="alert">
          {t("hatPlan.failed", { error: problem })}
        </p>
      )}
      <div className="chplan__actions">
        <Button size="sm" loading={busy} onClick={() => void save()}>
          {t("hatPlan.save")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={change}>
          {t("chPlan.change")}
        </Button>
      </div>
    </div>
  );
}

/** Once saved, one line: what it is, that it is there, and what to do with it in a menu. */
function Saved({ part, threadId }: { part: HatPlan; threadId: string }) {
  const t = useT();
  const hat = part.hat ?? "";
  const thread = useData((s) => s.threads[threadId]);
  const projects = useData((s) => s.projects);
  const agents = useData((s) => s.agents);
  const base = useData((s) => s.base.name);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const nameOf = (id?: string) => (id ? (agents[id]?.name ?? "") : "");
  const only = part.projects ?? (part.project && [part.project]);
  const places = projects.filter((p) => p.hats && agents[p.hats] && (!only || only.some((x) => x.id === p.id)));
  const run = async (what: () => Promise<string | undefined>) => {
    setBusy(true);
    setProblem("");
    const why = await what();
    setBusy(false);
    if (why) setProblem(why);
  };
  const wearer = agents[thread?.agent_ids[0] ?? ""];
  const inBase = !only || only.some((x) => x.id === BASE_PROJECT_ID);
  const here = thread && offersHats(thread, projects, wearer) && (inBase || !!thread.project_id) ? thread : undefined;
  // Outside projects any agent may wear it: the one of this chat, or the super-agent from a project's.
  const free = here && !here.project_id ? wearer : Object.values(agents).find((a) => a.kind === "secretary");
  const worn = here?.hat === hat;
  const items: MenuEntry[] = [
    { label: t("hatPlan.open"), icon: <Icons.Eye size={14} />, onSelect: () => go.hats(hat) },
    ...(here && !worn
      ? [
          {
            label: t("hatPlan.wear", { agent: nameOf(thread?.agent_ids[0]) }),
            icon: <Icons.Check size={14} />,
            onSelect: () => void run(() => wearHere(threadId, here.project_id, hat)),
          },
        ]
      : []),
    ...(inBase && free
      ? [
          {
            label: t("hatPlan.session", { agent: free.name }),
            description: base,
            icon: <Icons.MessageCircle size={14} />,
            onSelect: () => void run(() => baseSessionWith(free.id, hat, secureRequestKey(), go.inboxThread)),
          },
        ]
      : []),
    ...places.map((p) => ({
      label: t("hatPlan.session", { agent: nameOf(p.hats) }),
      description: p.name,
      icon: <Icons.MessageCircle size={14} />,
      onSelect: () => void run(() => sessionWith(p.id, hat, secureRequestKey(), go.inboxThread)),
    })),
  ];
  return (
    <div className="inputcard chplan chplan--saved">
      <div className="chplan__hat">
        <HatMark look={{ shape: part.shape }} size={32} />
        <span className="chplan__text">
          <h3 className="chplan__what">{part.name}</h3>
          <span className="chplan__detail">
            {worn
              ? t("hatPlan.worn", { agent: nameOf(thread?.agent_ids[0]) })
              : part.projects
                ? part.projects.map((p) => p.name).join(", ")
                : part.description}
          </span>
        </span>
        <Badge tone="brand" dot>
          {t(part.base ? "hatPlan.updated" : "hatPlan.saved")}
        </Badge>
        <Menu
          align="end"
          items={items}
          trigger={
            <IconButton
              size="sm"
              shape="circle"
              disabled={busy}
              label={t("hatPlan.more", { name: part.name })}
              icon={<Icons.Ellipsis size={14} />}
            />
          }
        />
      </div>
      {problem && (
        <p className="inputcard__reason" role="alert">
          {t("hatPlan.nextFailed", { error: problem })}
        </p>
      )}
    </div>
  );
}
