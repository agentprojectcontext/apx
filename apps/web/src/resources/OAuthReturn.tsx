import "../styles/screens.css";
import { Button, ConnectSignal, EngineIcon, GoogleMark, IntegrationIcon, McpMark } from "@apx/ui";
import { useEffect, useState } from "react";
import { client } from "../data/client.ts";
import { loadMarks } from "../data/models.ts";
import { isSignInWindow, tellSignInDone } from "../data/signInWindow.ts";
import { useT } from "../i18n/index.ts";
import { ApxMark } from "../marketplace/ConnectHead.tsx";
import { AccountReturn } from "./AccountReturn.tsx";

const NAMES: Record<string, string> = {
  "google-calendar": "Google Calendar",
  gmail: "Gmail",
  "google-drive": "Google Drive",
  openrouter: "OpenRouter",
};

const TIENDANUBE = window.location.pathname === "/oauth/tiendanube";
const MCP = window.location.pathname === "/oauth/mcp";
const UNEXPECTED = TIENDANUBE && Boolean(window.location.search || window.location.hash);
// The bridge has already handled its OAuth response. For the other returns, read the code once, even in StrictMode.
const params = new URLSearchParams(TIENDANUBE ? "" : window.location.search);
if (window.location.search || UNEXPECTED) window.history.replaceState(null, "", window.location.pathname);
const ACCOUNT = window.location.pathname === "/oauth/account";
const DESKTOP_ACCOUNT = ACCOUNT && Boolean(params.get("state")?.startsWith("desktop."));
let finishing: Promise<{ id: string; also?: string[] | undefined; account?: string | undefined }> | undefined;
function finish() {
  const code = params.get("code");
  const state = params.get("state");
  const denied = params.get("error");
  if (ACCOUNT && denied === "access_denied" && state) {
    finishing ??= client.call("account.finish", { error: "access_denied", state }).then(() => ({ id: "account" }));
    finishing.catch(() => {});
    return finishing;
  }
  if (denied) return Promise.reject(new Error(denied));
  if (!code || !state) return undefined;
  if (ACCOUNT) finishing ??= client.call("account.finish", { code, state }).then(() => ({ id: "account" }));
  // Started while rendering: its outcome is read in AccountReturn's effect, which may come after it settled.
  finishing?.catch(() => {});
  if (window.location.pathname === "/oauth/openrouter")
    finishing ??= client.call("openrouter.finish", { code, state }).then(() => ({ id: "openrouter" }));
  finishing ??= client.call("integrations.oauth_finish", { code, state });
  return finishing;
}

/** A window the panel opened for this sign-in: the panel is told, and this window says to close it (and tries to). */
const POPUP = window.opener != null || isSignInWindow();
/** How long "connected" shows before the window tries to close. */
const CLOSE_MS = 1500;

/** Hands the code to the core and says how it went; the panel that started it notices by itself. */
export function OAuthReturn() {
  if (TIENDANUBE) return <TiendanubeReturn />;
  if (MCP) return <McpReturn />;
  const running = ACCOUNT ? finish() : undefined;
  return running ? <AccountReturn running={running} desktop={DESKTOP_ACCOUNT} /> : <IntegrationReturn />;
}

function TiendanubeReturn() {
  const t = useT();
  return (
    <main className="oauthreturn">
      <div className="signin-return">
        <ConnectSignal
          from={<ApxMark />}
          to={<IntegrationIcon id="tiendanube" name="Tiendanube" size={30} />}
          state={UNEXPECTED ? "broken" : "connected"}
        />
        <h1>{t(UNEXPECTED ? "oauth.nothing" : "oauth.tiendanubeTitle")}</h1>
        {!UNEXPECTED && <p>{t("oauth.tiendanubeBody")}</p>}
        <Button onClick={() => window.location.replace("/")}>{t("oauth.open")}</Button>
      </div>
    </main>
  );
}

let mcpFinishing: Promise<{ name: string; service?: string | undefined; icon?: string | undefined }> | undefined;
/** A remote MCP server's sign-in: the code, or why there is none, goes to the core once. */
function finishMcp() {
  const state = params.get("state");
  if (!state) return undefined;
  const opt = (k: string) => {
    const v = params.get(k);
    return v ? { [k]: v } : {};
  };
  mcpFinishing ??= client.call("mcp.oauth_finish", {
    state,
    ...opt("code"),
    ...opt("error"),
    ...opt("error_description"),
    ...opt("iss"),
  });
  return mcpFinishing;
}

