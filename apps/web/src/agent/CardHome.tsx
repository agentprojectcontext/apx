import type { Agent, Autonomy } from "@apx/protocol";
import { hatName, hatsOf } from "@apx/protocol/hat-place";
import { Button, Icons, Input, PickRow, SettingRow } from "@apx/ui";
import { type ReactNode, Suspense, useEffect, useId, useState } from "react";
import { shortWhen } from "../common/format.ts";
import { HatMark } from "../common/Hats.tsx";
import { AgentFallbacks, AgentModelPicker } from "../config/models/AgentModelPicker.tsx";
import { useChannels } from "../data/channels.ts";
import { PROFILE_KEY } from "../data/engines.ts";
import { DEFAULT_PID, realProjectId } from "../data/identity.ts";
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
import { PhotoPage, RolePage } from "../project/team/editor/IdentityPages.tsx";
import { AutonomyPage, BrowserPage } from "../project/team/editor/RulesPages.tsx";
import { type CardPage, go } from "../shell/nav.ts";
import { AgentFigure } from "./AgentFigure.tsx";
import { tasksOf, useAgentChats } from "./AgentWork.tsx";
import { OneAgentPast } from "./OneAgentPast.tsx";
import { PersonalityPage } from "./PersonalityPage.tsx";
import type { AgentDraft } from "./useAgentDraft.ts";
import { type AgentRole, answers, hatNow } from "./who.ts";

type Props = {
  agent: Agent;
  role: AgentRole;
  d: AgentDraft;
  /** How many things it may do when it answers other people. */
  serves: number | undefined;
  open(page: CardPage): void;
  /** The setting of the card itself it was opened for. */
  unfolded?: CardPage | undefined;
  projectAutonomy: Autonomy;
};

/** What is changed right in the card, under its own row: everything short enough to read at a glance. */
const IN_CARD = ["name", "photo", "personality", "role", "model", "autonomy", "browser"] as const;
export const inCard = (page: CardPage): page is (typeof IN_CARD)[number] =>
  (IN_CARD as readonly CardPage[]).includes(page);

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

