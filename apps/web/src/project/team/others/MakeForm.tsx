import type { OwnTool, OwnToolDraft, OwnToolEffect, Result } from "@apx/protocol";
import { Button, EmptyState, Field, IconButton, Icons, Input, SegmentedControl, Select } from "@apx/ui";
import { useEffect, useState } from "react";
import { client } from "../../../data/client.ts";
import { useData } from "../../../data/state.ts";
import { useT } from "../../../i18n/index.ts";
import { errorText, worded } from "./choice.ts";
import { type Holder, ownOf } from "./holder.ts";

type Flows = Result<"own_tools.list">["flows"];
type Input_ = OwnToolDraft["inputs"][number];
const EFFECTS: readonly OwnToolEffect[] = ["reads", "undoable", "for_good"];

/** An input's name as a script reads it: "Número de pedido" → "numero_de_pedido". */
const asName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[_\d]+|_+$/g, "")
    .slice(0, 60);

/** Turns a Flow or a file of a project into something the agent can use. */
export function MakeForm({
  who,
  project,
  tool,
  onDone,
  onBack,
}: {
  who: Holder;
  project: string | undefined;
  tool: OwnTool | undefined;
  /** With the one made or changed; without, it was removed. */
  onDone(slug?: string): void;
  onBack(): void;
}) {
  const t = useT();
  const projects = useData((s) => s.projects);
  const [flows, setFlows] = useState<Flows>();
  const [name, setName] = useState(tool?.name ?? "");
  const [about, setAbout] = useState(tool?.about ?? "");
  const [kind, setKind] = useState<"flow" | "file">(tool?.from.kind ?? "flow");
  const [flow, setFlow] = useState(tool?.from.kind === "flow" ? tool.from.flow : "");
  const [home, setHome] = useState(tool?.from.kind === "file" ? tool.from.project : (project ?? ""));
  const [file, setFile] = useState(tool?.from.kind === "file" ? tool.from.file : "");
  const [inputs, setInputs] = useState<Input_[]>(tool?.inputs ?? []);
  const [effect, setEffect] = useState<OwnToolEffect>(tool?.effect ?? "reads");
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the same one while it is open
  useEffect(() => {
    client
      .call("own_tools.list", ownOf(who))
      .then((r) => setFlows(r.flows))
      .catch((e) => setProblem(errorText(e)));
  }, []);

  const chosen = flows?.find((f) => f.id === flow);
  // Its steps say what it does at least; only of a command or a call may the owner say less.
  const least = kind === "flow" && chosen && !chosen.effect_open ? EFFECTS.indexOf(chosen.effect) : 0;
  const pickFlow = (id: string) => {
    const f = flows?.find((x) => x.id === id);
    if (!f) return;
    setFlow(id);
    setInputs(f.inputs.map((n) => ({ name: n, about: "", required: true })));
    setEffect(f.effect);
    if (!name) setName(f.name);
  };
  const add = () => {
    const n = asName(adding);
    if (n && !inputs.some((i) => i.name === n))
      setInputs([...inputs, { name: n, about: adding.trim(), required: true }]);
    setAdding("");
  };
  const ready = name.trim() && (kind === "flow" ? flow : home && file.trim());
  const run = async (what: () => Promise<string | undefined>) => {
    setBusy(true);
    setProblem("");
    try {
      onDone(await what());
    } catch (e) {
      setProblem(t("others.saveFailed", { error: errorText(e) }));
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      const draft: OwnToolDraft = {
        name: name.trim(),
        about: about.trim(),
        from: kind === "flow" ? { kind, flow } : { kind, project: home, file: file.trim() },
        inputs,
        effect,
      };
      const r = await client.call("own_tools.set", {
        ...ownOf(who),
        ...(tool ? { slug: tool.slug } : {}),
        tool: draft,
      });
      return r.tool.slug;
    });
  const remove = () =>
    run(async () => {
      if (tool) await client.call("own_tools.remove", { slug: tool.slug });
      return undefined;
    });

  return (
    <div className="others__form">
      <Field label={t("others.name")}>
        {(id) => (
          <Input
            id={id}
            maxLength={80}
            placeholder={t("others.namePlaceholder")}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
        )}
      </Field>
      <Field label={t("others.about")}>
        {(id) => (
          <Input
            id={id}
            maxLength={600}
            placeholder={t("others.aboutPlaceholder")}
            value={about}
            onChange={(e) => setAbout(e.currentTarget.value)}
          />
        )}
      </Field>
      <Field label={t("others.from")}>
        <SegmentedControl
          label={t("others.from")}
          value={kind}
          options={[
            { value: "flow", label: t("others.fromFlow") },
            { value: "file", label: t("others.fromFile") },
          ]}
          onValueChange={(v) => {
            setKind(v as "flow" | "file");
            setInputs([]);
            setFlow("");
          }}
        />
      </Field>
      {kind === "flow" &&
        (flows && !flows.length ? (
          <EmptyState variant="plain">{t("others.flowNone")}</EmptyState>
        ) : (
          <Field label={t("others.flow")}>
            <Select
              label={t("others.flow")}
              value={flow || null}
              placeholder={t("others.flow")}
              options={(flows ?? []).map((f) => ({ value: f.id, label: f.name }))}
              onValueChange={(v) => v && pickFlow(v)}
            />
          </Field>
        ))}
      {kind === "file" && (
        <>
          {!project && (
            <Field label={t("others.project")}>
              <Select
                label={t("others.project")}
                value={home || null}
                placeholder={t("others.project")}
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
                onValueChange={(v) => v && setHome(v)}
              />
            </Field>
          )}
          <Field label={t("others.file")} hint={t("others.fileHint")}>
            {(id) => (
              <Input
                id={id}
                placeholder={t("others.filePlaceholder")}
                value={file}
                onChange={(e) => setFile(e.currentTarget.value)}
              />
            )}
          </Field>
        </>
      )}
      {(kind === "file" || inputs.length > 0) && (
        <Field label={t("others.inputs")}>
          <div className="others__inputs">
            {inputs.map((i) => (
              <div key={i.name} className="others__input">
                <span className="others__inputname">{i.name}</span>
                <Input
                  aria-label={`${worded(i.name)}: ${t("others.inputAbout")}`}
                  placeholder={t("others.inputAbout")}
                  maxLength={300}
                  value={i.about}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setInputs(inputs.map((x) => (x.name === i.name ? { ...x, about: v } : x)));
                  }}
                />
                {kind === "file" && (
                  <IconButton
                    label={t("others.inputRemove", { name: i.name })}
                    icon={<Icons.X size={16} />}
                    onClick={() => setInputs(inputs.filter((x) => x.name !== i.name))}
                  />
                )}
              </div>
            ))}
            {kind === "file" && (
              <form
                className="others__try"
                onSubmit={(e) => {
                  e.preventDefault();
                  add();
                }}
              >
                <Input
                  aria-label={t("others.inputAbout")}
                  placeholder={t("others.inputAbout")}
                  maxLength={300}
                  value={adding}
                  onChange={(e) => setAdding(e.currentTarget.value)}
                />
                <Button type="submit" variant="secondary" disabled={!asName(adding)}>
                  {t("others.inputAdd")}
                </Button>
              </form>
            )}
          </div>
        </Field>
      )}
      {(kind === "file" || chosen) && (
        <Field
          label={t("others.does")}
          hint={kind === "flow" && effect === "undoable" ? t("others.addsOnly") : undefined}
        >
          <Select
            label={t("others.does")}
            value={effect}
            options={EFFECTS.filter((_, n) => n >= least).map((value) => ({ value, label: t(`others.does.${value}`) }))}
            onValueChange={(v) => v && setEffect(v as OwnToolEffect)}
          />
        </Field>
      )}
      {problem && (
        <p className="config__hint is-error" role="alert">
          {problem}
        </p>
      )}
      <div className="others__actions">
        <Button variant="ghost" disabled={busy} onClick={onBack}>
          {t("others.back")}
        </Button>
        {tool && (
          <Button variant="ghost" disabled={busy} onClick={() => void remove()}>
            {t("others.delete")}
          </Button>
        )}
        <Button className="others__next" loading={busy} disabled={!ready} onClick={() => void save()}>
          {t("others.next")}
        </Button>
      </div>
    </div>
  );
}
