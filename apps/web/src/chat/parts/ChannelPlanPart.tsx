import "../../styles/chat-cards.css";
import "./channel-plan.css";
import type { ChannelPlan } from "@apx/protocol";
import { secureRequestKey } from "@apx/protocol/client";
import { Badge, Button, Icons } from "@apx/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { accountName } from "../../channels/accountName.ts";
import { hoursText } from "../../channels/hoursText.ts";
import { isChannelKind } from "../../channels/kinds.ts";
import { applyPlan } from "../../data/channelSetup.ts";
import { loadChannels, useChannels } from "../../data/channels.ts";
import { client } from "../../data/client.ts";
import { usePack, useT } from "../../i18n/index.ts";
import { ToolDialog } from "../../project/team/others/ToolDialog.tsx";
import { go } from "../../shell/nav.ts";
import { Line, Words } from "./PlanLines.tsx";

type Props = { part: ChannelPlan; threadId: string; messageId: string };
type Does = ChannelPlan["does"][number];

/**
 * How an account will answer people, as the agent proposes it in the chat that sets it up: what goes alone, what asks
 * first, what it will know and what cannot be done. Only this button turns it on (DECISIONS.md#d-347).
 */
export function ChannelPlanPart(props: Props) {
  const cards = usePack("cards");
  const team = usePack("team");
  return cards && team ? <Plan {...props} /> : null;
}

const toolKey = (d: { service: string; tool: string }) => `${d.service}\n${d.tool}`;