/** A row that opens under itself, so changing it never leaves the card. */
function Fold({
  title,
  value,
  unfolded = false,
  children,
}: {
  title: string;
  value?: ReactNode;
  unfolded?: boolean | undefined;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(unfolded);
  return (
    <div className={open ? "acard__fold is-open" : "acard__fold"}>
      <PickRow
        title={title}
        expands={{ open, id }}
        trailing={
          <span className="acard__value">
            {!open && value != null && value !== "" && <span>{value}</span>}
            <Icons.ChevronDown size={14} />
          </span>
        }
        onClick={() => setOpen(!open)}
      />
      {open && (
        <div id={id} className="acard__foldbody">
          {children}
        </div>
      )}
    </div>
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
export function CardHome(props: Props) {
  const { agent, role, d, serves, open, unfolded } = props;
  const t = useT();
  const { draft } = d;
  const project = useData((s) => s.projects.find((p) => p.id === agent.project_id));
  const worn = useData((s) => s.former[hatNow(agent.id, s.threads) ?? ""]);
  const accounts = answers(
    agent,
    useChannels((s) => s.channels),
  );
  const isSuper = role === "super";
  const base = useData((s) => s.base.name);
  const [photo, setPhoto] = useState(unfolded === "photo");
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
        <Button size="sm" variant="secondary" aria-expanded={photo} onClick={() => setPhoto(!photo)}>
          {t("card.photo")}
        </Button>
      </div>
      {photo && draft && <PhotoPage agent={agent} draft={draft} edit={d.edit} />}
      {role === "channel" && (
        <Group title={t("card.others")}>
          <Row title={t("card.page.others")} value={serves || undefined} onClick={() => open("others")} />
          <Channels accounts={accounts} />
        </Group>
      )}
      {agent.project_id ? (
        role === "project" && project && <CardHats project={project} worn={worn?.id} />
      ) : (
        <CardHats project={{ id: DEFAULT_PID, name: base }} worn={worn?.id} />
      )}
      {Boolean(draft?.prompt.trim()) && (
        <p className="acard__own">
          <span>{t("card.own.note")}</span>
          <Button size="sm" variant="secondary" onClick={() => open("own")}>
            {t("card.own.open")}
          </Button>
        </p>
      )}
      <Group title={t("card.who")}>
        <div className="acard__field">
          <span>{t("card.page.name")}</span>
          <Input
            size="sm"
            aria-label={t("card.page.name")}
            value={draft?.name ?? agent.name}
            disabled={!draft}
            autoFocus={unfolded === "name"}
            onChange={(e) => d.edit({ name: e.currentTarget.value })}
          />
        </div>
        <Personality {...props} />
        {isSuper && <Row title={t("card.voice")} onClick={() => go.config("voices")} />}
      </Group>
      {(role === "project" || role === "super") && (
        <Group title={t("card.where")}>
          {project && (
            <>
              <Row title={t("card.project")} value={project.name} onClick={() => go.project(project.id, "overview")} />
              <Row
                title={t("card.itKnows", { project: project.name })}
                onClick={() => go.project(project.id, "memory")}
              />
            </>
          )}
          {isSuper && <Row title={t("card.knowsYou")} onClick={() => go.config("account")} />}
          <Channels accounts={accounts} />
        </Group>
      )}
      <HowItWorks {...props} isSuper={isSuper} />
      <DayToDay agent={agent} open={open} />
      <More {...props} />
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

/** How it talks. One made for people has the words its accounts show, kept as they are written. */
function Personality({ agent, role, d, unfolded }: Props) {
  const t = useT();
  const channel = role === "channel";
  const [words, setWords] = useState<string>();
  useEffect(() => {
    if (!channel) return;
    let live = true;
    void agentGuide(agent.id).then((text) => live && setWords(text));
    return () => {
      live = false;
    };
  }, [agent.id, channel]);
  const text = channel ? words : d.draft?.personality;
  const first = text?.trim().split("\n")[0];
  return (
    <Fold
      title={t("card.page.personality")}
      value={text === undefined ? undefined : first || t("card.none")}
      unfolded={unfolded === "personality"}
    >
      {d.draft && <PersonalityPage agent={agent} draft={d.draft} edit={d.edit} channel={channel} onKept={setWords} />}
    </Fold>
  );
}

/** The hats an agent can put on where it works: which ones, and how each works a click away. */
function CardHats({ project, worn }: { project: { id: string; name: string }; worn: string | undefined }) {
  const t = useT();
  const former = useData((s) => s.former);
  const place = useHats().projects.find((p) => p.id === project.id);
  const [choosing, setChoosing] = useState(false);
  // A project with a team has none until it works with one agent.
  if (!place) return null;
  const hats = hatsOf(Object.values(former), realProjectId(project.id));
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

function HowItWorks({ agent, d, isSuper, open, unfolded, projectAutonomy }: Props & { isSuper: boolean }) {
  const t = useT();
  const { draft } = d;
  const autonomy = draft?.autonomy || undefined;
  return (
    <Group title={t("card.itWorks")}>
      <div className="acard__field">
        <span>{t("card.page.model")}</span>
        <AgentModelPicker agent={agent} />
      </div>
      {agent.model_choice?.model && (
        <SettingRow stacked title={t("agentedit.fallbacks")} description={t("agentedit.fallbacksHint")}>
          <AgentFallbacks agent={agent} />
        </SettingRow>
      )}
      {/* One made for people has no tools of the owner's, whatever its settings say (DECISIONS.md#d-338). */}
      {!agent.serving && (
        <Fold
          title={t("card.page.autonomy")}
          value={autonomy ? t(`team.autonomy.${autonomy}`) : agent.project_id && t("agentedit.fromProject")}
          unfolded={unfolded === "autonomy"}
        >
          {draft && (
            <AutonomyPage
              agent={agent}
              draft={draft}
              edit={d.edit}
              projectAutonomy={projectAutonomy}
              onRules={() => open("rules")}
            />
          )}
        </Fold>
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
  const tasks = tasksOf(
    useTasks((s) => s.tasks),
    agent.id,
  ).filter((x) => x.state === "open").length;
  const { chats } = useAgentChats(agent.id);
  const last = chats?.[0]?.at;
  const none = t("card.none");
  return (
    <Group title={t("card.day")}>
      <Row
        title={t("card.page.routines")}
        value={count("card.on", routines) ?? none}
        onClick={() => open("routines")}
      />
      <Row title={t("card.page.tasks")} value={count("card.tasks.open", tasks) ?? none} onClick={() => open("tasks")} />
      <Row
        title={t("card.page.chats")}
        value={chats && (last ? t("card.chats.last", { when: shortWhen(last) }) : t("card.chats.none"))}
        onClick={() => open("chats")}
      />
      <Row title={t("card.page.activity")} onClick={() => open("activity")} />
    </Group>
  );
}

function More({ agent, role, d, serves, open, unfolded, projectAutonomy }: Props) {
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
  const dialog = deleting && <DeleteAgentDialog agent={agent} onClose={() => setDeleting(false)} />;
  // There is nothing else to set on one made for people: no fold for a single thing.
  if (agent.serving)
    return (
      <div className="acard__delete">
        <Button size="sm" variant="ghost" leadingIcon={<Icons.Trash2 size={14} />} onClick={() => setDeleting(true)}>
          {t("card.delete")}
        </Button>
        {dialog}
      </div>
    );
  return (
    <details className="acard__more" open={unfolded === "role" || unfolded === "browser"}>
      <summary>
        {t("card.more")}
        <Icons.ChevronDown size={14} />
      </summary>
      <div className="acard__rows">
        {!isSuper && draft && (
          <Fold title={t("card.page.role")} value={draft.role} unfolded={unfolded === "role"}>
            <RolePage agent={agent} draft={draft} edit={d.edit} team={d.team} />
          </Fold>
        )}
        {/* What a team's agent is told is what will be its hat: until its project changes, it is written here. */}
        {(team || role === "free") && !draft?.prompt.trim() && (
          <Row title={t("card.page.own")} onClick={() => open("own")} />
        )}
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
        {draft && (
          <Fold
            title={t("card.page.browser")}
            value={t(PROFILE_KEY[draft.browser_profile])}
            unfolded={unfolded === "browser"}
          >
            <BrowserPage
              agent={agent}
              draft={draft}
              edit={d.edit}
              projectAutonomy={projectAutonomy}
              onRules={() => open("rules")}
            />
          </Fold>
        )}
        <Row title={t("card.page.computer")} onClick={() => open("computer")} />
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
        {one && agent.project_id && <OneAgentPast project={agent.project_id} />}
        {!isSuper && !one && <Row title={t("card.delete")} onClick={() => setDeleting(true)} />}
      </div>
      {moving && (
        <Suspense fallback={null}>
          <MoveAgentDialog agent={agent} onClose={() => setMoving(false)} />
        </Suspense>
      )}
      {dialog}
    </details>
  );
}
