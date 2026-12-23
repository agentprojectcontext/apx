import { Button, IconButton, Icons, Popover, Skeleton } from "@apx/ui";
import { Suspense, useEffect, useState } from "react";
import type { KnownServer } from "../apx-desktop.d.ts";
import { client } from "../data/client.ts";
import { usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { usage, useCoreHostName } from "../data/usageStore.ts";
import { useT } from "../i18n/index.ts";
import { ServerList } from "../lazy.ts";
import { LOOPBACK, serverRows } from "./serverRows.ts";

/**
 * In the account, under the owner's name: which APX is in use, and in the desktop app every other one it has used, under Local or Remote with its
 * computer and whether it answers (ServerList, loaded when it opens).
 */
export function ServerSwitch({ rail }: { rail: boolean }) {
  const t = useT();
  const connection = useData((s) => s.connection);
  // The top bar's resources gauge reads the core's usage; its computer name comes with it. A simple panel has no gauge.
  const machine = useCoreHostName();
  const simple = usePrefs((s) => s.panelMode === "simple");
  const [open, setOpen] = useState(false);
  const [known, setKnown] = useState<KnownServer[]>();
  const desktop = window.apxDesktop;
  const host = window.location.hostname;
  const local = desktop ? desktop.coreLocal !== false : LOOPBACK.has(host);
  const rows = serverRows(known, { local, online: connection === "online", machine, host }, t);
  const name = local ? t("server.thisComputer") : rows.current.title;
  const label = t("server.label", { name });
  const dot = (
    <span
      className={rows.current.dot === "on" ? "serverswitch__dot is-online" : "serverswitch__dot"}
      aria-hidden="true"
    />
  );

  useEffect(() => {
    if (!simple || machine || connection !== "online") return;
    client.call("system.usage", { disk: false }).then(
      (read) => usage.set({ usage: read }),
      () => {},
    );
  }, [simple, machine, connection]);

  useEffect(() => {
    if (machine) window.apxDesktop?.nameServer?.(machine);
  }, [machine]);

  useEffect(() => {
    const servers = window.apxDesktop?.servers;
    if (!open || !servers) return;
    let live = true;
    servers().then(
      (r) => {
        if (live && r) setKnown(r.servers);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [open]);

  return (
    <Popover
      side={rail ? "right" : "top"}
      align={rail ? "end" : "start"}
      width={290}
      className="serverswitch__pop"
      open={open}
      onOpenChange={setOpen}
      label={label}
      trigger={
        rail ? (
          <IconButton
            className="serverswitch is-rail"
            label={label}
            tooltipSide="right"
            icon={
              <>
                {local ? <Icons.Monitor size={16} /> : <Icons.Globe size={16} />}
                {dot}
              </>
            }
          />
        ) : (
          <Button variant="ghost" size="sm" className="serverswitch" aria-label={label} leadingIcon={dot}>
            <span className="serverswitch__name">{name}</span>
          </Button>
        )
      }
    >
      <Suspense fallback={<ServerListSkeleton />}>
        <ServerList rows={rows} onClose={() => setOpen(false)} />
      </Suspense>
    </Popover>
  );
}

/** The list's shape while its code loads: a heading, the server in use and the connect button. */
function ServerListSkeleton() {
  return (
    <div className="serverswitch__skeleton" aria-busy="true">
      <Skeleton width={48} />
      <div className="serverswitch__skeleton-row">
        <Skeleton shape="circle" width={16} height={16} />
        <div className="serverswitch__skeleton-lines">
          <Skeleton width="40%" />
          <Skeleton width="70%" />
        </div>
      </div>
      <Skeleton width="55%" height={28} shape="block" />
    </div>
  );
}
