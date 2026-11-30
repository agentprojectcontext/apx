import "@apx/ui/live-browser.css";
import "../../styles/chat-cards.css";
import type { Agent, Part } from "@apx/protocol";
import { Button, ChromeMark, Icons, LiveBrowserCard } from "@apx/ui";
import { useState } from "react";
import { hostPath } from "../../common/format.ts";
import { useInView } from "../../common/useInView.ts";
import { useScreenshot } from "../../common/useScreenshot.ts";
import { browserOpen, browserShow } from "../../data/actions.ts";
import { useData } from "../../data/state.ts";
import { useT } from "../../i18n/index.ts";
import { go, useNav } from "../../shell/nav.ts";
import { shownShot } from "./chromeCard.ts";
import { useLiveFrame, useMediaUrls } from "./useLiveFrame.ts";

const REFRESH_MS = 2000;

/** Guest links always open their computer; a tab already shown beside the chat needs no second preview. */
export function BrowserPart({
  part,
  agent,
  threadId,
  ended = false,
}: {
  part: Extract<Part, { type: "browser" }>;
  agent?: Agent;
  threadId: string;
  /** The turn that drove the tab is over: a tab in the owner's Chrome is no longer pictured. */
  ended?: boolean;
}) {
  const t = useT();
  const onComputer = useData((s) => s.vmThreads.includes(threadId));
  const guest = part.environment === "vm" || onComputer;
  const chrome = part.environment === "chrome";
  const tab = useData((s) => (guest || chrome ? undefined : s.tabs.find((t) => t.tab === part.tab)));
  const panel = useNav((s) => s.panel);
  const currentThread = useNav((s) => s.threadId);
  const wantedTab = useNav((s) => s.browserTab);
  const activeTab = useData((s) => (s.tabs.find((t) => t.tab === wantedTab) ?? s.tabs[0])?.tab);
  const beside = guest
    ? panel === "computer" && currentThread === threadId
    : panel === "browser" && activeTab === part.tab;
  const [ref, inView] = useInView<HTMLDivElement>();
  const live = !guest && !beside && part.state !== "done" && tab != null;
  const picture = !guest && tab?.live === true;
  const shot = useScreenshot(part.tab, REFRESH_MS, inView && live && !picture);
  const frame = useLiveFrame(part.tab, inView && live && picture, ref);
  const url = tab?.url ?? part.url;
  const name = agent?.name ?? t("chat.theAgent");
  const host = hostPath(url);
  const title = tab?.title || part.title || host;
  // A tab that went away (its window, the app or the core closed it) says so whatever the agent was doing.
  const status = guest
    ? t("computer.screen")
    : !tab
      ? t("browser.offline", { host })
      : part.state === "handoff"
        ? (part.reason ?? t("browser.handoff", { name }))
        : part.state === "user"
          ? t("browser.youControl")
          : part.state === "agent"
            ? t("browser.agentBrowsing", { name, host })
            : t("browser.finished", { host });
  if (chrome) return <ChromeCard part={part} name={name} ended={ended} />;
  const open = () => (guest ? go.panel("computer") : go.browser(part.tab));
  // A closed tab opens again on the same page.
  const reopen = async () => {
    const id = await browserOpen(url);
    if (id) go.browser(id);
  };
  if (guest || beside)
    return (
      <div ref={ref}>
        <Button
          className="browserpart__compact"
          size="sm"
          variant="secondary"
          leadingIcon={guest ? <Icons.Monitor size={14} /> : <Icons.Globe size={14} />}
          title={url}
          aria-label={`${guest ? t("panel.computer") : t("browser.openLive")}: ${title}`}
          onClick={open}
        >
          {title} · {guest ? t("panel.computer") : t("browser.openLive")}
        </Button>
      </div>
    );
  return (
    <div ref={ref}>
      <LiveBrowserCard
        live={live}
        url={url}
        title={title}
        status={status}
        statusTone={tab && part.state === "handoff" ? "warning" : "neutral"}
        thumbnail={frame ?? shot.src}
        liveLabel={t("browser.live")}
        actionLabel={guest ? t("panel.computer") : tab ? t("browser.openLive") : t("browser.reopen")}
        onOpen={guest || tab ? open : () => void reopen()}
        onAction={guest || tab ? open : () => void reopen()}
      />
    </div>
  );
}

/** A tab in the owner's Chrome: its picture while the agent works, the pictures it looked at under it. */
function ChromeCard({ part, name, ended }: { part: Extract<Part, { type: "browser" }>; name: string; ended: boolean }) {
  const t = useT();
  const [ref, inView] = useInView<HTMLDivElement>();
  const [large, setLarge] = useState<boolean>();
  const [picked, setPicked] = useState<string>();
  const [broken, setBroken] = useState<string[]>([]);
  const working = part.state !== "done" && !ended;
  const compact = !(large ?? working);
  const frame = useLiveFrame(part.tab, inView && working, ref);
  const shots = (part.shots ?? []).filter((s) => !broken.includes(s.media_id));
  const urls = useMediaUrls(shots.map((s) => s.media_id));
  const shown = shots.filter((s) => urls[s.media_id]);
  const selected = shown.find((s) => s.media_id === picked);
  const last = shown[shown.length - 1];
  const shot = shownShot({ picked: selected, last, live: frame != null, working });
  const src = shot ? urls[shot.media_id] : frame;
  const host = hostPath(part.url);
  const title = shot?.title || part.title || host || t("browser.browsing");
  const status = working && host ? t("browser.chromeBrowsing", { name, host }) : t("browser.chromeComputer");
  return (
    <div ref={ref}>
      <LiveBrowserCard
        url={part.url}
        title={title}
        status={status}
        thumbnail={src}
        pending={!src}
        live={working && !selected && frame != null}
        liveLabel={t("browser.live")}
        actionLabel={t("browser.openChrome")}
        onAction={() => void browserShow(part.tab)}
        onOpen={() => void browserShow(part.tab)}
        badge={<ChromeMark size={compact ? 12 : 16} />}
        compact={compact}
        toggleLabel={compact ? t("browser.enlarge") : t("browser.shrink")}
        onToggleSize={() => setLarge(compact)}
        onLive={() => setPicked(undefined)}
        steps={shown.map((s) => ({
          id: s.media_id,
          src: urls[s.media_id] ?? "",
          label: s.title || host,
          selected: s.media_id === picked,
          onSelect: () => setPicked(s.media_id === picked ? undefined : s.media_id),
          onError: () => setBroken((b) => [...b, s.media_id]),
        }))}
      />
    </div>
  );
}
