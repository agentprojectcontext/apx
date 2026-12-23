import { Avatar, Icons, Menu, type MenuEntry } from "@apx/ui";
import { useAccountPhoto, useOwnerWhole } from "../data/owner.ts";
import { openSetup } from "../data/setup.ts";
import { LANGUAGE_NAMES, type T, useLanguage, useT } from "../i18n/index.ts";
import { useLanguageItems } from "./LanguageMenu.tsx";
import { go } from "./nav.ts";
import { usePanelSimple } from "./panelMode.ts";
import { ServerSwitch } from "./ServerSwitch.tsx";
import { useSidebarMenu } from "./sidebarParts.ts";

/** Sidebar footer: who is using the panel (their menu, with Settings) and which APX they are in. */
export function AccountRow({ rail }: { rail: boolean }) {
  const t = useT();
  const owner = useOwnerWhole();
  const name = owner.name || t("account.you");
  const photo = useAccountPhoto();
  const languageItems = useLanguageItems();
  const language = useLanguage();
  const simple = usePanelSimple();
  const sidebarMenu = useSidebarMenu();
  const items: MenuEntry[] = [
    // Beside its open row the name is already there.
    ...(rail ? [{ type: "label" as const, label: name }] : []),
    {
      label: t("config.appearance"),
      icon: <Icons.Sun />,
      onSelect: () => go.config("appearance"),
    },
    { label: t("phone.open"), icon: <Icons.Smartphone />, onSelect: () => go.phone(true) },
    // A simple panel keeps its menu to the everyday: no setup again, no machine gauges, no sidebar layout.
    ...(simple
      ? []
      : [
          { label: t("setup.menu"), icon: <Icons.Sparkles />, onSelect: openSetup },
          { label: t("sysUsage.title"), icon: <Icons.MemoryStick />, onSelect: () => go.usageDialog(true) },
        ]),
    {
      type: "submenu",
      label: t("nav.showInSidebar"),
      icon: <Icons.Eye />,
      items: sidebarMenu,
    },
    { type: "separator" },
    { label: t("config.title"), icon: <Icons.Settings />, shortcut: "⌘,", onSelect: () => go.config() },
    {
      type: "submenu",
      // The language in use at the right; the choice still opens beside it.
      label: (
        <span key="language" className="account__menurow">
          {t("language.label")}
          <span className="account__menuaside">{LANGUAGE_NAMES[language]}</span>
        </span>
      ),
      icon: <Icons.Languages />,
      items: languageItems,
    },
    ...appMenuItems(t),
  ];
  return (
    <div className={rail ? "account is-rail" : "account"}>
      {rail && <ServerSwitch rail />}
      <Menu
        side="top"
        align="start"
        items={items}
        trigger={
          <button
            type="button"
            className="account__btn"
            aria-label={t("account.menuOf", { name: owner.nick ? `${name} (${owner.nick})` : name })}
          >
            <Avatar name={name} src={photo || undefined} size={rail ? 26 : 34} className="account__avatar" />
            {!rail && (
              <span className="account__name">
                {name}
                {owner.nick && <span className="account__nick"> ({owner.nick})</span>}
              </span>
            )}
          </button>
        }
      />
      {!rail && <ServerSwitch rail={false} />}
    </div>
  );
}

/**
 * The desktop app's own menu (About, updates, the connection) has no menu bar on Windows and Linux: it lives here
 * there. macOS keeps it in its menu bar.
 */
function appMenuItems(t: T): MenuEntry[] {
  const desktop = window.apxDesktop;
  const run = desktop?.menuAction;
  if (!run || desktop.platform === "darwin") return [];
  return [
    { type: "separator" },
    { label: t("desktop.menu.about"), icon: <Icons.Info />, onSelect: () => run("about") },
    { label: t("desktop.menu.update"), icon: <Icons.RefreshCw />, onSelect: () => run("update") },
    { label: t("desktop.menu.connection"), icon: <Icons.ArrowRightLeft />, onSelect: () => run("change-connection") },
  ];
}
