import type { TabInfo } from "@apx/protocol";
import { Button, IconButton, Icons, Menu, type MenuEntry, Tooltip } from "@apx/ui";
import { useState } from "react";
import { hostPath } from "../common/format.ts";
import { browserControl, browserHistory, browserNavigate, browserOpen } from "../data/actions.ts";
import { useSlice } from "../data/createStore.ts";
import { isWorking } from "../data/identity.ts";
import { notify } from "../data/notices.ts";
import { useData } from "../data/state.ts";
import { t as tr, useT } from "../i18n/index.ts";
import { nav } from "../shell/nav.ts";
import { leaveEditing } from "./BrowserEdit.tsx";
import { browserEdit, canEditPage, startEditing } from "./browserEdit.ts";
import { canPopOut, openOutside, popOutBrowser, useInstalledBrowsers } from "./browserWindow.ts";
import { ControlBar } from "./ControlBar.tsx";

/** "example.com" → "https://example.com"; anything that is not http(s) is refused. */
function normalizeUrl(raw: string): string | undefined {
  const t = raw.trim();
  if (!t) return undefined;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Back · forward · reload · address (with the way out to the owner's browser) · edit · more. What it does is about the
 * tab in front; who drives it is told apart, in the TabControlBar. An undefined tab is a new address.
 */
export function BrowserToolbar({
  tab,
  onOpened,
  native,
  interactive,
}: {
  tab: TabInfo | undefined;
  onOpened: () => void;
  /** The tab's page lives in this desktop app. */
  native: boolean;
  /** The page takes the owner's hand here. */
  interactive: boolean;
}) {
  const t = useT();
  const [editing, setEditing] = useState<string>();
  const isNew = tab == null;
  const draft = editing ?? (isNew ? "" : undefined);

  const submit = async () => {
    const url = normalizeUrl(draft ?? "");
    if (!url) return notify(tr("browser.badUrl"));
    setEditing(undefined);
    if (tab) return void browserNavigate(tab.tab, url);
    const id = await browserOpen(url);
    if (id) nav.set({ browserTab: id });
    onOpened();
  };

  return (
    <div className="btoolbar">
      <IconButton
        size="sm"
        tooltipSide="top"
        label={t("browser.back")}
        icon={<Icons.ArrowLeft size={15} />}
        disabled={!tab}
        onClick={() => tab && void browserHistory(tab.tab, "back")}
      />
      <IconButton
        size="sm"
        tooltipSide="top"
        label={t("browser.forward")}
        icon={<Icons.ArrowRight size={15} />}
        disabled={!tab}
        onClick={() => tab && void browserHistory(tab.tab, "forward")}
      />
      <IconButton
        size="sm"
        tooltipSide="top"
        label={t("browser.reload")}
        icon={<Icons.RotateCcw size={14} />}
        disabled={!tab}
        onClick={() => tab && void browserHistory(tab.tab, "reload")}
      />
      {draft != null ? (
        <input
          className="btoolbar__input"
          // biome-ignore lint/a11y/noAutofocus: the field opens on an explicit click
          autoFocus
          aria-label={t("browser.address")}
          placeholder={t("browser.typeUrl")}
          value={draft}
          onChange={(e) => setEditing(e.currentTarget.value)}
          onBlur={() => !isNew && setEditing(undefined)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
            if (e.key === "Escape") isNew ? onOpened() : setEditing(undefined);
          }}
        />
      ) : (
        <div className="btoolbar__addr">
          <Tooltip content={tab?.url}>
            <button type="button" className="btoolbar__url" onClick={() => setEditing(tab?.url ?? "")}>
              {tab?.url.startsWith("https://") ? <Icons.Lock size={12} /> : <Icons.Globe size={12} />}
              <span className="btoolbar__urltext">{tab ? hostPath(tab.url) : ""}</span>
            </button>
          </Tooltip>
          {tab && (
            <IconButton
              size="sm"
              tooltipSide="top"
              className="btoolbar__out"
              label={t("browser.openDefault")}
              icon={<Icons.ExternalLink size={13} />}
              onClick={() => openOutside(tab.url)}
            />
          )}
        </div>
      )}
      {tab && draft == null && (
        <>
          <EditButton tab={tab} interactive={interactive} />
          <MoreMenu tab={tab} native={native} />
        </>
      )}
    </div>
  );
}

/** Edit mode: pick parts of the page and ask for changes. Not while an agent is at work in the tab. */
function EditButton({ tab, interactive }: { tab: TabInfo; interactive: boolean }) {
  const t = useT();
  const atWork = useAgentAtWork();
  const inEdit = useSlice(browserEdit, (s) => s.target) === tab.tab;
  const kind = tab.control.kind;
  // An agent that finished may still have its name on the tab: editing takes it from there.
  const left = kind === "agent" && !atWork && interactive;
  if (!(kind === "idle" || kind === "user" || left) || !(inEdit || canEditPage(tab.url))) return null;
  const start = async () => {
    if (left) await browserControl(tab.tab, "user");
    startEditing(tab.tab);
  };
  return (
    <Button
      size="sm"
      variant={inEdit ? "primary" : "ghost"}
      className="btoolbar__btn"
      title={inEdit ? undefined : t("browser.editHint")}
      aria-pressed={inEdit}
      leadingIcon={<Icons.Pencil size={13} />}
      onClick={() => void (inEdit ? leaveEditing(tab.tab) : start())}
    >
      {t("browser.edit")}
    </Button>
  );
}

/** What else can be done with the tab in front: see it elsewhere, share its address, let agents have it again. */
function MoreMenu({ tab, native }: { tab: TabInfo; native: boolean }) {
  const t = useT();
  const browsers = useInstalledBrowsers();
  const shown = useControlShown(tab, native);
  const items: MenuEntry[] = [
    ...(native && canPopOut()
      ? [
          {
            label: t("browser.openWindow"),
            icon: <Icons.AppWindow size={14} />,
            onSelect: () => popOutBrowser(true, tab.tab),
          },
        ]
      : []),
    { label: t("browser.openDefault"), icon: <Icons.ExternalLink size={14} />, onSelect: () => openOutside(tab.url) },
    ...(browsers.length
      ? [
          {
            type: "submenu" as const,
            label: t("browser.openMenu"),
            icon: <Icons.Globe size={14} />,
            items: browsers.map((b) => ({ label: b.name, onSelect: () => openOutside(tab.url, b.id) })),
          },
        ]
      : []),
    { type: "separator" },
    { label: t("share.copy"), icon: <Icons.Link size={14} />, onSelect: () => void copyPage(tab.url) },
    ...("share" in navigator
      ? [{ label: t("share.share"), icon: <Icons.Share size={14} />, onSelect: () => void sharePage(tab.url) }]
      : []),
    // Held with no agent at work there is no bar asking, but the tab is still only the owner's.
    ...(tab.control.kind === "user" && !shown
      ? [
          { type: "separator" as const },
          {
            label: t("browser.letAgents"),
            icon: <Icons.Bot size={14} />,
            onSelect: () => void browserControl(tab.tab, "idle"),
          },
        ]
      : []),
  ];
  return (
    <Menu
      align="end"
      trigger={<IconButton size="sm" tooltipSide="top" label={t("browser.more")} icon={<Icons.Ellipsis size={15} />} />}
      items={items}
    />
  );
}

async function copyPage(url: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(url);
    notify(tr("share.copied"), "info");
  } catch {
    notify(tr("share.copyFailed"));
  }
}

