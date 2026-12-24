import type { HatsPreview } from "@apx/protocol";
import { AgentAvatar, Button, Dialog, Icons, Menu, ProjectTile } from "@apx/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { HatMark } from "../common/Hats.tsx";
import { client } from "../data/client.ts";
import { blobOf, projectInitial, projectTone } from "../data/identity.ts";
import { notify } from "../data/notices.ts";
import { useData } from "../data/state.ts";
import { useLanguage, useT } from "../i18n/index.ts";
import type { Switch } from "./OneAgentNotice.tsx";

const FIRST = 4;
const HATS = 5;
const NAMES = 4;

type Picks = Readonly<Record<string, string | undefined>>;
/** The one the owner picked while it is still in the project, else the one proposed. */
const staysIn = (p: HatsPreview, picks: Picks): HatsPreview["agent"] =>
  p.agents.find((a) => a.id === picks[p.project]) ?? p.agent;

/** The main agent of each project, what happens with the rest, and the start. It is answered, not closed. */
export function AskOneAgent({
  due,
  failed,
  onStarted,
}: {
  due: string[];
  failed: Switch["error"];
  onStarted(s: Switch): void;
}) {
  const t = useT();
  const lang = useLanguage();
  const agents = useData((s) => s.agents);
  const [seen, setSeen] = useState<HatsPreview[]>();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  const [error, setError] = useState<"start">();
  // Who the owner picked in each project: shown at once, and kept when the list is read again.
  const [picks, setPicks] = useState<Picks>({});
  const picked = useRef(picks);
  const setPick = (project: string, agent: string | undefined) => {
    picked.current = { ...picked.current, [project]: agent };
    setPicks(picked.current);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` asks for a fresh reading
  useEffect(() => {
    let live = true;
    const read = async () => {
      const { projects } = await client.call("projects.hats_all", {});
      const list = projects.filter((p) => p.agent && due.includes(p.project));
      return Promise.all(
        list.map((p) => {
          const agent = staysIn(p, picked.current)?.id;
          if (!agent || agent === p.agent?.id) return p;
          return client.call("projects.hats_preview", { project: p.project, agent }).catch(() => p);
        }),
      );
    };
    read().then(
      (list) => live && setSeen(list),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [due, again]);
  if (!seen?.length) return null;

  const pick = async (project: string, agent: string) => {
    const before = picked.current[project];
    setPick(project, agent);
    // An answer for one they changed again since is not theirs any more.
    const still = () => picked.current[project] === agent;
    try {
      const p = await client.call("projects.hats_preview", { project, agent });
      if (still()) setSeen((s) => s?.map((x) => (x.project === project ? p : x)));
    } catch (e) {
      if (!still()) return;
      setPick(project, before);
      notify(e instanceof Error ? e.message : String(e), "error");
      setAgain((n) => n + 1);
    }
  };
  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      onStarted(
        await client.call("projects.hats_start", {
          id: crypto.randomUUID(),
          projects: seen.flatMap((p) => {
            const agent = staysIn(p, picks)?.id;
            return agent ? [{ project: p.project, agent }] : [];
          }),
        }),
      );
    } catch {
      setError("start");
      setAgain((n) => n + 1);
      setBusy(false);
    }
  };

  const names = (list: string[]) => {
    const once = [...new Set(list)];
    const over = once.length - NAMES;
    const shown = over > 1 ? [...once.slice(0, NAMES), t("oneagent.names.more", { n: over })] : once;
    return new Intl.ListFormat(lang).format(shown);
  };
  const toRead = seen.reduce((n, p) => n + p.chats_read_only, 0);
  const answers = seen.flatMap((p) => p.answers.map((a) => a.name));
  const limits = seen.flatMap((p) => p.limits.map((l) => agents[l.hat]?.name ?? ""));
  const asks = seen.flatMap((p) => p.routines.filter((r) => r.asks_more).map((r) => r.name));
  const facts: Array<[string, ReactNode, string]> = [
    ["goes", <Icons.Check key="i" size={16} />, t("oneagent.goes")],
    ...(toRead
      ? [
          [
            "chats",
            <Icons.MessageSquare key="i" size={16} />,
            t(toRead === 1 ? "oneagent.chats.one" : "oneagent.chats", { n: toRead }),
          ] as const,
        ]
      : []),
    ...(answers.length
      ? [["answers", <Icons.Users key="i" size={16} />, t("oneagent.answers", { names: names(answers) })] as const]
      : []),
    ...(limits.length
      ? [["limits", <Icons.Shield key="i" size={16} />, t("oneagent.limits", { names: names(limits) })] as const]
      : []),
    ...(asks.length
      ? [["asks", <Icons.Bell key="i" size={16} />, t("oneagent.asks", { names: names(asks) })] as const]
      : []),
    ["words", <Icons.Eraser key="i" size={16} />, t("oneagent.words")],
  ].map(([k, i, s]) => [k as string, i, s as string]);
  const more = seen.length - FIRST;
  const problem = error ?? failed;
  return (
    <Dialog
      open
      required
      size="lg"
      title={t("oneagent.title")}
      description={t("oneagent.lead")}
      footer={
        <>
          <span className="oneask__note">{t("oneagent.note")}</span>
          <Button loading={busy} onClick={() => void start()}>
            {t("oneagent.start")}
          </Button>
        </>
      }
    >
      <div className="oneask">
        {problem && (
          <p role="alert" className="oneask__alert">
            {t(`oneagent.error.${problem}`)}
          </p>
        )}
        <ul className="oneask__list">
          {(all || more < 1 ? seen : seen.slice(0, FIRST)).map((p) => (
            <li key={p.project}>
              <StaysRow seen={p} stays={staysIn(p, picks)} disabled={busy} onPick={(id) => void pick(p.project, id)} />
            </li>
          ))}
        </ul>
        {!all && more > 0 && (
          <Button variant="ghost" size="sm" trailingIcon={<Icons.ChevronDown size={14} />} onClick={() => setAll(true)}>
            {more === 1 ? t("oneagent.more.one") : t("oneagent.more", { n: more })}
          </Button>
        )}
        <ul className="oneask__facts">
          {facts.map(([key, icon, text]) => (
            <li key={key}>
              {icon}
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}

/** A project's agent with the hats it will have; pressing it picks another of its agents. */
function StaysRow({
  seen: p,
  stays,
  disabled,
  onPick,
}: {
  seen: HatsPreview;
  stays: HatsPreview["agent"];
  disabled: boolean;
  onPick(id: string): void;
}) {
  const t = useT();
  const agents = useData((s) => s.agents);
  if (!stays) return null;
  const over = p.hats.length - HATS;
  return (
    <Menu
      trigger={
        <Button
          variant="ghost"
          className="oneask__row"
          disabled={disabled}
          aria-label={t("oneagent.row", { agent: stays.name, project: p.project_name })}
          leadingIcon={<AgentAvatar name={stays.name} blob={blobOf(agents[stays.id])} size={44} />}
          trailingIcon={
            <span className="oneask__hats" aria-hidden="true">
              {p.hats.slice(0, HATS).map((h) => h.look && <HatMark key={h.id} look={h.look} size={24} />)}
              {over > 0 && <span>+{over}</span>}
            </span>
          }
        >
          <span className="oneask__who">
            <b>
              {stays.name}
              <Icons.ChevronDown size={15} className="oneask__change" />
            </b>
            <span>
              <ProjectTile tone={projectTone(p.project)} initial={projectInitial(p.project_name)} size={18} />
              {p.project_name}
            </span>
          </span>
        </Button>
      }
      items={[
        { type: "label", label: t("oneagent.who", { project: p.project_name }) },
        ...p.agents.map((a) => {
          const agent = agents[a.id];
          const what = agent?.orchestrator ? t("oneagent.head") : agent?.role;
          return {
            label: a.name,
            ...(what ? { description: what } : {}),
            icon: <AgentAvatar name={a.name} blob={blobOf(agent)} size={24} />,
            checked: a.id === stays.id,
            onSelect: () => a.id !== stays.id && onPick(a.id),
          };
        }),
      ]}
    />
  );
}
