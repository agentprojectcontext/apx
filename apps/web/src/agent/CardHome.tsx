import type { Agent } from "@apx/protocol";
import { hatName, hatsOf } from "@apx/protocol/hat-place";
import { Button, Icons, PickRow } from "@apx/ui";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import { shortWhen } from "../common/format.ts";
import { HatMark } from "../common/Hats.tsx";
import { useChannels } from "../data/channels.ts";
import { PROFILE_KEY } from "../data/engines.ts";
import { choiceLabel, useModels } from "../data/models.ts";
import { activeProfileName, loadProfiles, useProfiles } from "../data/profiles.ts";
import { useRoutines } from "../data/routines.ts";
import { useData } from "../data/state.ts";
import { useTasks } from "../data/tasks.ts";
import { agentGuide } from "../data/team.ts";
import { PickHats } from "../hats/PickHats.tsx";
import { useHats } from "../hats/store.ts";
import { type MessageKey, useLanguage, useT } from "../i18n/index.ts";
import { startChat } from "../inbox/NewChatMenu.tsx";
import { CallButton, MoveAgentDialog } from "../lazy.ts";
import { DeleteAgentDialog } from "../project/team/AgentDialogs.tsx";
import { type CardPage, go } from "../shell/nav.ts";
import { AgentFigure } from "./AgentFigure.tsx";
import { OneAgentPast } from "./OneAgentPast.tsx";
import type { AgentDraft } from "./useAgentDraft.ts";
import { type AgentRole, answers, hatNow } from "./who.ts";

type Props = {
  agent: Agent;
  role: AgentRole;
  d: AgentDraft;
  /** How many things it may do when it answers other people. */
  serves: number | undefined;
  open(page: CardPage): void;
};

function Row({ title, value, onClick }: { title: string; value?: ReactNode; onClick(): void }) {
  return (
    <PickRow
      title={title}
      trailing={
        <span className="acard__value">
          {value != null && value !== "" && <span>{value}</span>}
          <Icons.ChevronRight size={14} />
        </span>
      }
      onClick={onClick}
    />
  );
}

function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="acard__group" aria-label={title}>
      <header>
        <h3>{title}</h3>
        {action}
      </header>
      <div className="acard__rows">{children}</div>
    </section>
  );
}

/** The card itself: its face with the hat it has on, what it is asked most, and every setting a row away. */
export function CardHome({ agent, role, d, serves, open }: Props) {
  const t = useT();
  const { draft } = d;
  const project = useData((s) => s.projects.find((p) => p.id === agent.project_id));
  const worn = useData((s) => s.former[hatNow(agent.id, s.threads) ?? ""]);
  const accounts = answers(
    agent,
    useChannels((s) => s.channels),
  );
  const isSuper = role === "super";
  const where =
    role === "project" && project
      ? t("card.works", { project: project.name })
      : t(`card.${role === "project" ? "free" : role}`);
  const name = draft?.name.trim() || agent.name;

  return (
    <div className="acard__home">
      <header className="acard__head">
        <AgentFigure agent={agent} blob={draft?.blob} size={104} animated />
        <div>
          <h2>{name}</h2>
          <p>{worn ? t("card.wearing", { where, hat: hatName(worn) }) : where}</p>
        </div>
      </header>
      <div className="acard__actions">
        <Button
          size="sm"
          leadingIcon={<Icons.MessageCircle size={14} />}
          onClick={() => (isSuper ? go.thread("home") : startChat(agent, agent.project_id))}
        >
          {t("card.chat")}
        </Button>
        <Suspense fallback={null}>
          <CallButton agent={agent} labeled />
        </Suspense>
        <Button size="sm" variant="secondary" onClick={() => open("photo")}>
          {t("card.photo")}
        </Button>
      </div>
      {role === "channel" && (
        <Group title={t("card.others")}>
          <Row title={t("card.page.others")} value={serves || undefined} onClick={() => open("others")} />
          <Channels accounts={accounts} />
        </Group>
      )}
      {role === "project" && project && <CardHats project={project} worn={worn?.id} />}
      {Boolean(draft?.prompt.trim()) && (
        <p className="acard__own">
          <span>{t("card.own.note")}</span>
          <Button size="sm" variant="secondary" onClick={() => open("own")}>
            {t("card.own.open")}
          </Button>
        </p>
      )}
      <Group title={t("card.who")}>
        <Row title={t("card.page.name")} value={name} onClick={() => open("name")} />
        {role === "channel" ? (
          <Manner agent={agent.id} onClick={() => open("personality")} />
        ) : (
          <Personality draft={d} onClick={() => open("personality")} />
        )}
        {isSuper && <Row title={t("card.voice")} onClick={() => go.config("voices")} />}
      </Group>
      {(role === "project" || role === "super") && (
        <Group title={t("card.where")}>
          {project && (
            <>
              <Row title={t("card.project")} value={project.name} onClick={() => go.project(project.id, "overview")} />
              <Row
                title={t("card.knows", { project: project.name })}
                onClick={() => go.project(project.id, "memory")}
              />
            </>
          )}
          {isSuper && <Row title={t("card.knowsYou")} onClick={() => go.config("account")} />}
          <Channels accounts={accounts} />
        </Group>
      )}
      <HowItWorks agent={agent} isSuper={isSuper} open={open} />
      <DayToDay agent={agent} open={open} />
      <More agent={agent} role={role} d={d} serves={serves} open={open} />
    </div>
  );
}