/** Where a remote MCP server's sign-in comes back: APX joined to the service by the dots, a check or a cross. */
function McpReturn() {
  const t = useT();
  const [state, setState] = useState<
    | { kind: "working" }
    | { kind: "done"; name: string; service?: string | undefined; icon?: string | undefined }
    | { kind: "failed"; error: string }
    | { kind: "nothing" }
  >({ kind: "working" });
  useEffect(() => {
    const running = finishMcp();
    if (!running) return setState({ kind: "nothing" });
    running.then(
      (r) => {
        setState({ kind: "done", ...r });
        tellSignInDone(r.name);
      },
      (e: unknown) => setState({ kind: "failed", error: e instanceof Error ? e.message : String(e) }),
    );
  }, []);
  const back = POPUP ? (
    <Button onClick={() => window.close()}>{t("oauth.closeWindow")}</Button>
  ) : (
    <Button variant="secondary" onClick={() => window.location.replace("/")}>
      {t("oauth.open")}
    </Button>
  );
  const done = state.kind === "done" ? state : undefined;
  return (
    <div className="oauthreturn">
      <div className="signin-return">
        <ConnectSignal
          from={<ApxMark />}
          to={done?.icon ? <img src={done.icon} alt="" width={30} height={30} /> : <McpMark size={28} />}
          state={done ? "connected" : state.kind === "working" ? "connecting" : "broken"}
          label={
            done
              ? t("oauth.mcpComplete")
              : state.kind === "failed" || state.kind === "nothing"
                ? t("oauth.mcpFailed")
                : undefined
          }
        />
        {state.kind === "working" && <h1>{t("oauth.working")}</h1>}
        {done && (
          <>
            <h1>{t("oauth.mcpDone", { name: done.service ?? done.name })}</h1>
            <p>{t("oauth.mcpDoneBody")}</p>
            {back}
          </>
        )}
        {state.kind === "failed" && (
          <>
            <h1>{t("oauth.failTitle")}</h1>
            <p role="alert">{state.error}</p>
            {back}
          </>
        )}
        {state.kind === "nothing" && (
          <>
            <h1>{t("oauth.nothing")}</h1>
            {back}
          </>
        )}
      </div>
    </div>
  );
}

/** The service at the far end of the link: its own mark, or Google's when one sign-in connected several of its parts. */
function ServiceMark({ id, many }: { id: string | undefined; many: boolean }) {
  if (!id || id === "account") return <GoogleMark size={28} />;
  if (id === "openrouter") return <EngineIcon engine="openrouter" size={30} tile />;
  if (many) return <GoogleMark size={28} />;
  return <IntegrationIcon id={id} name={NAMES[id] ?? id} size={30} />;
}

/** Where a service's sign-in comes back: APX joined to it by the connect dots, as the APX account's return shows. */
function IntegrationReturn() {
  const t = useT();
  const [state, setState] = useState<
    | { kind: "working" }
    | { kind: "done"; id: string; also?: string[] | undefined; account?: string | undefined }
    | { kind: "failed"; error: string }
    | { kind: "nothing" }
  >({ kind: "working" });
  useEffect(() => {
    loadMarks();
    const running = finish();
    if (!running) return setState({ kind: "nothing" });
    running.then(
      (r) => {
        setState({ kind: "done", ...r });
        tellSignInDone(r.id);
        if (POPUP) window.setTimeout(() => window.close(), CLOSE_MS);
      },
      (e: unknown) => setState({ kind: "failed", error: e instanceof Error ? e.message : String(e) }),
    );
  }, []);
  const back = POPUP ? (
    <Button onClick={() => window.close()}>{t("oauth.closeWindow")}</Button>
  ) : (
    <Button onClick={() => window.location.replace("/")}>{t("oauth.open")}</Button>
  );
  // Which service this was is known from where Google came back to until the core answers.
  const id =
    state.kind === "done" ? state.id : window.location.pathname === "/oauth/openrouter" ? "openrouter" : undefined;
  const many = state.kind === "done" && Boolean(state.also?.length);
  const signal = state.kind === "done" ? "connected" : state.kind === "working" ? "connecting" : "broken";
  return (
    <div className="oauthreturn">
      <div className="signin-return">
        <ConnectSignal
          from={<ApxMark />}
          to={<ServiceMark id={id} many={many} />}
          state={signal}
          label={state.kind === "done" ? t("account.returnConnected") : undefined}
        />
        {state.kind === "working" && <h1>{t("oauth.working")}</h1>}
        {state.kind === "done" && (
          <>
            <h1>
              {state.also?.length
                ? t("oauth.doneTitleMany", {
                    names: [state.id, ...state.also].map((x) => NAMES[x] ?? x).join(", "),
                  })
                : t("oauth.doneTitle", { name: NAMES[state.id] ?? state.id })}
            </h1>
            <p>
              {state.account ? `${t("int.signedInAs", { account: state.account })}. ` : ""}
              {t(POPUP ? "oauth.closing" : "oauth.doneBody")}
            </p>
            {back}
          </>
        )}
        {state.kind === "failed" && (
          <>
            <h1>{t("oauth.failTitle")}</h1>
            <p role="alert">{state.error}</p>
            {back}
          </>
        )}
        {state.kind === "nothing" && (
          <>
            <h1>{t("oauth.nothing")}</h1>
            {back}
          </>
        )}
      </div>
    </div>
  );
}
