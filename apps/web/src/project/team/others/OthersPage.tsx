import "../../../styles/others.css";
import type { Agent, AttentionTool, Result } from "@apx/protocol";
import { Button, Card, ChannelIcon, Dialog, Icons, Skeleton, Tag, Textarea } from "@apx/ui";
import type { HatLook } from "@apx/ui/hats";
import { useCallback, useEffect, useRef, useState } from "react";
import { HatMark } from "../../../common/Hats.tsx";
import { client } from "../../../data/client.ts";
import { notify } from "../../../data/notices.ts";
import { useData } from "../../../data/state.ts";
import { agentGuide, saveAgentGuide } from "../../../data/team.ts";
import { usePack, useT } from "../../../i18n/index.ts";
import { errorText } from "./choice.ts";
import { ToolDialog } from "./ToolDialog.tsx";
import { ToolRow } from "./ToolRow.tsx";

type Props = {
  agent: Agent;
  /** How many things it may do, for whoever lists this page. */
  onCount?(n: number): void;
  /** How it is with people has a place of its own (an agent made for a channel): neither its words nor hats here. */
  ownPlace?: boolean;
};

function OthersPageBody({ agent, onCount, ownPlace }: Props) {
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

  const lane = (mode: "alone" | "ask") => {
    const rows = now.tools.filter((g) => g.choice.mode === mode);
    return (
      <Card variant="soft" padding="sm" className="others__lane">
        <h3 className="others__lanetitle">
          {mode === "alone" ? <Icons.Zap size={16} /> : <Icons.Hand size={16} />}
          {t(mode === "alone" ? "others.alone" : "others.asks")}
        </h3>
        {rows.length ? (
          rows.map((g) => <ToolRow key={g.id} tool={g} onClick={() => setOpen(g)} />)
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
      {!ownPlace && (
        <>
          <ServingHats agent={agent.id} />
          <Guide agent={agent.id} />
        </>
      )}
      {open && (
        <ToolDialog
          who={{ agent: agent.id }}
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

/** A hat's drawing, and a check when it is on. */
function ServingMark({ on, look }: { on: boolean; look: HatLook | undefined }) {
  return (
    <>
      {on && <Icons.Check />}
      {look && <HatMark look={look} size={20} />}
    </>
  );
}

/** The hats it may put on for other people, each read before it is used. */
function ServingHats({ agent }: { agent: string }) {
  const t = useT();
  const [hats, setHats] = useState<Hat[]>([]);
  const [reading, setReading] = useState<Hat>();
  const former = useData((s) => s.former);
  const load = useCallback(
    () =>
      client
        .call("attention.hats", { agent })
        .then((r) => setHats(r.hats))
        .catch(() => {}),
    [agent],
  );
  useEffect(() => void load(), [load]);
  if (!hats.length) return null;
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
      <h3 className="others__sectiontitle">{t("others.hats")}</h3>
      <fieldset className="others__chips" aria-label={t("others.hats")}>
        {hats.map((h) => (
          <Button
            key={h.id}
            size="sm"
            variant={h.serves ? "primary" : "secondary"}
            aria-pressed={h.serves}
            leadingIcon={<ServingMark on={h.serves} look={former[h.id]?.look} />}
            onClick={() => (h.serves ? void mark(h, false) : setReading(h))}
          >
            {h.changed ? t("others.hatChanged", { name: h.name }) : h.name}
          </Button>
        ))}
      </fieldset>
      <p className="config__hint">{t("others.hatsHint")}</p>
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