function Channels({ accounts }: { accounts: ReturnType<typeof answers> }) {
  const t = useT();
  const [one] = accounts;
  return (
    <Row
      title={t("card.channels")}
      value={accounts.length ? accounts.map((c) => c.label).join(", ") : t("card.noChannels")}
      onClick={() => (one && accounts.length === 1 ? go.channel(one.id) : go.view("channels"))}
    />
  );
}

function Personality({ draft: d, onClick }: { draft: AgentDraft; onClick(): void }) {
  const t = useT();
  return (
    <Row title={t("card.page.personality")} value={d.draft?.personality.trim() || t("card.none")} onClick={onClick} />
  );
}

/** The words an agent made for people has with them, as its accounts show them. */
function Manner({ agent, onClick }: { agent: string; onClick(): void }) {
  const t = useT();
  const [words, setWords] = useState<string>();
  useEffect(() => {
    let live = true;
    void agentGuide(agent).then((text) => live && setWords(text));
    return () => {
      live = false;
    };
  }, [agent]);
  const first = words?.trim().split("\n")[0];
  return (
    <Row
      title={t("card.page.personality")}
      value={words === undefined ? undefined : first || t("card.none")}
      onClick={onClick}
    />
  );
}

/** The hats a project's agent can put on: which ones, and how each works a click away. */
function CardHats({ project, worn }: { project: { id: string; name: string }; worn: string | undefined }) {
  const t = useT();
  const former = useData((s) => s.former);
  const place = useHats().projects.find((p) => p.id === project.id);
  const [choosing, setChoosing] = useState(false);
  // A project with a team has none until it works with one agent.
  if (!place) return null;
  const hats = hatsOf(Object.values(former), project.id);
  return (
    <section className="acard__group" aria-label={t("card.hats")}>
      <header>
        <h3>{t("card.hats")}</h3>
        <Button size="sm" variant="ghost" onClick={() => setChoosing(true)}>
          {t("card.hats.choose")}
        </Button>
      </header>
      {hats.length ? (
        <div className="acard__hats">
          {hats.map((h) => (
            // ui: a tile with the hat's own drawing; the kit has no such control.
            <button
              key={h.id}
              type="button"
              className={h.id === worn ? "acard__hat is-on" : "acard__hat"}
              aria-label={t("card.hats.see", { name: hatName(h) })}
              onClick={() => go.hats(h.id)}
            >
              {h.look && <HatMark look={h.look} size={48} />}
              <span>{hatName(h)}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="acard__note">{t("card.hats.none")}</p>
      )}
      {choosing && <PickHats project={project} onClose={() => setChoosing(false)} />}
    </section>
  );
}

function HowItWorks({ agent, isSuper, open }: { agent: Agent; isSuper: boolean; open(page: CardPage): void }) {
  const t = useT();
  const catalog = useModels((s) => s.catalog);
  const config = useModels((s) => s.config);
  const choice = agent.model_choice;
  return (
    <Group title={t("card.how")}>
      <Row
        title={t("card.page.model")}
        value={choice ? choiceLabel(choice, catalog, config) : t("card.modelUsual")}
        onClick={() => open("model")}
      />
      {/* One made for people has no tools of the owner's, whatever its settings say (DECISIONS.md#d-338). */}
      {!agent.serving && (
        <Row
          title={t("card.page.autonomy")}
          value={agent.autonomy ? t(`team.autonomy.${agent.autonomy}`) : agent.project_id && t("agentedit.fromProject")}
          onClick={() => open("autonomy")}
        />
      )}
      {isSuper && <ProfileRow onClick={() => open("profile")} />}
      {isSuper && <Row title={t("card.page.reach")} onClick={() => open("reach")} />}
    </Group>
  );
}

function ProfileRow({ onClick }: { onClick(): void }) {
  const t = useT();
  const lang = useLanguage();
  const profile = useProfiles((s) => activeProfileName(s, lang));
  useEffect(() => {
    void loadProfiles({ quiet: true });
  }, []);
  // Undefined while it is not read yet; null with none on.
  return <Row title={t("card.page.profile")} value={profile === null ? t("prof.none") : profile} onClick={onClick} />;
}

function DayToDay({ agent, open }: { agent: Agent; open(page: CardPage): void }) {
  const t = useT();
  const count = (key: "card.on" | "card.tasks.open", n: number) =>
    n ? t(n === 1 ? (`${key}.one` as MessageKey) : key, { n }) : undefined;
  const routines = useRoutines((s) => s.routines).filter(
    (r) => r.agent_id === agent.id && r.enabled && r.action !== "relay",
  ).length;
  const tasks = Object.values(useTasks((s) => s.tasks)).filter(
    (x) => x.state === "open" && x.assignee === agent.id,
  ).length;
  const last = useData((s) => {
    let at: string | undefined;
    for (const th of Object.values(s.threads))
      if (th.agent_ids.includes(agent.id) && !th.parent_id && (!at || th.updated_at > at)) at = th.updated_at;
    return at;
  });
  const at = (tab: "tasks" | "chats") =>
    agent.project_id ? go.project(agent.project_id, tab) : tab === "tasks" ? go.view("tasks") : go.inbox();
  return (
    <Group title={t("card.day")}>
      <Row title={t("card.page.routines")} value={count("card.on", routines)} onClick={() => open("routines")} />
      <Row title={t("card.tasks")} value={count("card.tasks.open", tasks)} onClick={() => at("tasks")} />
      <Row
        title={t("card.chats")}
        value={last && t("card.chats.last", { when: shortWhen(last) })}
        onClick={() => at("chats")}
      />
      <Row title={t("card.page.activity")} onClick={() => open("activity")} />
    </Group>
  );
}

function More({ agent, role, d, serves, open }: Props) {
  const t = useT();
  const { draft } = d;
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const one = useData((s) => s.projects.find((p) => p.id === agent.project_id)?.hats === agent.id);
  const isSuper = role === "super";
  const file = agent.source === "apc" && agent.slug ? `.apx/agents/${agent.slug}.md` : undefined;
  const names = new Set((d.catalog ?? []).flatMap((x) => [x.name, ...(x.group ?? [])]));
  // Only what APX knows counts; names another app wrote restrict nothing.
  const tools = draft?.tools.filter((x) => names.has(x) || x.toLowerCase().startsWith("mcp_")).length;
  const rules = Object.keys(draft?.rules ?? {}).length;
  const team = role === "project" && !one;
  return (
    <details className="acard__more">
      <summary>
        {t("card.more")}
        <Icons.ChevronDown size={14} />
      </summary>
      <div className="acard__rows">
        {!isSuper && !agent.serving && (
          <Row title={t("card.page.role")} value={agent.role} onClick={() => open("role")} />
        )}
        {/* What a team's agent is told is what will be its hat: until its project changes, it is written here. */}
        {(team || role === "free") && !draft?.prompt.trim() && (
          <Row title={t("card.page.own")} onClick={() => open("own")} />
        )}
        {!agent.serving && (
          <>
            <Row title={t("card.page.tools")} value={tools || t("agentedit.all")} onClick={() => open("tools")} />
            <Row
              title={t("card.page.skills")}
              value={draft?.skills.length || t("agentedit.all")}
              onClick={() => open("skills")}
            />
            <Row
              title={t("card.page.rules")}
              value={rules ? t("agentedit.ownRules", { count: rules }) : undefined}
              onClick={() => open("rules")}
            />
            <Row title={t("card.page.granted")} value={d.mine.length || undefined} onClick={() => open("granted")} />
            <Row
              title={t("card.page.browser")}
              value={t(PROFILE_KEY[agent.browser_profile])}
              onClick={() => open("browser")}
            />
            <Row title={t("card.page.computer")} onClick={() => open("computer")} />
          </>
        )}
        {role !== "channel" && (
          <Row title={t("card.page.others")} value={serves || undefined} onClick={() => open("others")} />
        )}
        {file && (
          <div className="acard__fact">
            <span>{t("card.file")}</span>
            <code>{file}</code>
          </div>
        )}
        {file && <Row title={t("card.move")} onClick={() => setMoving(true)} />}
        {one && agent.project_id && <OneAgentPast agent={agent} project={agent.project_id} />}
        {!isSuper && !one && <Row title={t("card.delete")} onClick={() => setDeleting(true)} />}
      </div>
      {moving && (
        <Suspense fallback={null}>
          <MoveAgentDialog agent={agent} onClose={() => setMoving(false)} />
        </Suspense>
      )}
      {deleting && <DeleteAgentDialog agent={agent} onClose={() => setDeleting(false)} />}
    </details>
  );
}
