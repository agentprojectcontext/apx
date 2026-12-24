import "../../../styles/others.css";
import type { Agent, AttentionTool, Result } from "@apx/protocol";
import {
  Badge,
  Button,
  Card,
  ChannelIcon,
  Dialog,
  Icons,
  IntegrationIcon,
  PickRow,
  Skeleton,
  Tag,
  Textarea,
} from "@apx/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { client } from "../../../data/client.ts";
import { notify } from "../../../data/notices.ts";
import { agentGuide, saveAgentGuide } from "../../../data/team.ts";
import { usePack, useT } from "../../../i18n/index.ts";
import { errorText } from "./choice.ts";
import { ToolDialog } from "./ToolDialog.tsx";

type Props = {
  agent: Agent;
  /** How many things it may do, for whoever lists this page. */
  onCount?(n: number): void;
  /** Its personality has a place of its own (an agent made for a channel), so no hats here. */
  noHats?: boolean;
};

function OthersPageBody({ agent, onCount, noHats }: Props) {
  const t = useT();
  const [now, setNow] = useState<Result<"attention.tools">>();
  const [problem, setProblem] = useState("");
  const [open, setOpen] = useState<AttentionTool | "new">();
  const count = useRef(onCount);
  count.current = onCount;
  const load = useCallback(
    () =>
      client
        .call("attention.tools", { agent: agent.id })
        .then((r) => {
          setNow(r);
          count.current?.(r.tools.length);
        })
        .catch((e) => setProblem(errorText(e))),
    [agent.id],
  );
  useEffect(() => void load(), [load]);

  if (problem) return <p className="config__hint is-error">{problem}</p>;
  if (!now) return <Skeleton shape="block" height={240} />;

  const row = (g: AttentionTool) => {
    const off = g.accounts.filter((a) => a.how === "unknown").map((a) => a.label);
    const asks = g.choice.mode === "alone" ? g.accounts.filter((a) => a.how === "asks").map((a) => a.label) : [];
    const less = off.length
      ? t("others.row.unknown", { accounts: off.join(", ") })
      : asks.length
        ? t("others.row.asks", { accounts: asks.join(", ") })
        : undefined;
    return (
      <PickRow
        key={g.id}
        leading={
          g.service_id === "own" ? (
            <Icons.Wrench size={18} />
          ) : (
            <IntegrationIcon id={g.service} name={g.service} size={24} />
          )
        }
        title={g.title}
        description={less ?? (g.service_id === "own" ? t("others.made") : g.service)}
        trailing={
          g.state !== "ready" ? (
            <Badge tone="warning">{t(g.state === "changed" ? "others.changed" : "others.off")}</Badge>
          ) : (
            g.choice.data === "own" && <Tag>{t("others.own")}</Tag>
          )
        }
        onClick={() => setOpen(g)}
      />
    );
  };
  const lane = (mode: "alone" | "ask") => {
    const rows = now.tools.filter((g) => g.choice.mode === mode);
    return (
      <Card variant="soft" padding="sm" className="others__lane">
        <h3 className="others__lanetitle">
          {mode === "alone" ? <Icons.Zap size={16} /> : <Icons.Hand size={16} />}
          {t(mode === "alone" ? "others.alone" : "others.asks")}
        </h3>
        {rows.length ? (
          rows.map(row)
        ) : (
          <p className="others__none">{t(mode === "alone" ? "others.aloneNone" : "others.asksNone")}</p>
        )}
      </Card>
    );
  };

  return (
    <div className="others">
      <section className="others__section">
        <h3 className="others__sectiontitle">{t("others.answers")}</h3>
        {now.accounts.length ? (
          <div className="others__chips">
            {now.accounts.map((a) => (
              <Tag key={a.id} icon={<ChannelIcon channel={a.type} size={14} />}>
                {a.label}
              </Tag>
            ))}
          </div>
        ) : (
          <p className="config__hint">{t("others.answersNone")}</p>
        )}
      </section>
      <section className="others__section">
        <div className="others__lanes">
          {lane("alone")}
          {lane("ask")}
        </div>
        <div className="others__more">
          <p className="config__hint">{t("others.never")}</p>
          <Button leadingIcon={<Icons.Plus />} onClick={() => setOpen("new")}>
            {t("others.add")}
          </Button>
        </div>
      </section>
      {!noHats && <ServingHats agent={agent.id} />}
      <Guide agent={agent.id} />
      {open && (
        <ToolDialog
          agent={agent.id}
          project={agent.project_id}
          had={open === "new" ? undefined : open}
          onSaved={() => void load()}
          onClose={() => setOpen(undefined)}
        />
      )}
    </div>
  );
}

