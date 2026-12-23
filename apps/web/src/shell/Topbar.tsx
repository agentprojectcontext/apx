import { IconButton, Icons, Menu } from "@apx/ui";
import { Suspense } from "react";
import { secretary } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { CallButton, EngineUsageButton, RunningIndicator, UsageButton } from "../lazy.ts";
import { AttentionTray } from "./AttentionTray.tsx";
import { useDesktopClass } from "./desktop.ts";
import { go, useNavHistory } from "./nav.ts";
import { usePanelSimple } from "./panelMode.ts";
import { SuperAgentButton } from "./SuperAgentButton.tsx";
import { WhatsNewPill } from "./UpdatePill.tsx";
import { useTopbarFit } from "./useTopbarFit.ts";

/** Over every page, beside the sidebar: back and forward, what is going on, and the super-agent with its call and chat. */
export function Topbar({ rail }: { rail: boolean }) {
  const t = useT();
  const desktop = useDesktopClass();
  const rightRef = useTopbarFit();
  const canBack = useNavHistory((s) => s.canBack);
  const canForward = useNavHistory((s) => s.canForward);
  const agents = useData((s) => s.agents);
  const sec = secretary(agents);
  const homeId = useData((s) => Object.values(s.threads).find((x) => x.kind === "home")?.id);
  const simple = usePanelSimple();
  return (
    <header className={`topbar${rail ? " is-rail" : ""}${desktop}`}>
      <div className="topbar__nav">
        <IconButton
          size="sm"
          label={t("nav.back")}
          icon={<Icons.ArrowLeft size={16} />}
          disabled={!canBack}
          onClick={go.back}
        />
        <IconButton
          size="sm"
          label={t("nav.forward")}
          icon={<Icons.ArrowRight size={16} />}
          disabled={!canForward}
          onClick={go.forward}
        />
      </div>
      <div className="topbar__right" ref={rightRef}>
        <WhatsNewPill />
        {/* Agents at work, and what the models and the computer spend, are for whoever runs projects: simple leaves them out. */}
        {!simple && (
          <>
            <Suspense
              fallback={
                <IconButton
                  size="sm"
                  className="running"
                  label={t("running.label")}
                  icon={<Icons.Bot size={14} />}
                  disabled
                />
              }
            >
              <RunningIndicator />
            </Suspense>
            <Suspense
              fallback={<IconButton size="sm" label={t("engineUsage.title")} icon={<Icons.Zap size={14} />} disabled />}
            >
              <EngineUsageButton />
            </Suspense>
            <Suspense
              fallback={
                <IconButton size="sm" label={t("sysUsage.title")} icon={<Icons.Monitor size={14} />} disabled />
              }
            >
              <UsageButton />
            </Suspense>
            {/* System usage remains reachable when its gauge no longer fits. */}
            <Menu
              align="end"
              items={[{ label: t("sysUsage.title"), icon: <Icons.Monitor />, onSelect: () => go.usageDialog(true) }]}
              trigger={
                <IconButton
                  size="sm"
                  label={t("topbar.more")}
                  icon={<Icons.Ellipsis size={14} />}
                  className="topbar__more"
                />
              }
            />
          </>
        )}
        <AttentionTray />
        {/* The super-agent, a call and a chat with it, together: never folded away with the rest. */}
        {sec && (
          <div className="topbar__super">
            <SuperAgentButton agent={sec} />
            <Suspense fallback={null}>
              <CallButton agent={sec} className="topbar__call" />
            </Suspense>
            <IconButton
              size="sm"
              className="topbar__chat"
              label={t("roby.openHint", { name: sec.name })}
              icon={<Icons.MessageCircle size={16} />}
              onClick={() => homeId && go.inboxThread(homeId)}
            />
          </div>
        )}
      </div>
    </header>
  );
}
