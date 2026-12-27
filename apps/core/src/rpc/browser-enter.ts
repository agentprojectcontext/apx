// The owner enters the tab an agent waits for them in, from any screen of theirs, and says when they are done
// (DECISIONS.md#d-348). Answering its card, or pressing Done over the page, both give the tab back.
import { chromeTabId, type TabInfo } from "@apx/protocol";
import { markOwnerSessions, profileOf } from "../domain/browser-sessions.ts";
import type { InputRecord } from "../domain/inputs.ts";
import type { Store } from "../domain/store.ts";
import type { Engine } from "../engine/engine.ts";
import { tabRequest } from "../engine/inputs.ts";
import { conflict, notFound, unauthorized } from "../errors.ts";
import type { Handler } from "./router.ts";

type Browser = {
  "browser.tabs": Handler<"browser.tabs">;
  "browser.open": Handler<"browser.open">;
  "browser.show": Handler<"browser.show">;
  "browser.control": Handler<"browser.control">;
};

const DONE = { es: "Listo", en: "Done" };

export function browserEnterHandlers(d: {
  store: Store;
  browser: Browser;
  respond: Handler<"runs.respond">;
  engine: Pick<Engine, "respond">;
}) {
  const { store, browser } = d;
  const waitingOn = (tab: string): InputRecord | undefined =>
    store.inputs.pending().find((r) => tabRequest(r)?.tab === tab);
  const isOpen = async (tab: string, ctx: Parameters<Handler<"browser.tabs">>[1]): Promise<TabInfo | undefined> =>
    (await browser["browser.tabs"]({}, ctx)).tabs.find((t) => t.tab === tab);

  return {
    "browser.enter": async ({ input }, ctx) => {
      if (ctx.channel || ctx.agent) throw unauthorized("the owner enters an agent's tab from the app");
      const rec = store.inputs.get(input);
      const wanted = rec && tabRequest(rec);
      if (!rec || !wanted) throw notFound(`tab request ${input}`);
      if (store.inputs.status(rec) !== "pending") throw conflict("This request is no longer available.");
      if (wanted.environment === "vm") throw conflict("this page is on the agent's computer: open that one");
      // Their own Chrome shows itself; it is not driven from another screen.
      if (chromeTabId(wanted.tab) !== undefined) {
        await browser["browser.show"]({ tab: wanted.tab }, ctx);
        return { tab: wanted.tab };
      }
      const open = await isOpen(wanted.tab, ctx);
      let tab = open?.tab;
      if (!tab) {
        // It closed while nobody used it: the same page, in the agent's own profile, so what is signed in there serves it.
        const agent = store.agents.get(rec.agent_id);
        const opened = await browser["browser.open"](
          { url: wanted.url, profile: agent ? profileOf(agent) : "shared", by: "operator" },
          ctx,
        );
        tab = opened.tab;
        store.inputs.moveTab(rec.id, tab);
      }
      const agent = store.agents.get(rec.agent_id);
      if (agent) markOwnerSessions(store, profileOf(agent));
      // Handed over already: it is theirs to drive as it is, and says Done over the page.
      if (open?.control.kind !== "handoff") await browser["browser.control"]({ tab, mode: "user" }, ctx);
      return { tab };
    },
    /** Done over the page, or giving the tab back, is the answer to the card that asked for it. */
    "browser.control": async (params, ctx) => {
      const out = await browser["browser.control"](params, ctx);
      const rec = params.mode !== "user" ? waitingOn(params.tab) : undefined;
      if (rec) d.engine.respond(rec.id, { text: DONE[store.settings.get("owner_language") === "en" ? "en" : "es"] });
      return out;
    },
    /** An answer from anywhere (the card, a channel, a voice) also lets go of the tab, so the agent can use it. */
    "runs.respond": async (params, ctx) => {
      const rec = store.inputs.get(params.input);
      const out = await d.respond(params, ctx);
      const tab = rec && tabRequest(rec)?.tab;
      if (tab && chromeTabId(tab) === undefined && !store.settings.read("computer_chats").includes(rec.thread_id)) {
        const info = await isOpen(tab, ctx).catch(() => undefined);
        if (info && (info.control.kind === "user" || info.control.kind === "handoff"))
          await Promise.resolve(browser["browser.control"]({ tab, mode: "done" }, ctx)).catch(() => {});
      }
      return out;
    },
  } satisfies {
    "browser.enter": Handler<"browser.enter">;
    "browser.control": Handler<"browser.control">;
    "runs.respond": Handler<"runs.respond">;
  };
}