function Plan({ part, threadId, messageId }: Props) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const channel = useChannels((s) => s.channels.find((c) => c.id === part.channel));
  useEffect(() => {
    if (!channel) void loadChannels();
  }, [channel]);
  const [allowed, setAllowed] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [deciding, setDeciding] = useState<Does>();
  const attempt = useRef<string>(undefined);
  const open = part.state !== "closed";
  // One the owner decided by hand is allowed on the account, not in the card: the account says it.
  const load = useCallback(() => {
    if (!open) return;
    client
      .call("attention.tools", { channel: part.channel })
      .then((r) =>
        setAllowed(
          new Set(
            r.tools.filter((g) => g.state === "ready").map((g) => toolKey({ service: g.service_id, tool: g.tool })),
          ),
        ),
      )
      .catch(() => {});
  }, [open, part.channel]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: turning it on allows some
  useEffect(load, [load, part.state]);

  const name = channel ? accountName(channel, t) : "";
  if (part.state === "closed")
    return (
      <div className="inputcard chplan chplan--closed">
        <span>{t("chPlan.closed")}</span>
      </div>
    );
  const on = part.state === "on";
  const turnOn = async () => {
    setBusy(true);
    setProblem("");
    attempt.current ??= secureRequestKey();
    const why = await applyPlan(threadId, messageId, part.plan_id, attempt.current);
    attempt.current = undefined;
    setBusy(false);
    if (why) setProblem(why);
  };
  const change = () => {
    const chat = box.current?.closest(".chat") ?? document;
    chat.querySelector<HTMLElement>(".chat__composer textarea")?.focus();
  };

  const row = (d: Does) => {
    const waits = d.state === "look" && !allowed.has(toolKey(d));
    const whose = d.whose && t(d.whose === "own" ? "others.own" : "others.whose.public");
    return (
      <Line
        key={toolKey(d)}
        icon={d.mode === "alone" ? <Icons.Check size={16} /> : <Icons.Hand size={16} />}
        title={d.title}
        detail={waits ? t("chPlan.look") : [d.service_name, whose].filter(Boolean).join(" · ")}
        action={
          waits && (
            <Button size="sm" variant="secondary" onClick={() => setDeciding(d)}>
              {t("chPlan.decide")}
            </Button>
          )
        }
      />
    );
  };
  const a = part.appointments;
  const booking = a && (
    <Line
      key="appointments"
      icon={a.how === "book" ? <Icons.Calendar size={16} /> : <Icons.Hand size={16} />}
      title={t(a.how === "book" ? "chPlan.book" : "chPlan.note")}
      detail={[
        a.hours && hoursText(a.hours, t),
        a.how === "book" && a.minutes && t("chPlan.minutes", { n: a.minutes }),
        a.no_calendar && a.how === "book" && t("chPlan.noCalendar"),
      ]
        .filter(Boolean)
        .join(" · ")}
      action={
        a.no_calendar &&
        a.how === "book" && (
          <Button size="sm" variant="secondary" onClick={() => go.resources("integrations")}>
            {t("chPlan.connect")}
          </Button>
        )
      }
    />
  );
  const web = part.web && (
    <Line
      key="web"
      icon={part.web.who === "off" ? <Icons.X size={16} /> : <Icons.Globe size={16} />}
      title={t(`chPlan.web.${part.web.who}`)}
      detail={part.web.who === "off" ? t("chPlan.web.stays") : sitesText(part.web.sites, t)}
    />
  );
  const names = part.called_by?.names;
  const comments = part.comments && (
    <Line
      key="comments"
      icon={
        part.comments === "alone" ? (
          <Icons.Check size={16} />
        ) : part.comments === "ask" ? (
          <Icons.Hand size={16} />
        ) : (
          <Icons.X size={16} />
        )
      }
      title={t(`chPlan.comments.${part.comments}`)}
      detail={part.comments !== "keep" && channel?.publishes === false ? t("chPlan.comments.noToken") : undefined}
    />
  );
  const alone = [
    ...part.does.filter((d) => d.mode === "alone").map(row),
    ...(part.comments === "alone" ? [comments] : []),
    ...(a?.how === "book" ? [booking] : []),
    ...(web && part.web?.who !== "off" ? [web] : []),
    ...(part.knowledge
      ? [<Words key="knowledge" icon={<Icons.BookOpen size={16} />} title={t("chPlan.knows")} text={part.knowledge} />]
      : []),
  ];
  const asks = [
    ...part.does.filter((d) => d.mode === "ask").map(row),
    ...(part.comments === "ask" ? [comments] : []),
    ...(a?.how === "note" ? [booking] : []),
  ];

  return (
    <div ref={box} className="inputcard chplan">
      <div className="chplan__head">
        <span className="chplan__where">
          <Icons.Users size={14} />
          {name ? t("chPlan.where", { account: name }) : t("chPlan.people")}
        </span>
        {on && (
          <Badge tone="brand" dot>
            {t("chPlan.on")}
          </Badge>
        )}
      </div>
      <h3 className="chplan__title">{t("chPlan.title")}</h3>
      {alone.length > 0 && <Lane title={t("chPlan.alone")}>{alone}</Lane>}
      {asks.length > 0 && <Lane title={t("chPlan.asks")}>{asks}</Lane>}
      {(part.rules || names) && (
        <Lane title={t("chPlan.rules")}>
          {names && (
            <Line
              icon={<Icons.AtSign size={16} />}
              title={t("chPlan.called")}
              detail={names.length ? t("chPlan.called.names", { names: names.join(", ") }) : t("chPlan.called.mention")}
            />
          )}
          {part.rules && (
            <Words icon={<Icons.ListChecks size={16} />} title={t("chPlan.rulesRead")} text={part.rules} />
          )}
        </Lane>
      )}
      <Lane title={t("chPlan.cannot")}>
        {part.web?.who === "off" && web}
        {part.comments === "keep" && comments}
        {part.cannot.map((c) => (
          <Line key={c.what} icon={<Icons.X size={16} />} title={c.what} detail={c.why} />
        ))}
        <Line icon={<Icons.X size={16} />} title={t("chPlan.rest")} detail={t("chPlan.restNever")} />
      </Lane>
      {channel && (channel.owner_only || !channel.enabled) && (
        <p className="chplan__note">
          {t(channel.enabled ? "chPlan.nobody" : "chPlan.off")}{" "}
          <Button
            size="sm"
            variant="link"
            onClick={() => isChannelKind(channel.type) && go.channelSettings(channel.type, channel.id)}
          >
            {t("chPlan.settings")}
          </Button>
        </p>
      )}
      {problem && (
        <p className="inputcard__reason" role="alert">
          {t("chPlan.failed", { error: problem })}
        </p>
      )}
      <div className="chplan__actions">
        {!on && (
          <Button size="sm" loading={busy} onClick={() => void turnOn()}>
            {t("chPlan.turnOn")}
          </Button>
        )}
        <Button size="sm" variant={on ? "secondary" : "ghost"} disabled={busy} onClick={change}>
          {t("chPlan.change")}
        </Button>
      </div>
      {deciding && (
        <ToolDialog
          who={{ channel: part.channel }}
          project={undefined}
          start={{
            service: {
              id: deciding.service,
              name: deciding.service === "own" ? t("others.made") : deciding.service_name,
            },
            tool: deciding.tool,
          }}
          onSaved={load}
          onClose={() => setDeciding(undefined)}
        />
      )}
    </div>
  );
}

/** Where it may look, in one line. */
const sitesText = (sites: NonNullable<ChannelPlan["web"]>["sites"], t: ReturnType<typeof useT>): string =>
  [
    sites?.only.length ? t("chPlan.web.only", { sites: sites.only.join(", ") }) : t("chPlan.web.any"),
    sites?.never.length && t("chPlan.web.never", { sites: sites.never.join(", ") }),
  ]
    .filter(Boolean)
    .join(" · ");

const Lane = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="chplan__lane">
    <h4 className="chplan__lanetitle">{title}</h4>
    {children}
  </section>
);
