import "../styles/team.css";
import "../styles/config.css";
import "./agent-card.css";
import { type Agent, DEFAULT_AUTONOMY } from "@apx/protocol";
import { Button, EmptyState, Icons, Kbd, Skeleton } from "@apx/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Drawer } from "../common/Drawer.tsx";
import { MOD } from "../common/modKey.ts";
import { loadChannels, useChannels } from "../data/channels.ts";
import { client } from "../data/client.ts";
import { loadRoutines, routinesLoaded } from "../data/routines.ts";
import { useData } from "../data/state.ts";
import { loadTasks, tasksLoaded } from "../data/tasks.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { GrantsPage, SkillsTab, ToolsTab } from "../project/team/AgentAccess.tsx";
import { AgentActivity } from "../project/team/AgentActivity.tsx";
import { AgentRoutines } from "../project/team/AgentRoutines.tsx";
import { ComputerPage } from "../project/team/editor/ComputerPage.tsx";
import { ModelPage, NamePage, PhotoPage, RolePage } from "../project/team/editor/IdentityPages.tsx";
import { useModifierHeld } from "../project/team/editor/keys.ts";
import { ProfilePage } from "../project/team/editor/ProfilePage.tsx";
import { ReachPage } from "../project/team/editor/ReachPage.tsx";
import { AutonomyPage, BrowserPage, RulesPage } from "../project/team/editor/RulesPages.tsx";
import { OthersPage } from "../project/team/others/OthersPage.tsx";
import { type CardPage, go, useNav } from "../shell/nav.ts";
import { QuickPin } from "../shell/quickItem.tsx";
import { CardHome } from "./CardHome.tsx";
import { OwnWords } from "./OwnWords.tsx";
import { PersonalityPage } from "./PersonalityPage.tsx";
import { useAgentDraft } from "./useAgentDraft.ts";
import { agentRole } from "./who.ts";

/** The pages that say what they are for in a line. */
const LEAD: ReadonlySet<CardPage> = new Set([
  "profile",
  "reach",
  "tools",
  "skills",
  "others",
  "autonomy",
  "rules",
  "granted",
  "browser",
  "computer",
]);
/** The pages that keep each change as it is made: nothing on them waits for Save. */
const AS_THEY_GO: ReadonlySet<CardPage> = new Set(["model", "profile", "reach", "others", "routines", "activity"]);

/**
 * An agent's card, floating at the page's right wherever it is opened from: its id is enough. Who it is, its hats,
 * where it works and how, each a row that opens its own page inside.
 */
export function AgentCard() {
  const t = useT();
  const card = useNav((s) => s.card);
  const agents = useData((s) => s.agents);
  if (!card) return null;
  const agent = card.agent === "super" ? Object.values(agents).find((a) => a.kind === "secretary") : agents[card.agent];
  if (agent) return <Card key={agent.id} agent={agent} page={card.page} />;
  return (
    <Drawer label={t("agent.panel.gone")} title="" onClose={() => go.agent(null)}>
      <EmptyState variant="dashed" icon={<Icons.Bot />} title={t("agent.panel.gone")}>
        {t("agent.panel.goneBody")}
      </EmptyState>
    </Drawer>
  );
}

function Card({ agent, page }: { agent: Agent; page: CardPage | undefined }) {
  const t = useT();
  const d = useAgentDraft(agent);
  const { draft } = d;
  const [serves, setServes] = useState<number>();
  const channels = useChannels((s) => s.channels);
  const role = agentRole(agent, channels);
  const project = useData((s) => (agent.project_id ? s.projects.find((p) => p.id === agent.project_id) : s.base));
  const hints = useModifierHeld();
  const open = (to?: CardPage) => go.agent(agent.id, to);
  const close = () => go.agent(null);
  useEffect(() => {
    void loadChannels();
    if (!routinesLoaded()) void loadRoutines();
    if (!tasksLoaded()) void loadTasks();
    let live = true;
    void client
      .call("attention.tools", { agent: agent.id })
      .then((r) => live && setServes(r.tools.length))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [agent.id]);

  const body = (): ReactNode => {
    if (!page) return <CardHome agent={agent} role={role} d={d} serves={serves} open={open} />;
    if (!draft) return <Skeleton shape="block" height={240} />;
    const common = { agent, draft, edit: d.edit };
    const projectAutonomy = project?.autonomy ?? DEFAULT_AUTONOMY;
    switch (page) {
      case "name":
        return <NamePage {...common} />;
      case "photo":
        return <PhotoPage {...common} />;
      case "personality":
        return <PersonalityPage {...common} channel={role === "channel"} />;
      case "own":
        return <OwnWords agent={agent} d={d} channel={role === "channel"} onDone={() => open()} />;
      case "role":
        return <RolePage {...common} team={d.team} />;
      case "model":
        return <ModelPage agent={agent} />;
      case "profile":
        return <ProfilePage agent={agent} onClose={close} />;
      case "reach":
        return <ReachPage onClose={close} />;
      case "tools":
        return (
          <ToolsTab
            value={draft.tools}
            onChange={(tools) => d.edit({ tools })}
            catalog={d.catalog}
            draft={draft}
            projectAutonomy={projectAutonomy}
            granted={d.mine}
            onRules={() => open("rules")}
          />
        );
      case "skills":
        return <SkillsTab agent={agent} value={draft.skills} onChange={(skills) => d.edit({ skills })} />;
      case "others":
        return <OthersPage agent={agent} onCount={setServes} ownPlace={role === "channel"} />;
      case "autonomy":
        return <AutonomyPage {...common} projectAutonomy={projectAutonomy} onRules={() => open("rules")} />;
      case "rules":
        return (
          <RulesPage
            {...common}
            catalog={d.catalog}
            granted={d.mine}
            projectAutonomy={projectAutonomy}
            projectName={project?.name ?? ""}
            onAutonomy={() => open("autonomy")}
          />
        );
      case "granted":
        return <GrantsPage agent={agent} grants={d.grants} changes={d.grantChanges} onChange={d.changeGrant} />;
      case "browser":
        return <BrowserPage {...common} projectAutonomy={projectAutonomy} onRules={() => open("rules")} />;
      case "computer":
        return <ComputerPage agent={agent} grants={d.grants} onChanged={d.loadGrants} />;
      case "routines":
        return <AgentRoutines agent={agent} />;
      case "activity":
        return <AgentActivity agent={agent} />;
    }
  };
  // What is not saved yet is told on every page: leaving one for another keeps it.
  const footer = (d.dirty || (page && !AS_THEY_GO.has(page))) && (
    <>
      <span className="acard__unsaved">{d.dirty && t("card.unsaved")}</span>
      <Button variant="secondary" disabled={!d.dirty || d.saving} onClick={d.discard}>
        {t("agentedit.discard")}
      </Button>
      <Button
        loading={d.saving}
        disabled={!draft?.name.trim() || !d.dirty}
        onClick={() => void d.save()}
        trailingIcon={hints ? <Kbd keys={[MOD, "S"]} /> : undefined}
      >
        {t("common.save")}
      </Button>
    </>
  );
  return (
    <Drawer
      key={page ?? "home"}
      label={agent.name}
      title={page ? t(`card.page.${page}`) : ""}
      className="acard"
      onClose={close}
      {...(page ? { back: { label: t("card.back", { name: agent.name }), onClick: () => open() } } : {})}
      actions={!page && <QuickPin kind="agent" id={agent.id} />}
      footer={footer || undefined}
    >
      {page && LEAD.has(page) && <p className="config__lead">{t(`agentedit.page.${page}Sub` as MessageKey)}</p>}
      {body()}
    </Drawer>
  );
}
