import { Button, Icons, Tooltip } from "@apx/ui";
import { type ReactNode, useState } from "react";
import { client } from "../data/client.ts";
import { coreOnThisComputer } from "../data/files.ts";
import { notify } from "../data/notices.ts";
import { useT } from "../i18n/index.ts";
import { openOutside } from "../panel/browserWindow.ts";
import { openInApx } from "./linkItems.tsx";

/**
 * A page this computer or the owner's network serves, as an agent's preview: it opens beside the chat, and next to it, in the owner's
 * own browser. From another device it opens there, at an address of theirs.
 */
export function LocalPageLink({ href, label }: { href: string; label: ReactNode }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const here = coreOnThisComputer();
  const open = async (outside: boolean) => {
    // Opened with the click itself: a browser blocks a window that comes after an answer.
    const tab = here ? null : window.open("about:blank", "_blank");
    setBusy(true);
    try {
      const r = await client.call("pages.open", { url: href, here });
      if ("problem" in r) {
        tab?.close();
        notify(t(r.problem === "down" ? "link.pageDown" : "link.pageOnlyHere"));
      } else if (tab) tab.location.href = r.url;
      else if (outside || !here) openOutside(r.url);
      else await openInApx(r.url);
    } catch (e) {
      tab?.close();
      notify(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="pagelink">
      <Tooltip content={here ? t("link.openApx") : t("link.openHere")}>
        <Button
          size="sm"
          variant="secondary"
          className="applink"
          leadingIcon={<Icons.Globe size={13} />}
          loading={busy}
          onClick={() => void open(false)}
        >
          {label}
        </Button>
      </Tooltip>
      {here && (
        <Tooltip content={t("browser.openDefault")}>
          <Button
            size="sm"
            variant="ghost"
            className="pagelink__out"
            aria-label={t("browser.openDefault")}
            leadingIcon={<Icons.ExternalLink size={13} />}
            disabled={busy}
            onClick={() => void open(true)}
          />
        </Tooltip>
      )}
    </span>
  );
}
