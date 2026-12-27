import type { OwnerHat } from "@apx/protocol";
import { Button, EmptyState, Icons, MasterDetail, Menu, PickRow, SearchField } from "@apx/ui";
import { useEffect, useState } from "react";
import { HatIcon, HatMark } from "../common/Hats.tsx";
import { SectionPage } from "../common/SectionPage.tsx";
import { secretary } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { go, nav, useNav } from "../shell/nav.ts";
import { ImportHats } from "./HatCatalog.tsx";
import { HatDetail } from "./HatDetail.tsx";
import { HatEditor } from "./HatEditor.tsx";
import { HatReview } from "./HatReview.tsx";
import { endReview, startReview } from "./review.ts";
import { type HatForm, hatForm, useHats } from "./store.ts";
import "./hats.css";

/** What is being written: a new one (a copy or from nothing), or one that exists. */
type Writing = { hat?: OwnerHat; from?: HatForm };

/** Which ones the list shows, besides one project's. */
const ALL = "all";
const MINE = "mine";

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Hats: every way of working the owner has, how each works and where it is used (DECISIONS.md#d-322). */
export function HatsScreen() {
  const t = useT();
  const { hats, projects, ready } = useHats();
  const [picked, setPicked] = useState<string>();
  const [writing, setWriting] = useState<Writing>();
  const [q, setQ] = useState("");
  const [scope, setScope] = useState(ALL);
  const [importing, setImporting] = useState(false);
  const [review, setReview] = useState<string>();
  const [starting, setStarting] = useState(false);
  const roby = useData((s) => secretary(s.agents)?.name);
  // A link from an agent's card or a chat opens it on one hat, or on a new one.
  const focus = useNav((s) => s.focus);
  useEffect(() => {
    if (!focus?.startsWith("hat:")) return;
    const id = focus.slice(4);
    if (id) setPicked(id);
    setWriting(id ? undefined : {});
    nav.set({ focus: undefined });
  }, [focus]);

  const found = (h: { name: string; description?: string | undefined }) =>
    fold(`${h.name} ${h.description ?? ""}`).includes(fold(q.trim()));
  // A project shows what its agent can put on: its own and the owner's it uses.
  const inScope = (h: OwnerHat) =>
    scope === ALL || (scope === MINE ? !h.project : h.project?.id === scope || h.used_in.some((p) => p.id === scope));
  const shown = hats.filter((h) => inScope(h) && found(h));
  const on = shown.filter((h) => !h.off);
  const mine = on.filter((h) => !h.project);
  const theirs = on.filter((h) => h.project);
  const off = shown.filter((h) => h.off);
  const places = [...new Map([...projects, ...hats.flatMap((h) => h.project ?? [])].map((p) => [p.id, p.name]))];
  const current = hats.find((h) => h.id === picked);

  // Beside a wide list the first one is open from the start; on a phone the list comes first.
  const first = mine[0]?.id ?? theirs[0]?.id;
  useEffect(() => {
    if (!picked && !focus && first && window.matchMedia("(min-width: 1040px)").matches) setPicked(first);
  }, [picked, first, focus]);

  const open = (id: string) => {
    setWriting(undefined);
    setPicked(id);
  };
  const edit = async (hat: OwnerHat, copy: boolean) => {
    const from = await hatForm(hat);
    if (from) setWriting(copy ? { from: { ...from, name: t("hats.copyOf", { name: hat.name }) } } : { hat, from });
  };
  const startOver = async (mine: boolean) => {
    setStarting(true);
    const id = await startReview(mine);
    setStarting(false);
    if (id) setReview(id);
  };

  const row = (h: OwnerHat) => (
    <PickRow
      key={h.id}
      title={h.name}
      description={h.project ? `${h.project.name}${h.description ? ` · ${h.description}` : ""}` : h.description}
      leading={h.look && <HatMark look={h.look} size={36} />}
      muted={h.off}
      selected={!writing && h.id === picked}
      onClick={() => open(h.id)}
    />
  );
  const list = (
    <div className="hatlist">
      {mine.length > 0 && <div className="hatlist__rows">{mine.map(row)}</div>}
      {theirs.length > 0 && (
        <section aria-label={t("hats.ofProjects")}>
          <h2 className="hatlist__title">{t("hats.ofProjects")}</h2>
          <div className="hatlist__rows">{theirs.map(row)}</div>
        </section>
      )}
      {off.length > 0 && (
        <section aria-label={t("hats.offTitle")}>
          <h2 className="hatlist__title">{t("hats.offTitle")}</h2>
          <div className="hatlist__rows">{off.map(row)}</div>
        </section>
      )}
      {ready && !shown.length && (
        <p className="hatlist__none">
          {t(q.trim() ? "hats.noMatch" : scope === ALL || scope === MINE ? "hats.none" : "hats.none.project")}
        </p>
      )}
    </div>
  );
  const detail = writing ? (
    <HatEditor
      key={`${writing.hat?.id ?? "new"}:${writing.from?.name ?? ""}`}
      hat={writing.hat}
      from={writing.from}
      onClose={() => setWriting(undefined)}
      onSaved={open}
    />
  ) : (
    current && (
      <HatDetail
        key={current.id}
        hat={current}
        projects={projects}
        onEdit={() => void edit(current, false)}
        onDuplicate={() => void edit(current, true)}
        onGone={() => setPicked(undefined)}
      />
    )
  );
  return (
    <SectionPage
      className="page--hats"
      label={t("nav.hats")}
      title={t("nav.hats")}
      lead={t("hats.lead")}
      action={
        <div className="hats__actions">
          {roby && hats.length > 0 && (
            <Menu
              align="end"
              items={[
                {
                  label: t("hats.reviewAll"),
                  icon: <Icons.Sparkles size={14} />,
                  onSelect: () => void startOver(false),
                },
                { label: t("hats.reviewMine"), icon: <Icons.Pencil size={14} />, onSelect: () => void startOver(true) },
              ]}
              trigger={
                <Button
                  variant="secondary"
                  title={t("hats.reviewHint", { name: roby })}
                  loading={starting}
                  disabled={Boolean(review)}
                  leadingIcon={<Icons.Sparkles size={14} />}
                >
                  {t("hats.reviewWith", { name: roby })}
                </Button>
              }
            />
          )}
          <Button variant="secondary" leadingIcon={<Icons.Download size={14} />} onClick={() => setImporting(true)}>
            {t("hats.import")}
          </Button>
          <Button title={t("hats.newHint")} leadingIcon={<Icons.Plus size={14} />} onClick={() => setWriting({})}>
            {t("hats.new")}
          </Button>
        </div>
      }
      tabs={
        <SearchField
          size="sm"
          className="secpage__search"
          aria-label={t("hats.search")}
          placeholder={t("hats.search")}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
        />
      }
      {...(places.length
        ? {
            scopes: {
              label: t("hats.filter"),
              value: scope,
              onChange: setScope,
              options: [
                { id: ALL, label: t("hats.filterAll") },
                { id: MINE, label: t("hats.filterMine"), icon: <HatIcon size={14} /> },
                ...places.map(([id, label]) => ({ id, label })),
              ],
            },
          }
        : {})}
    >
      <MasterDetail
        resizeKey="hats"
        listLabel={t("nav.hats")}
        backLabel={t("nav.hats")}
        onBack={() => {
          setWriting(undefined);
          setPicked(undefined);
        }}
        list={list}
        detail={detail || undefined}
        empty={<EmptyState icon={<HatIcon size={22} />}>{t("hats.pick")}</EmptyState>}
      />
      {importing && <ImportHats onClose={() => setImporting(false)} />}
      {review && (
        <HatReview
          key={review}
          threadId={review}
          onClose={() => {
            endReview(review);
            setReview(undefined);
          }}
          onKeep={() => go.thread(review)}
        />
      )}
    </SectionPage>
  );
}
