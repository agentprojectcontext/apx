import type { Result } from "@apx/protocol";
import { Button } from "@apx/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { useT } from "../i18n/index.ts";
import { go, useNav } from "../shell/nav.ts";
import { SubHead } from "./SectionHead.tsx";

type State = Result<"devices.link_state">;
export function GooglePhoneLink({ refresh }: { refresh: () => Promise<unknown> }) {
  const t = useT();
  const focus = useNav((s) => s.focus);
  const selected = focus?.startsWith("phone-link:") ? focus.slice(11) : undefined;
  const [state, setState] = useState<State>();
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const load = useCallback(async () => {
    const n = ++version.current;
    const next = await client.call("devices.link_state", {}).catch(() => undefined);
    if (n === version.current) setState(next);
  }, []);
  useEffect(() => {
    void load();
    return () => {
      version.current++;
    };
  }, [load]);
  useEffect(() => {
    if (!state?.until) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [state?.until, load]);
  const until = useRef<number | null>(null);
  useEffect(() => {
    if (until.current && state && !state.until) void refresh();
    until.current = state?.until ?? null;
  }, [state, refresh]);
  if (!state?.origin) return selected ? <p role="alert">{t("devices.linkMissing")}</p> : null;
  const request = state.requests.find((r) => r.id === selected);
  // After approving, the card stays: the phone still asks for the code it shows.
  const act = async (fn: () => Promise<unknown>, stay = false) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      if (!stay) go.config("devices");
    } catch {
      notify(t("devices.linkError"));
    } finally {
      await load();
      setBusy(false);
    }
  };
  const toggle = () => void act(() => client.call("devices.link_window", { enabled: !state.until }));
  const decide = (id: string, approve: boolean) =>
    void act(() => client.call("devices.link_decide", { id, approve }), approve);
  return (
    <div className="devices__pair">
      <SubHead>{t("devices.linkTitle")}</SubHead>
      {selected ? (
        request ? (
          <>
            <p className="config__lead">
              {t("devices.linkCompare", { time: new Date(request.until).toLocaleTimeString() })}
            </p>
            <strong>{request.phrase}</strong>
            <p className="config__lead">{t("devices.linkCode")}</p>
            <strong>{request.code}</strong>
            {request.approved ? (
              <p role="status">{t("devices.linkApproved")}</p>
            ) : (
              <div className="devices__head">
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => decide(request.id, false)}>
                  {t("devices.linkDeny")}
                </Button>
                <Button size="sm" disabled={busy} onClick={() => decide(request.id, true)}>
                  {t("devices.linkApprove")}
                </Button>
              </div>
            )}
          </>
        ) : (
          <p role="status">{t("devices.linkMissing")}</p>
        )
      ) : (
        <>
          <p className="config__lead">
            {t(state.until ? "devices.linkActive" : state.signed_in ? "devices.linkExplain" : "devices.linkAccount", {
              url: state.origin,
            })}
          </p>
          {state.signed_in ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={toggle}>
              {t(state.until ? "devices.linkStop" : "devices.linkStart")}
            </Button>
          ) : null}
          {state.requests.map((r) => (
            <a key={r.id} href={`#phone-link=${r.id}`}>
              {r.approved
                ? t("devices.linkShowCode")
                : t("devices.linkReview", { time: new Date(r.until).toLocaleTimeString() })}
            </a>
          ))}
        </>
      )}
      {selected ? (
        <Button size="sm" variant="link" onClick={() => go.config("devices")}>
          {t("devices.linkBack")}
        </Button>
      ) : null}
    </div>
  );
}
