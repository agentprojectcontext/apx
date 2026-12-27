import { Icons, type MenuEntry } from "@apx/ui";
import { browserOpen } from "../data/actions.ts";
import { notify } from "../data/notices.ts";
import { useT } from "../i18n/index.ts";
import { openOutside, useInstalledBrowsers } from "../panel/browserWindow.ts";
import { go, nav } from "../shell/nav.ts";

/** Opens a page in APX's browser, beside the chat. */
export async function openInApx(href: string): Promise<void> {
  const id = await browserOpen(href);
  if (!id) return;
  nav.set({ browserTab: id });
  go.panel("browser");
}

/** Where a link can open (APX's browser, another one) and copying it: the right-click items of a link or a web image. */
export function useLinkItems(href: string): MenuEntry[] {
  const t = useT();
  const browsers = useInstalledBrowsers();
  const web = /^https?:/i.test(href);
  return [
    ...(web
      ? [
          {
            label: t("link.openApx"),
            icon: <Icons.PanelRight size={14} />,
            onSelect: () => openInApx(href),
          },
          { label: t("browser.openDefault"), icon: <Icons.Globe size={14} />, onSelect: () => openOutside(href) },
          ...browsers.map((b) => ({
            label: t("browser.openIn", { name: b.name }),
            onSelect: () => openOutside(href, b.id),
          })),
          { type: "separator" as const },
        ]
      : []),
    {
      label: t("link.copy"),
      icon: <Icons.Copy size={14} />,
      onSelect: () =>
        void navigator.clipboard.writeText(href).then(
          () => notify(t("link.copied"), "info"),
          () => {},
        ),
    },
  ];
}
