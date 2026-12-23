// Which pages APX's own windows (panel, quick chat, artifacts, browser window) may show, and which one may read the
// local core's token. Their preload lends the page this computer, so a page from elsewhere never loads in them.
import { shell, type WebContents, type WebFrameMain } from "electron";
import { APP_SCHEME } from "./app-scheme.ts";
import { isWebUrl } from "./browser/external.ts";
import type { Connection } from "./connection.ts";

/** Where the panel comes from on this computer: an installed app's core, or also a checkout's dev server. */
export const localOrigins = (opts: { coreUrl: string; webUrl: string; packaged: boolean }): string[] =>
  (opts.packaged ? [opts.coreUrl] : [opts.coreUrl, opts.webUrl]).map((url) => new URL(url).origin);

/** The origins the panel in use may come from; none before a connection is chosen. */
export function panelOrigins(
  conn: Connection | undefined,
  opts: { coreUrl: string; webUrl: string; packaged: boolean; tunnelUrl: string | undefined },
): string[] {
  if (!conn) return [];
  if (conn.mode === "local") return localOrigins(opts);
  if (conn.mode === "ssh") return opts.tunnelUrl ? [new URL(opts.tunnelUrl).origin] : [];
  const url = new URL(conn.url);
  // A server that sends http on to its own https is still the server the owner chose.
  return url.protocol === "http:" ? [url.origin, `https://${url.hostname}`] : [url.origin];
}

/** APX's own page: the first-run screen, or a panel from one of these origins. */
export function isPanelPage(url: string, origins: readonly string[]): boolean {
  const page = URL.parse(url);
  if (!page) return false;
  if (page.protocol === `${APP_SCHEME}:`) return page.host === "app";
  return isWebUrl(url) && origins.includes(page.origin);
}

/** The frame's real origin, not its address: a sandboxed document served by the core is not the panel. */
export const isPanelFrame = (sender: WebContents, frame: WebFrameMain | null, origins: readonly string[]): boolean =>
  Boolean(frame && frame === sender.mainFrame && origins.includes(frame.origin));

/** APX's own windows stay on APX and open no child windows: web links go to the system browser. */
export function guardPanel(wc: WebContents, origins: () => readonly string[]): void {
  wc.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  const stay = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
    if (event.isMainFrame && !isPanelPage(event.url, origins())) event.preventDefault();
  };
  wc.on("will-navigate", stay);
  wc.on("will-redirect", stay);
}
