// The two tools of the chat that sets up how an account answers people: one looks at what there is, the other shows the
// owner how it would go. Neither changes anything: only the owner's button does (DECISIONS.md#d-347). The super-agent has
// them in its chats with the owner too, for whichever account they name (DECISIONS.md#d-363).
import {
  AppointmentMinutes,
  CHANNEL_DEFAULTS,
  ChannelHours,
  type ChannelPlan,
  ChannelResearch,
  type ChannelSites,
} from "@apx/protocol";
import { commentsOf } from "@apx/protocol/comment-mode";
import { siteOf } from "@apx/protocol/web-sites";
import { z } from "zod";
import type { AttentionOffers } from "../attention-offers.ts";
import { accountHolder, attentionGrants } from "../domain/attention-grants.ts";
import { accountBase, plansIn, setPlan } from "../domain/channel-plans.ts";
import { OWN_SERVICE } from "../domain/own-tools.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import { setsUp, setupOf } from "../domain/serving-agents.ts";
import { newId } from "../domain/sql.ts";
import type { Store } from "../domain/store.ts";
import { onlyVisible } from "../engine/hidden-text.ts";
import type { Google } from "../integrations/google.ts";
import { untrusted } from "./result.ts";
import { defineTool, type Tool } from "./types.ts";

const CHANNEL_SETUP = "channel_setup";
const CHANNEL_PROPOSE = "channel_propose";
export const CHANNEL_SETUP_TOOLS = [CHANNEL_SETUP, CHANNEL_PROPOSE] as const;

type Offer = Awaited<ReturnType<AttentionOffers["offers"]>>["tools"][number];
type Does = ChannelPlan["does"][number];

/** Whether the owner decides something of it by hand first: whose it is, a free input, or a change that stays done. */
const toLook = (o: Offer, mode: Does["mode"]): boolean =>
  !o.suggested ||
  o.needs_proof ||
  // An input it can go without stays closed; one it needs, the owner opens.
  o.params.some((p) => p.required && o.doubts.includes(p.name)) ||
  (mode === "alone" && (o.cannot_undo || o.suggested.data === "told"));

const Account = z
  .string()
  .max(120)
  .optional()
  .describe("The account's id. Not needed in the chat opened to set one up; left out elsewhere, it lists them");

const Sites = z.array(z.string().trim().min(3).max(300)).max(20).default([]);

/** The sites of a proposal as they are kept; one that is not a site is said, never dropped. */
function sitesOf(web: ChannelSites): { sites?: ChannelSites } {
  const kept = (list: string[]) => [
    ...new Set(
      list.map((typed) => {
        const site = siteOf(typed);
        if (!site) throw new Error(`"${typed}" is not a site: write a domain, like github.com`);
        return site;
      }),
    ),
  ];
  const sites = { only: kept(web.only), never: kept(web.never) };
  return sites.only.length || sites.never.length ? { sites } : {};
}

