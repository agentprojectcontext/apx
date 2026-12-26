import type { AttentionOffer, AttentionTool, ContactIdentity } from "@apx/protocol";
import { Field, Input, SegmentedControl, Select, Switch } from "@apx/ui";
import type { ReactNode } from "react";
import { useT } from "../../../i18n/index.ts";
import { choiceOf, type Fill, type Form, wantsProof, whoseWays, withWhose, worded } from "./choice.ts";
import type { Holder } from "./holder.ts";
import { useIdentityOptions } from "./identities.ts";
import { ProofField } from "./ProofField.tsx";

/** How one tool is allowed: whose data it touches, how APX knows them, what they may ask and when it goes alone. */
export function ToolForm({
  who,
  service,
  offer,
  had,
  form,
  onChange,
}: {
  who: Holder;
  service: string;
  offer: AttentionOffer;
  /** As it is allowed now, when it is. */
  had: AttentionTool | undefined;
  form: Form;
  onChange(f: Form): void;
}) {
  const t = useT();
  const ways = useIdentityOptions();
  const set = (patch: Partial<Form>) => onChange({ ...form, ...patch });
  const fill = (name: string, f: Fill) => set({ fills: { ...form.fills, [name]: f } });
  const hintOf: Partial<Record<ContactIdentity, string>> = {
    phone: t("others.phoneHint"),
    phone_digits: t("others.phoneHint"),
    email: t("others.emailHint"),
    code: t("others.codeHint"),
  };
  const tied = offer.params.flatMap((p) => {
    const f = form.fills[p.name];
    return f?.by === "who" ? [{ p, from: f.from }] : [];
  });
  const told = form.data === "told";
  const rest = offer.params.filter((p) => told || !p.personal);
  const whose = whoseWays(offer);
  // How it goes on each account was worked out for the way it is allowed now.
  const now = choiceOf(offer, form);
  const asSaved =
    had && JSON.stringify([had.choice.bind, had.choice.proof?.from]) === JSON.stringify([now.bind, now.proof?.from]);
  const labels = (how: "asks" | "unknown") =>
    ((asSaved && had?.accounts) || []).flatMap((a) => (a.how === how ? [a.label] : [])).join(", ");
  const part = (title: string, children: ReactNode, hint?: string) => (
    <section className="others__part">
      <h3 className="others__parttitle">{title}</h3>
      {hint && <p className="config__hint">{hint}</p>}
      {children}
    </section>
  );

  return (
    <div className="others__form">
      {(whose.length > 1 || told) &&
        part(
          t(offer.reads ? "others.whose" : "others.whoseChanges"),
          <>
            {whose.length > 1 && (
              <SegmentedControl
                label={t(offer.reads ? "others.whose" : "others.whoseChanges")}
                value={form.data}
                options={whose.map((value) => ({ value, label: t(`others.whose.${value}`) }))}
                onValueChange={(v) => onChange(withWhose(offer, form, v as Form["data"]))}
              />
            )}
            <p className="config__hint">{t(`others.whoseHint.${form.data}`)}</p>
          </>,
        )}
      {tied.length > 0 &&
        part(
          t("others.knows"),
          tied.map(({ p, from }) => (
            <Known
              key={p.name}
              label={tied.length > 1 ? worded(p.name) : undefined}
              hint={hintOf[from]}
              from={from}
              ways={ways}
              onChange={(v) => fill(p.name, { by: "who", from: v })}
            />
          )),
        )}
      {wantsProof(offer, form) &&
        part(
          t("others.proof"),
          <ProofField
            who={who}
            service={service}
            offer={offer}
            fills={form.fills}
            value={form.proof}
            onChange={(proof, noCountry) => set({ proof, ...(noCountry === undefined ? {} : { noCountry }) })}
          />,
        )}
      {rest.length > 0 &&
        part(
          t("others.asked"),
          rest.map((p) => {
            const f = form.fills[p.name] ?? { by: "none" };
            const loose = !told && f.by === "chat" && offer.doubts.includes(p.name);
            return (
              <Field
                key={p.name}
                label={p.description || worded(p.name)}
                hint={loose ? t("others.askedHint") : undefined}
              >
                <Select
                  label={p.description || worded(p.name)}
                  value={f.by === "none" && p.required ? null : f.by}
                  placeholder={t("others.whoFills")}
                  options={[
                    ...(told && !p.sayable ? [] : [{ value: "chat", label: t("others.openRow") }]),
                    { value: "value", label: t("others.fixedValue") },
                    ...(p.required ? [] : [{ value: "none", label: t("others.notUsed") }]),
                  ]}
                  onValueChange={(by) =>
                    fill(
                      p.name,
                      by === "value"
                        ? { by, value: p.type === "boolean" ? "false" : "" }
                        : { by: by === "chat" ? "chat" : "none" },
                    )
                  }
                />
                {f.by === "value" &&
                  (p.type === "boolean" ? (
                    <Switch
                      label={worded(p.name)}
                      checked={f.value === "true"}
                      onCheckedChange={(on) => fill(p.name, { by: "value", value: String(on) })}
                    />
                  ) : (
                    <Input
                      aria-label={t("others.fixedValue")}
                      placeholder={t("others.fixedValue")}
                      value={f.value}
                      onChange={(e) => fill(p.name, { by: "value", value: e.currentTarget.value })}
                    />
                  ))}
              </Field>
            );
          }),
        )}
      {part(
        t("others.when"),
        <>
          {offer.always_asks ? (
            <p className="config__hint">{t(`others.alwaysAsks.${offer.always_asks}`)}</p>
          ) : (
            <SegmentedControl
              label={t("others.when")}
              value={form.mode}
              options={[
                { value: "alone", label: t("others.alone") },
                { value: "ask", label: t("others.asks") },
              ]}
              onValueChange={(v) => set({ mode: v as Form["mode"] })}
            />
          )}
          {offer.cannot_undo && !offer.always_asks && form.mode === "alone" && (
            <p className="config__hint">{t("others.cannotUndo")}</p>
          )}
          {labels("asks") && form.mode === "alone" && (
            <p className="config__hint">{t("others.on.asks", { accounts: labels("asks") })}</p>
          )}
          {labels("unknown") && (
            <p className="config__hint">{t("others.on.unknown", { accounts: labels("unknown") })}</p>
          )}
          <Field label={t("others.perDay")}>
            {(id) => (
              <Input
                id={id}
                className="others__short"
                type="number"
                min={1}
                max={200}
                value={form.perDay}
                onChange={(e) => set({ perDay: e.currentTarget.value })}
              />
            )}
          </Field>
        </>,
      )}
    </div>
  );
}

/** How one of its answers is tied to who writes; it says which only when there is more than one. */
function Known(o: {
  label: string | undefined;
  hint: string | undefined;
  from: ContactIdentity;
  ways: { value: string; label: string }[];
  onChange(from: ContactIdentity): void;
}) {
  const t = useT();
  const select = (
    <Select
      label={t("others.knows")}
      value={o.from}
      options={o.ways}
      onValueChange={(v) => v && o.onChange(v as ContactIdentity)}
    />
  );
  if (o.label)
    return (
      <Field label={o.label} hint={o.hint}>
        {select}
      </Field>
    );
  return (
    <>
      {select}
      {o.hint && <p className="config__hint">{o.hint}</p>}
    </>
  );
}
