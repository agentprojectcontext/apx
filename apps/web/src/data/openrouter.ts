// OpenRouter's sign-in from the panel: its approval page in a window of its own, then waiting for its key to land.
import type { ProviderInfo } from "@apx/protocol";
import { useEffect, useState } from "react";
import { client } from "./client.ts";
import { notify } from "./notices.ts";
import { loadProviders } from "./providers.ts";
import { markSignInWindow, onSignInDone } from "./signInWindow.ts";

const POPUP_FEATURES = "popup,width=560,height=780";
/** How often the providers are read while OpenRouter's page is open elsewhere. */
const POLL_MS = 2000;
/** How long an approval can still come back (the core's own limit): then the button is offered again. */
const APPROVAL_MS = 10 * 60_000;

/**
 * Opens OpenRouter's approval page, on the click itself so a popup blocker lets it through, pointed there once the
 * core answers. The desktop app sends it to the system browser. Resolves whether the page opened.
 */
async function connectOpenRouter(): Promise<boolean> {
  const tab = window.apxDesktop ? null : window.open("about:blank", "apx-openrouter", POPUP_FEATURES);
  try {
    const { url } = await client.call("openrouter.connect", { callback: `${window.location.origin}/oauth/openrouter` });
    markSignInWindow();
    if (tab) tab.location.href = url;
    else window.open(url, "_blank");
    return true;
  } catch (e) {
    tab?.close();
    notify(e instanceof Error ? e.message : String(e));
    return false;
  }
}

type Key = Pick<ProviderInfo, "key_set" | "key_hint"> | undefined;

/**
 * Connecting: opens the page, then reads the providers until OpenRouter has a key it did not have (or the window says it
 * is done). A key kept from before stays in use meanwhile.
 */
export function useOpenRouterConnect(key: Key): { waiting: boolean; connect: () => void } {
  /** The key there was when the sign-in began, while it is waited for. */
  const [before, setBefore] = useState<{ key: Key }>();
  const landed = Boolean(key?.key_set && !(before?.key?.key_set && before.key.key_hint === key.key_hint));
  const waiting = Boolean(before) && !landed;
  useEffect(() => {
    if (before && landed) setBefore(undefined);
  }, [before, landed]);
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => void loadProviders(), POLL_MS);
    const limit = setTimeout(() => setBefore(undefined), APPROVAL_MS);
    const stop = onSignInDone((done) => {
      void loadProviders().then(() => done === "openrouter" && setBefore(undefined));
    });
    return () => {
      clearInterval(id);
      clearTimeout(limit);
      stop();
    };
  }, [waiting]);
  return { waiting, connect: () => void connectOpenRouter().then((opened) => opened && setBefore({ key })) };
}
