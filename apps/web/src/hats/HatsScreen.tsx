import type { OwnerHat } from "@apx/protocol";
import { Button, EmptyState, IconButton, Icons, MasterDetail, PickRow } from "@apx/ui";
import { useEffect, useRef, useState } from "react";
import { HatIcon, HatMark } from "../common/Hats.tsx";
import { SectionPage } from "../common/SectionPage.tsx";
import { notify } from "../data/notices.ts";
import { useT } from "../i18n/index.ts";
import { nav, useNav } from "../shell/nav.ts";
import { readHatFile } from "./file.ts";
import { HatDetail } from "./HatDetail.tsx";
import { HatEditor } from "./HatEditor.tsx";
import { READY, type ReadyId, readyHat } from "./ready.ts";
import { type HatForm, hatForm, saveForm, useHats } from "./store.ts";
import "./hats.css";

/** What is being written: a new one (from a file, a copy or nothing), or one that exists. */
type Writing = { hat?: OwnerHat; from?: HatForm; imported?: boolean };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Hats: every way of working the owner has, how each works and where it is used (DECISIONS.md#d-322). */
export function HatsScreen() {
  const t = useT();
  const { hats, projects, ready } = useHats();
  const [picked, setPicked] = useState<string>();
  const [writing, setWriting] = useState<Writing>();
  const [q, setQ] = useState("");
  const file = useRef<HTMLInputElement>(null);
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
  const shown = hats.filter(found);
  const mine = shown.filter((h) => !h.project);
  const theirs = shown.filter((h) => h.project);
  const has = new Set(hats.flatMap((h) => (h.project ? [] : [fold(h.name)])));
  const offers = (Object.keys(READY) as ReadyId[])
    .map((id) => ({ id, form: readyHat(t, id) }))
    .filter(({ form }) => !has.has(fold(form.name)) && found(form));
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
  const choose = async (f: File | undefined) => {
    if (!f) return;
    const from = f.size < 200_000 ? readHatFile(await f.text(), f.name) : undefined;
    if (from) setWriting({ from, imported: true });
    else notify(t("hats.importError"));
  };
  const add = async (form: HatForm) => {
    const id = await saveForm(form);
    if (id) open(id);
  };

  const row = (h: OwnerHat) => (
    <PickRow
      key={h.id}
      title={h.name}
      description={h.project ? `${h.project.name}${h.description ? ` · ${h.description}` : ""}` : h.description}
      leading={h.look && <HatMark look={h.look} size={36} />}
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
      {ready && offers.length > 0 && (
        <section aria-label={t("hats.ready")}>
          <h2 className="hatlist__title">{t("hats.ready")}</h2>
          <ul className="hatlist__ready">
            {offers.map(({ id, form }) => (
              <li key={id}>
                <HatMark look={{ shape: READY[id] }} size={36} />
                <span className="hatlist__what">
                  <b>{form.name}</b>
                  <span>{form.description}</span>
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={t("hats.addNamed", { name: form.name })}
                  onClick={() => void add(form)}
                >
                  {t("hats.add")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {ready && !shown.length && !offers.length && <p className="hatlist__none">{t("hats.noMatch")}</p>}
    </div>
  );
  const detail = writing ? (
    <HatEditor
      key={`${writing.hat?.id ?? "new"}:${writing.from?.name ?? ""}`}
      hat={writing.hat}
      from={writing.from}
      imported={writing.imported}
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
      action={{ label: t("hats.new"), hint: t("hats.newHint"), onClick: () => setWriting({}) }}
      search={{ value: q, onChange: setQ, placeholder: t("hats.search") }}
      tools={
        <>
          <IconButton
            shape="circle"
            label={t("hats.import")}
            icon={<Icons.Upload size={15} />}
            onClick={() => file.current?.click()}
          />
          {/* ui: the picker of the system itself; the button above opens it. */}
          <input
            ref={file}
            type="file"
            hidden
            accept=".md,.txt,text/plain,text/markdown"
            onChange={(e) => {
              void choose(e.currentTarget.files?.[0]);
              e.currentTarget.value = "";
            }}
          />
        </>
      }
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
    </SectionPage>
  );
}