type Hat = Result<"attention.hats">["hats"][number];

/** The hats it may put on for other people, each read before it is used; one of no project has one at a time. */
export function ServingHats({
  agent,
  title,
  hint,
  none,
}: {
  agent: string;
  title?: string;
  hint?: string;
  /** What to say, and do, when there are none. */
  none?: ReactNode;
}) {
  const t = useT();
  const [hats, setHats] = useState<Hat[]>([]);
  const [reading, setReading] = useState<Hat>();
  const load = useCallback(
    () =>
      client
        .call("attention.hats", { agent })
        .then((r) => setHats(r.hats))
        .catch(() => {}),
    [agent],
  );
  useEffect(() => void load(), [load]);
  if (!hats.length) return none;
  const mark = async (h: Hat, serves: boolean) => {
    setReading(undefined);
    try {
      await client.call("attention.hats.mark", { agent, hat: h.id, serves, ...(serves ? { seen: h.seen } : {}) });
    } catch (e) {
      notify(t("error.save", { error: errorText(e) }));
    }
    // What is shown is what there is: its words may be others by now, and one put on takes another's place.
    void load();
  };
  return (
    <section className="others__section">
      <h3 className="others__sectiontitle">{title ?? t("others.hats")}</h3>
      <fieldset className="others__chips" aria-label={title ?? t("others.hats")}>
        {hats.map((h) => (
          <Button
            key={h.id}
            size="sm"
            variant={h.serves ? "primary" : "secondary"}
            aria-pressed={h.serves}
            leadingIcon={h.serves ? <Icons.Check /> : undefined}
            onClick={() => (h.serves ? void mark(h, false) : setReading(h))}
          >
            {h.changed ? t("others.hatChanged", { name: h.name }) : h.name}
          </Button>
        ))}
      </fieldset>
      <p className="config__hint">{hint ?? t("others.hatsHint")}</p>
      {reading && (
        <Dialog
          open
          size="md"
          title={reading.name}
          description={t(reading.changed ? "others.hatChangedHint" : "others.hatRead")}
          closeLabel={t("common.close")}
          onOpenChange={(o) => !o && setReading(undefined)}
          footer={<Button onClick={() => void mark(reading, true)}>{t("others.hatUse")}</Button>}
        >
          <pre className="others__words">{reading.words}</pre>
        </Dialog>
      )}
    </section>
  );
}

/** How it serves, in the owner's words; kept when they leave the field or the page. */
function Guide({ agent }: { agent: string }) {
  const t = useT();
  const [text, setText] = useState<string>();
  const kept = useRef<{ saved: string; now: string }>(undefined);
  useEffect(() => {
    let current = true;
    void agentGuide(agent).then((g) => {
      if (!current || g === undefined) return;
      kept.current = { saved: g, now: g };
      setText(g);
    });
    return () => {
      current = false;
    };
  }, [agent]);
  const save = useCallback(async () => {
    const k = kept.current;
    if (!k || k.saved === k.now) return;
    const before = k.saved;
    k.saved = k.now;
    if (!(await saveAgentGuide(agent, k.now))) k.saved = before;
  }, [agent]);
  useEffect(() => () => void save(), [save]);
  return (
    <section className="others__section">
      <h3 className="others__sectiontitle">{t("others.guide")}</h3>
      <Textarea
        aria-label={t("others.guide")}
        rows={5}
        maxLength={12_000}
        placeholder={t("others.guidePlaceholder")}
        disabled={text === undefined}
        value={text ?? ""}
        onChange={(e) => {
          const v = e.currentTarget.value;
          setText(v);
          if (kept.current) kept.current.now = v;
        }}
        onBlur={() => void save()}
      />
      <p className="config__hint">{t("others.guideHint")}</p>
    </section>
  );
}

/**
 * What an agent does for people who are not the owner: where it answers, what it does alone and what it asks first, the
 * hats it wears for them and how it serves. Everything is kept as it is changed.
 */
export function OthersPage(props: Props) {
  return usePack("team") ? <OthersPageBody {...props} /> : null;
}
