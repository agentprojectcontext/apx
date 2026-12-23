import type { AttentionOffer, AttentionProof, ContactIdentity, Result } from "@apx/protocol";
import { Button, Field, Icons, Input, PickRow, Select } from "@apx/ui";
import { useState } from "react";
import { client } from "../../../data/client.ts";
import { useT } from "../../../i18n/index.ts";
import { byPhone, errorText, type Fill, pathWords, worded } from "./choice.ts";
import { useIdentityOptions } from "./identities.ts";

type Found = Result<"attention.try">["fields"];

/** Which value of the answer says whose it is: the owner tries it once with a real one and picks it. */
export function ProofField({
  agent,
  service,
  offer,
  fills,
  value,
  onChange,
}: {
  agent: string;
  service: string;
  offer: AttentionOffer;
  fills: Record<string, Fill>;
  value: AttentionProof | undefined;
  /** `noCountry`: the number picked does not say its country. */
  onChange(v: AttentionProof | undefined, noCountry?: boolean): void;
}) {
  const t = useT();
  const ways = useIdentityOptions();
  const [args, setArgs] = useState<Record<string, string>>({});
  const [found, setFound] = useState<Found>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const asked = offer.params.filter((p) => fills[p.name]?.by === "chat");

  const tryIt = async () => {
    setBusy(true);
    setProblem("");
    setFound(undefined);
    const given: Record<string, string | number | boolean> = {};
    for (const p of offer.params) {
      const fill = fills[p.name];
      const raw = (fill?.by === "value" ? fill.value : (args[p.name] ?? "")).trim();
      if (!raw) continue;
      const n = Number(raw);
      const number = p.type === "number" || p.type === "integer";
      given[p.name] = p.type === "boolean" ? raw === "true" : number && Number.isFinite(n) ? n : raw;
    }
    try {
      const r = await client.call("attention.try", { agent, service, tool: offer.tool, seen: offer.seen, args: given });
      if (r.error) setProblem(t("others.tryFailed", { error: r.error }));
      else if (!r.fields.length) setProblem(t("others.tryNothing"));
      else setFound(r.fields);
    } catch (e) {
      setProblem(t("others.tryFailed", { error: errorText(e) }));
    } finally {
      setBusy(false);
    }
  };

  if (value) {
    const phone = byPhone(value.from);
    return (
      <div className="others__proof">
        <div className="others__picked">
          <Icons.ShieldCheck size={16} aria-hidden="true" />
          <span className="others__pickedtext">{t("others.picked", { field: pathWords(value.path) })}</span>
          <Button size="sm" variant="ghost" onClick={() => onChange(undefined)}>
            {t("others.pickAgain")}
          </Button>
        </div>
        <Field label={t("others.knows")} hint={value.from === "code" ? t("others.codeHint") : undefined}>
          <Select
            label={t("others.knows")}
            value={value.from}
            options={ways}
            onValueChange={(from) => from && onChange({ path: value.path, from: from as ContactIdentity })}
          />
        </Field>
        {phone && (
          <Field label={t("others.country")} hint={t("others.countryHint")}>
            {(id) => (
              <Input
                id={id}
                className="others__short"
                inputMode="numeric"
                maxLength={3}
                value={value.country ?? ""}
                onChange={(e) => {
                  const country = e.currentTarget.value.replace(/\D/g, "").replace(/^0+/, "");
                  onChange({ path: value.path, from: value.from, ...(country ? { country } : {}) });
                }}
              />
            )}
          </Field>
        )}
        <p className="config__hint">{t("others.proofDone")}</p>
      </div>
    );
  }
  return (
    <div className="others__proof">
      <p className="config__hint">{t("others.proofHint")}</p>
      <form
        className="others__try"
        onSubmit={(e) => {
          e.preventDefault();
          void tryIt();
        }}
      >
        {asked.map((p) => (
          <Input
            key={p.name}
            aria-label={p.description || worded(p.name)}
            placeholder={p.description || worded(p.name)}
            value={args[p.name] ?? ""}
            onChange={(e) => setArgs({ ...args, [p.name]: e.currentTarget.value })}
          />
        ))}
        <Button
          type="submit"
          variant="secondary"
          loading={busy}
          disabled={asked.some((p) => p.required && !args[p.name]?.trim())}
        >
          {t("others.try")}
        </Button>
      </form>
      {problem && (
        <p className="config__hint is-error" role="alert">
          {problem}
        </p>
      )}
      {found && (
        <fieldset className="others__found">
          <legend className="others__foundlabel">{t("others.pickField")}</legend>
          {found.map((f) => (
            <PickRow
              key={f.path.join("/")}
              title={f.value}
              description={pathWords(f.path)}
              trailing={<Icons.ChevronRight size={14} aria-hidden="true" />}
              onClick={() => onChange({ path: f.path, from: f.whose ?? "code" }, !/^\s*(\+|00)/.test(f.value))}
            />
          ))}
        </fieldset>
      )}
    </div>
  );
}