export function channelSetupTools(
  store: Store,
  google: Google | undefined,
  offers: () => AttentionOffers,
  /** Whether an Instagram account has the access token that publishes. */
  canPublish: (channel: string) => boolean,
): Tool[] {
  const when = (thread: { id: string }) => setsUp(store, thread.id);
  const accountIn = (thread: string, asked: string | undefined) => {
    const own = setupOf(store, thread);
    if (!own && !setsUp(store, thread)) throw new Error("this chat no longer sets up an account");
    const all = store.settings.read("channels");
    const id = own ?? asked;
    const account = all.find((c) => c.id === id);
    if (!account) {
      const there = all.map((c) => ({ account: c.id, name: c.label, type: c.type }));
      if (!there.length) throw new Error("no account is connected: the owner connects one in Channels › New channel");
      throw new Error(`say which account, by its id: ${JSON.stringify(there)}`);
    }
    const agent = store.agents.get(account.contacts_agent_id ?? account.agent_id);
    return { account, calendar: Boolean(google?.usable("google-calendar", agent?.project_id)) };
  };
  return [
    defineTool({
      name: CHANNEL_SETUP,
      description:
        "What an account that answers people has now, a WhatsApp, Instagram, Telegram, mail…: what it knows, its rules, hours, appointments, web search, what calls it in groups, the tools allowed for people and the services that could give more. With `service`, that service's tools and how each can be allowed.",
      args: z.object({
        account: Account,
        service: z.string().max(300).optional().describe('A service\'s id from here, or "own"'),
      }),
      effect: "none",
      deadlineMs: 60_000,
      when,
      title: () => "Looked at the account",
      async run({ account: asked, service }, ctx) {
        const { account, calendar } = accountIn(ctx.thread.id, asked);
        const holder = offers().holderOf({ channel: account.id });
        if (service) {
          const { tools, error } = await offers().offers(holder, service);
          if (error) return `could not be reached: ${untrusted("service", { id: service }, error)}`;
          const rows = tools.map((o) => ({
            tool: o.tool,
            title: o.title,
            about: o.description,
            reads: o.reads,
            ...(o.allowed ? { allowed: true } : {}),
            ...(o.blocked
              ? { possible: false }
              : {
                  alone: !o.always_asks,
                  whose: o.suggested?.data === "public" ? "anyone may know it" : "only their own",
                  ...(toLook(o, "ask") ? { owner_decides_first: true } : {}),
                }),
          }));
          return untrusted("service", { id: service }, JSON.stringify(rows));
        }
        const own = offers().offers(holder, OWN_SERVICE);
        return JSON.stringify({
          account: {
            id: account.id,
            name: account.label,
            type: account.type,
            answers_people: account.enabled && !account.owner_only,
          },
          knows: account.knowledge ?? "",
          rules: account.rules ?? "",
          hours: account.hours ?? "any time",
          time_zone: ownerTimeZone(store),
          appointments: {
            how: account.contacts?.appointments ?? "off",
            minutes: account.appointment_minutes ?? 30,
            calendar_connected: calendar,
          },
          web: { who: account.research ?? CHANNEL_DEFAULTS.research, ...account.web_sites },
          ...(account.type === "instagram"
            ? {
                comments: {
                  answers: commentsOf(account.rooms),
                  each_post: "has one chat with everyone's comments on it, and each comment has its own reply under it",
                  can_publish: canPublish(account.id),
                },
              }
            : {}),
          ...(account.rooms && account.type !== "instagram"
            ? {
                called_by: {
                  names: account.rooms.names,
                  groups: account.rooms.rooms.map((r) => ({ name: r.name, answers: r.mode })),
                },
              }
            : {}),
          allowed: attentionGrants(store)
            .of(accountHolder(account.id))
            .map((g) => ({ service: g.service_id, tool: g.tool.name, mode: g.choice.mode })),
          services: offers().services(holder),
          own_tools: (await own).tools.length,
        });
      },
    }),
    defineTool({
      name: CHANNEL_PROPOSE,
      description:
        "Shows the owner a card with how people would be answered on an account, with a button to turn it on. Send the whole of it each time: it replaces the card before. Tools come from channel_setup. `knowledge` and `rules` replace what the account has, so keep what still holds. After it, say in one line that they can turn it on or tell you what to change.",
      args: z.object({
        account: Account,
        tools: z
          .array(
            z.object({
              service: z.string().max(300),
              tool: z.string().max(200),
              mode: z.enum(["alone", "ask"]).describe("ask: the owner says yes each time"),
            }),
          )
          .max(20)
          .default([]),
        appointments: z
          .object({
            how: z.enum(["book", "note"]).describe("book: on the owner's calendar. note: left for them to confirm"),
            minutes: AppointmentMinutes.optional(),
            hours: ChannelHours.pick({ days: true, from: true, to: true })
              .optional()
              .describe("When appointments are given; day 0 is Sunday"),
          })
          .optional(),
        knowledge: z.string().max(12_000).optional().describe("What it knows: prices, address, answers"),
        rules: z.string().max(2000).optional(),
        web: z
          .object({
            who: ChannelResearch.describe("everyone: anyone it answers. owner: only when the owner asks. off: no one"),
            only: Sites.describe("Only these sites; empty: any public one"),
            never: Sites.describe("Never these"),
          })
          .optional()
          .describe(
            'Searching the web and reading public pages (GitHub issues, docs). A site is a domain, or a part of it: "github.com/acme/notes". Replaces what the account has',
          ),
        called_by: z
          .object({ names: z.array(z.string().trim().min(1).max(40)).max(10) })
          .optional()
          .describe(
            "In its groups and channels, answer only when called: an @mention or a reply always counts, and these names when said. Empty: only a real @mention or a reply",
          ),
        comments: z
          .enum(["ask", "alone", "keep"])
          .optional()
          .describe(
            "Instagram only, its public comments. ask: you write each reply and the owner publishes it. alone: you publish it yourself. keep: none is answered. Do not choose alone unless the owner says so",
          ),
        cannot: z
          .array(z.object({ what: z.string().max(200), why: z.string().max(300).optional() }))
          .max(12)
          .default([])
          .describe("What they asked for that nothing here can do yet, and why. Never what they did not ask for"),
      }),
      effect: "none",
      deadlineMs: 120_000,
      when,
      title: () => "Showed how it would answer",
      async run(a, ctx) {
        const { account, calendar } = accountIn(ctx.thread.id, a.account);
        const holder = offers().holderOf({ channel: account.id });
        const booking = a.appointments;
        if (booking?.how === "book" && !(booking.hours ?? account.hours))
          throw new Error("booking needs the days and hours: ask the owner and send appointments.hours");
        const services = new Map(
          offers()
            .services(holder)
            .map((s) => [s.id, s.name]),
        );
        const wanted = new Map(a.tools.map((t) => [`${t.service}\n${t.tool}`, t]));
        const listed = new Map<string, Offer[]>();
        for (const id of new Set(a.tools.map((t) => t.service))) {
          if (id !== OWN_SERVICE && !services.has(id))
            throw new Error(`no service "${id}": take its id from ${CHANNEL_SETUP}`);
          const { tools, error } = await offers().offers(holder, id);
          if (error) throw new Error(`${services.get(id) ?? id} could not be reached now`);
          listed.set(id, tools);
        }
        const does = [...wanted.values()].map((t): Does => {
          const o = listed.get(t.service)?.find((x) => x.tool === t.tool);
          if (!o) throw new Error(`no tool "${t.tool}" in that service`);
          if (o.blocked) throw new Error(`"${t.tool}" cannot be allowed for people: put it in \`cannot\``);
          const mode = o.always_asks ? "ask" : t.mode;
          const had = attentionGrants(store)
            .of(holder.by)
            .find((g) => g.id === o.allowed);
          return {
            service: t.service,
            service_name: services.get(t.service) ?? "",
            tool: o.tool,
            title: onlyVisible(o.title),
            seen: o.seen,
            reads: o.reads,
            mode,
            ...(o.suggested && o.suggested.data !== "told" ? { whose: o.suggested.data } : {}),
            state: had?.choice.mode === mode ? "on" : toLook(o, mode) ? "look" : "ready",
          };
        });
        const clean = (text: string | undefined) => (text === undefined ? undefined : onlyVisible(text).trim());
        const knowledge = clean(a.knowledge);
        const rules = clean(a.rules);
        if (a.called_by && account.type === "instagram")
          throw new Error("called_by is for groups: a comment on Instagram is always for this account");
        if (a.called_by && !account.rooms?.rooms.length)
          throw new Error("this account answers in no group or channel: called_by has nothing to change");
        if (a.comments && account.type !== "instagram")
          throw new Error("comments is for Instagram: this account has none");
        const web = a.web && { who: a.web.who, ...sitesOf(a.web) };
        const names = a.called_by?.names.map((n) => onlyVisible(n).trim().toLowerCase()).filter(Boolean);
        if (!does.length && !booking && !web && !names && !a.comments && knowledge === undefined && rules === undefined)
          throw new Error("nothing to turn on: say what it will do or know");
        const plan: ChannelPlan = {
          type: "channel_plan",
          plan_id: newId("plan"),
          channel: account.id,
          state: "offered",
          base: accountBase(store, account.id),
          does,
          ...(booking ? { appointments: { ...booking, ...(calendar ? {} : { no_calendar: true as const }) } } : {}),
          ...(knowledge === undefined ? {} : { knowledge }),
          ...(rules === undefined ? {} : { rules }),
          ...(web ? { web } : {}),
          ...(a.comments ? { comments: a.comments } : {}),
          ...(names ? { called_by: { names: [...new Set(names)] } } : {}),
          cannot: a.cannot.map((c) => ({
            what: onlyVisible(c.what),
            ...(c.why ? { why: onlyVisible(c.why) } : {}),
          })),
        };
        for (const old of plansIn(store, ctx.thread.id))
          if (old.part.state === "offered" && old.message.run_id !== ctx.run.id)
            setPlan(store, old, { state: "closed" });
        // Two in the same answer are one card: the last.
        ctx.upsertPart((p) => p.type === "channel_plan" && p.state === "offered", plan);
        const look = does.filter((d) => d.state === "look").map((d) => d.title);
        return [
          "shown: the owner turns it on with the card's button. It does not apply before that.",
          ...(look.length ? [`They decide first, on the card, whose things these show: ${JSON.stringify(look)}.`] : []),
          ...(booking?.how === "book" && !calendar
            ? ["Google Calendar is not connected: until they connect it nothing is booked. Tell them."]
            : []),
          ...(a.comments && a.comments !== "keep" && !canPublish(account.id)
            ? [
                "Instagram's access token is missing: replies wait as drafts and none can be published until the owner adds it in this account's settings (Account › Publish replies). Tell them; never ask for it here.",
              ]
            : []),
        ].join(" ");
      },
    }),
  ];
}