/** The system's share sheet. */
async function sharePage(url: string): Promise<void> {
  try {
    await navigator.share({ url });
  } catch (e) {
    if (!(e instanceof DOMException && e.name === "AbortError")) notify(e instanceof Error ? e.message : String(e));
  }
}

/** Some agent is working now, in any chat: only then does it matter who holds a tab of this app. */
const useAgentAtWork = (): boolean => useData((s) => Object.values(s.threads).some((th) => isWorking(th.state)));

/**
 * Whether who drives the tab is worth a bar. This app's own tabs take the owner's clicks at any time, so it shows only
 * while an agent works; a tab that runs elsewhere has to be taken before it can be used.
 */
function useControlShown(tab: TabInfo, native: boolean): boolean {
  const atWork = useAgentAtWork();
  const kind = tab.control.kind;
  if (kind === "handoff") return true;
  return native ? atWork && kind !== "idle" : true;
}

/** Who drives the tab and what the owner can do about it; nothing when there is nothing to decide. */
export function TabControlBar({ tab, native, interactive }: { tab: TabInfo; native: boolean; interactive: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const shown = useControlShown(tab, native);
  const c = tab.control;
  const by = c.kind === "agent" || c.kind === "handoff" ? c.by : undefined;
  const name = useData((s) => (by ? s.agents[by]?.name : undefined)) ?? by ?? "";
  const set = (mode: "user" | "idle" | "done") => async () => {
    setBusy(true);
    await browserControl(tab.tab, mode);
    setBusy(false);
  };
  if (!shown) return null;
  if (c.kind === "handoff")
    return interactive ? (
      <ControlBar tone="warning" action={t("common.done")} busy={busy} onAct={set("done")}>
        <b>{name}</b> {t("browser.handedYou")}
        {c.reason ? `: ${c.reason.replace(/\.$/, "")}. ` : ". "}
        {t("browser.handoffDone")}
      </ControlBar>
    ) : null;
  // Giving a tab back needs no hand on it: from any panel, the agent waiting on it goes on.
  if (c.kind === "user")
    return (
      <ControlBar tone="brand" action={t("browser.giveBack")} busy={busy} onAct={set("idle")}>
        {t("browser.youControl")}
      </ControlBar>
    );
  if (c.kind === "agent")
    return (
      <ControlBar
        tone="neutral"
        action={interactive ? t("browser.takeControl") : undefined}
        busy={busy}
        onAct={set("user")}
      >
        {t("browser.agentUsing", { name })}
      </ControlBar>
    );
  return interactive ? (
    <ControlBar tone="neutral" action={t("browser.takeControl")} busy={busy} onAct={set("user")}>
      {t("browser.takeHint")}
    </ControlBar>
  ) : null;
}
