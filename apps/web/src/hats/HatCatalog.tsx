import type { ReadyHat } from "@apx/protocol";
import { Button, Checkbox, Dialog, IconButton, Icons, SearchField, Skeleton } from "@apx/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { HatMark } from "../common/Hats.tsx";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { useT } from "../i18n/index.ts";
import { readHatFile } from "./file.ts";
import { addHats, type HatForm, useHats } from "./store.ts";
import "./hats.css";

const GROUPS = ["build", "design", "sell", "write", "run", "learn", "home"] as const;
const MAX_FILE = 200_000;
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** One that can be added: `key` tells it apart from another with the same name. */
type Offer = HatForm & { key: string; group?: ReadyHat["group"] };

/** The hats ready to add and the ones the owner opened from files: they mark several and add them at once. */
function useCatalog(onAdded?: () => void) {
  const t = useT();
  const { hats } = useHats();
  const [offers, setOffers] = useState<Offer[]>();
  const [files, setFiles] = useState<Offer[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const opened = useRef(0);
  useEffect(() => {
    let live = true;
    client.call("hats.ready", {}).then(
      (r) => live && setOffers(r.hats.map(({ id, ...h }) => ({ skills: [], ...h, key: id }))),
      (e: unknown) => {
        if (!live) return;
        setOffers([]);
        notify(t("hats.error", { error: e instanceof Error ? e.message : String(e) }));
      },
    );
    return () => {
      live = false;
    };
  }, [t]);
  const has = new Set(hats.flatMap((h) => (h.project ? [] : [fold(h.name)])));
  const pick = (key: string, on: boolean) =>
    setPicked((now) => {
      const next = new Set(now);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const read = async (list: readonly File[]) => {
    const wrong: string[] = [];
    const found: Offer[] = [];
    for (const f of list) {
      const form = f.size < MAX_FILE ? readHatFile(await f.text(), f.name) : undefined;
      if (form) found.push({ ...form, key: `file:${++opened.current}` });
      else wrong.push(f.name);
    }
    if (wrong.length) notify(t("hats.importError", { names: wrong.join(", ") }));
    setFiles((now) => [...found, ...now]);
    setPicked((now) => new Set([...now, ...found.map((f) => f.key)]));
  };
  const chosen = [...files, ...(offers ?? [])].filter((o) => picked.has(o.key));
  const add = async () => {
    setBusy(true);
    const ids = await addHats(chosen.map(({ key: _, group: __, ...form }) => form));
    setBusy(false);
    if (!ids) return;
    setPicked(new Set());
    setFiles([]);
    notify(t(ids.length === 1 ? "hats.added.one" : "hats.added", { n: ids.length }), "info");
    onAdded?.();
  };
  return { offers, files, has, picked, pick, read, add, busy, count: chosen.length };
}
type Catalog = ReturnType<typeof useCatalog>;

function AddButton({ catalog }: { catalog: Catalog }) {
  const t = useT();
  const { count, busy, add } = catalog;
  return (
    <Button disabled={!count} loading={busy} onClick={() => void add()}>
      {t(!count ? "hats.addNone" : count === 1 ? "hats.addMany.one" : "hats.addMany", { n: count })}
    </Button>
  );
}

function OpenFiles({ catalog }: { catalog: Catalog }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button variant="secondary" leadingIcon={<Icons.Upload size={14} />} onClick={() => input.current?.click()}>
        {t("hats.openFiles")}
      </Button>
      {/* ui: the picker of the system itself; the button above opens it. */}
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept=".md,.txt,text/plain,text/markdown"
        onChange={(e) => {
          void catalog.read([...(e.currentTarget.files ?? [])]);
          e.currentTarget.value = "";
        }}
      />
    </>
  );
}

function Row({ offer, catalog }: { offer: Offer; catalog: Catalog }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { name } = offer;
  const had = catalog.has.has(fold(name));
  return (
    <li className="hatcat__row">
      <div className="hatcat__line">
        <Checkbox
          checked={catalog.picked.has(offer.key)}
          disabled={had && Boolean(offer.group)}
          onCheckedChange={(on) => catalog.pick(offer.key, on)}
          label={
            <span className="hatcat__what">
              {offer.shape && <HatMark look={{ shape: offer.shape }} size={36} />}
              <span>
                <b>{name}</b>
                <span>{had ? t("hats.have") : offer.description}</span>
              </span>
            </span>
          }
        />
        <IconButton
          size="sm"
          shape="circle"
          label={t(open ? "hats.hide" : "hats.see", { name })}
          aria-expanded={open}
          icon={open ? <Icons.ChevronUp size={15} /> : <Icons.ChevronDown size={15} />}
          onClick={() => setOpen(!open)}
        />
      </div>
      {open && <p className="hatcat__text">{offer.instructions}</p>}
    </li>
  );
}

function Lists({ catalog, q }: { catalog: Catalog; q: string }) {
  const t = useT();
  const { offers, files } = catalog;
  const found = (o: Offer) => fold(`${o.name} ${o.description}`).includes(fold(q.trim()));
  const lists: Array<{ title: string; note?: string; rows: Offer[] }> = [
    { title: t("hats.fromFiles"), note: t("hats.importRead"), rows: files },
    ...GROUPS.map((g) => ({
      title: t(`hats.group.${g}`),
      rows: (offers ?? []).filter((o) => o.group === g && found(o)),
    })),
  ].filter((l) => l.rows.length);
  if (!offers) return <Skeleton shape="block" height={240} />;
  if (!lists.length) return <p className="hatlist__none">{t("hats.noMatch")}</p>;
  return lists.map((l) => (
    <section key={l.title} className="hatcat__group" aria-label={l.title}>
      <h3>{l.title}</h3>
      {l.note && <p className="hatcat__note">{l.note}</p>}
      <ul>
        {l.rows.map((o) => (
          <Row key={o.key} offer={o} catalog={catalog} />
        ))}
      </ul>
    </section>
  ));
}

function Search({ q, onChange }: { q: string; onChange(q: string): void }) {
  const t = useT();
  return (
    <SearchField
      className="hatcat__search"
      aria-label={t("hats.search")}
      placeholder={t("hats.search")}
      value={q}
      onChange={(e) => onChange(e.currentTarget.value)}
    />
  );
}

/** From the Hats page: the ready ones and the ones in files, several at once. */
export function ImportHats({ onClose }: { onClose(): void }) {
  const t = useT();
  const catalog = useCatalog(onClose);
  const [q, setQ] = useState("");
  return (
    <Dialog
      open
      size="lg"
      className="hatcat__dialog"
      onOpenChange={(open) => !open && onClose()}
      title={t("hats.importTitle")}
      description={t("hats.importLead")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <AddButton catalog={catalog} />
        </>
      }
    >
      <div className="hatcat__bar">
        <Search q={q} onChange={setQ} />
        <OpenFiles catalog={catalog} />
      </div>
      <div className="hatcat__scroll">
        <Lists catalog={catalog} q={q} />
      </div>
    </Dialog>
  );
}

/** In the Marketplace: the same ones, as a place to look around. */
export function HatMarket({ head }: { head: ReactNode }) {
  const catalog = useCatalog();
  const [q, setQ] = useState("");
  return (
    <div className="mkt-browse">
      {head}
      <div className="hatcat__bar">
        <Search q={q} onChange={setQ} />
        <OpenFiles catalog={catalog} />
        <AddButton catalog={catalog} />
      </div>
      <div className="hatcat">
        <Lists catalog={catalog} q={q} />
      </div>
    </div>
  );
}
