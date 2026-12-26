import type { AttentionOffer, AttentionTool, OwnTool, Result } from "@apx/protocol";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Icons,
  IntegrationIcon,
  PickRow,
  SearchField,
  Skeleton,
  Tag,
} from "@apx/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { client } from "../../../data/client.ts";
import { useT } from "../../../i18n/index.ts";
import { choiceOf, errorText, type Form, formOf, gapOf, worded } from "./choice.ts";
import { type Holder, ownOf } from "./holder.ts";
import { MadeOf } from "./MadeOf.tsx";
import { MakeForm } from "./MakeForm.tsx";
import { ToolForm } from "./ToolForm.tsx";

/** The service id of what the owner made (`attention.offers`). */
const MADE = "own";

type Service = { id: string; name: string; project?: string | undefined };
type Step =
  | { at: "services" }
  | { at: "tools"; service: Service }
  | { at: "form"; service: Service; offer: AttentionOffer }
  | { at: "make"; tool?: OwnTool };

/** Picks something the agent may do for other people, from what is connected or made, and says how; or changes one. */
export function ToolDialog({
  who,
  project,
  had,
  start,
  onSaved,
  onClose,
}: {
  who: Holder;
  /** The agent's, when it belongs to one. */
  project: string | undefined;
  /** The one being looked at; without it, the dialog starts at the list of services. */
  had?: AttentionTool | undefined;
  /** Opens straight on this one, not allowed yet. */
  start?: { service: Service; tool: string } | undefined;
  onSaved(): void;
  onClose(): void;
}) {
  const t = useT();
  const made: Service = { id: MADE, name: t("others.made") };
  const [step, setStep] = useState<Step>(
    had
      ? { at: "tools", service: { id: had.service_id, name: had.service } }
      : start
        ? { at: "tools", service: start.service }
        : { at: "services" },
  );
  const [services, setServices] = useState<Result<"attention.services">>();
  const [offers, setOffers] = useState<Result<"attention.offers">>();
  const [mine, setMine] = useState<OwnTool[]>([]);
  const [q, setQ] = useState("");
  const [form, setForm] = useState<Form>();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  // Only the last service opened answers: a slow one does not land over it.
  const asked = useRef("");

  const open = (service: Service, tool?: string) => {
    setStep({ at: "tools", service });
    setOffers(undefined);
    setQ("");
    setProblem("");
    asked.current = service.id;
    client
      .call("attention.offers", { ...who, service: service.id })
      .catch((e): Result<"attention.offers"> => ({ tools: [], error: errorText(e) }))
      .then((r) => {
        if (asked.current !== service.id) return;
        setOffers(r);
        const offer = tool === undefined ? undefined : r.tools.find((x) => x.tool === tool);
        if (offer) pick(service, offer);
      });
    if (service.id === MADE)
      client
        .call("own_tools.list", ownOf(who))
        .then((r) => setMine(r.tools))
        .catch(() => {});
  };
  const pick = (service: Service, offer: AttentionOffer) => {
    setForm(formOf(offer, had?.tool === offer.tool && had.service_id === service.id ? had : undefined));
    setProblem("");
    setStep({ at: "form", service, offer });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it opens on is decided once
  useEffect(() => {
    if (had) open({ id: had.service_id, name: had.service }, had.tool);
    else if (start) open(start.service, start.tool);
    else
      client
        .call("attention.services", who)
        .then(setServices)
        .catch((e) => setProblem(errorText(e)));
  }, []);

  const save = async () => {
    if (step.at !== "form" || !form) return;
    setSaving(true);
    setProblem("");
    try {
      await client.call("attention.allow", {
        ...who,
        service: step.service.id,
        tool: step.offer.tool,
        seen: step.offer.seen,
        choice: choiceOf(step.offer, form),
      });
      onSaved();
      onClose();
    } catch (e) {
      setProblem(t("others.saveFailed", { error: errorText(e) }));
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!had) return;
    setSaving(true);
    try {
      await client.call("attention.remove", { ...who, id: had.id });
      onSaved();
      onClose();
    } catch (e) {
      setProblem(errorText(e));
      setSaving(false);
    }
  };

  /** What it is made of, for one the owner made. */
  const own = step.at === "form" && step.service.id === MADE ? mine.find((m) => m.slug === step.offer.tool) : undefined;
  const gap = step.at === "form" && form ? gapOf(step.offer, form) : undefined;
  const gapText = (): string => {
    if (!gap || step.at !== "form") return "";
    if (gap.kind === "country") return t("others.needsCountry");
    if (gap.kind === "proof") return t("others.needsProof");
    if (gap.kind === "reads") return t("others.needsReads");
    if (gap.kind === "times") return t("others.needsTimes");
    const p = step.offer.params.find((x) => x.name === gap.param);
    return t("others.needsOpen", { field: p?.description || worded(gap.param) });
  };

  const icon = (s: Service, size = 28) =>
    s.id === MADE ? <Icons.Wrench size={size - 8} /> : <IntegrationIcon id={s.name} name={s.name} size={size} />;
  const list = (service: Service): ReactNode => {
    if (!offers) return <Skeleton shape="block" height={160} />;
    if (offers.error) return <EmptyState variant="plain">{t("others.failed")}</EmptyState>;
    const words = q.trim().toLowerCase();
    const shown = offers.tools.filter((x) => `${x.title} ${x.description ?? ""}`.toLowerCase().includes(words));
    return (
      <>
        {offers.tools.length > 7 && (
          <SearchField
            aria-label={t("others.search")}
            placeholder={t("others.search")}
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
          />
        )}
        {!shown.length && (
          <EmptyState variant="plain">
            {t(offers.tools.length ? "others.noMatch" : service.id === MADE ? "others.madeNone" : "others.empty")}
          </EmptyState>
        )}
        <div className="others__list">
          {shown.map((x) => (
            <PickRow
              key={x.tool}
              title={x.title}
              description={x.blocked ? t("others.blocked") : x.description}
              muted={Boolean(x.blocked)}
              trailing={
                x.allowed ? (
                  <Badge tone="brand">{t("others.has")}</Badge>
                ) : (
                  <Tag>{t(x.reads ? "others.reads" : "others.changes")}</Tag>
                )
              }
              {...(x.blocked ? {} : { onClick: () => pick(service, x) })}
            />
          ))}
        </div>
        {service.id === MADE && (
          <Button variant="secondary" leadingIcon={<Icons.Plus />} onClick={() => setStep({ at: "make" })}>
            {t("others.make")}
          </Button>
        )}
      </>
    );
  };
  const body = (): ReactNode => {
    if (step.at === "make")
      return (
        <MakeForm
          who={who}
          project={project}
          tool={step.tool}
          onDone={(slug) => (slug ? open(made, slug) : open(made))}
          onBack={() => open(made)}
        />
      );
    if (step.at === "tools") return list(step.service);
    if (step.at === "form" && form)
      return (
        <>
          {had?.state === "changed" && <p className="config__hint">{t("others.changedHint")}</p>}
          {own && <MadeOf tool={own} />}
          <ToolForm who={who} service={step.service.id} offer={step.offer} had={had} form={form} onChange={setForm} />
        </>
      );
    if (!services) return problem ? null : <Skeleton shape="block" height={160} />;
    return (
      <div className="others__list">
        {[{ ...made, about: t("others.madeHint") }, ...services.services].map((x) => (
          <PickRow
            key={x.id}
            leading={icon(x)}
            title={x.name}
            description={"about" in x ? x.about : x.project}
            trailing={<Icons.ChevronRight size={16} aria-hidden="true" />}
            onClick={() => open(x)}
          />
        ))}
        {!services.services.length && <p className="config__hint">{t("others.noServices")}</p>}
      </div>
    );
  };

  const title =
    step.at === "form"
      ? step.offer.title
      : step.at === "tools"
        ? step.service.name
        : t(step.at === "make" ? "others.makeTitle" : "others.addTitle");
  const description =
    step.at === "form"
      ? step.offer.description
      : step.at === "services"
        ? t("others.addHint")
        : step.at === "make"
          ? t("others.makeHint")
          : undefined;
  const back = () => {
    if (step.at === "form") setStep({ at: "tools", service: step.service });
    else {
      asked.current = "";
      setStep({ at: "services" });
    }
  };
  return (
    <Dialog
      open
      size="md"
      className="others__dialog"
      title={title}
      {...(description ? { description } : {})}
      closeLabel={t("common.close")}
      onOpenChange={(o) => !o && onClose()}
      footer={
        step.at === "services" || step.at === "make" ? undefined : (
          <>
            {had ? (
              <Button variant="ghost" className="others__footstart" disabled={saving} onClick={() => void remove()}>
                {t("others.remove")}
              </Button>
            ) : (
              <Button variant="ghost" className="others__footstart" onClick={back}>
                {t("others.back")}
              </Button>
            )}
            {step.at === "form" && own && (
              <Button variant="secondary" disabled={saving} onClick={() => setStep({ at: "make", tool: own })}>
                {t("others.edit")}
              </Button>
            )}
            {step.at === "form" && (
              <Button loading={saving} disabled={Boolean(gap)} onClick={() => void save()}>
                {t(had ? "common.save" : "others.addThis")}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="others__body">
        {body()}
        {step.at === "form" && gap && <p className="config__hint">{gapText()}</p>}
        {problem && (
          <p className="config__hint is-error" role="alert">
            {problem}
          </p>
        )}
      </div>
    </Dialog>
  );
}
