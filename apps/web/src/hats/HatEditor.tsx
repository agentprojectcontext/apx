import type { OwnerHat, SkillInfo } from "@apx/protocol";
import {
  AgentAvatar,
  Button,
  Checkbox,
  ConfirmDialog,
  Field,
  Icons,
  Input,
  Popover,
  SearchField,
  Textarea,
} from "@apx/ui";
import { useEffect, useState } from "react";
import { HAT_SHAPE_NAMES, HatMark, WornHat } from "../common/Hats.tsx";
import { ModelChoicePicker } from "../config/models/ModelPickers.tsx";
import { client } from "../data/client.ts";
import { blobOf } from "../data/identity.ts";
import { choiceLabel, useModels } from "../data/models.ts";
import { notify } from "../data/notices.ts";
import { listSkills } from "../data/resources.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { type HatForm, saveForm } from "./store.ts";

const EMPTY: HatForm = { name: "", description: "", instructions: "", skills: [], shape: "bowler" };

/** Writing a hat: its drawing, its name, what it is for and how to work with it on. */
export function HatEditor({
  hat,
  from,
  imported = false,
  onClose,
  onSaved,
}: {
  hat?: OwnerHat | undefined;
  /** What it starts from: the one being changed, a copy, or a file. */
  from?: HatForm | undefined;
  imported?: boolean | undefined;
  onClose(): void;
  onSaved(id: string): void;
}) {
  const t = useT();
  const [form, setForm] = useState<HatForm>(() => ({
    ...EMPTY,
    ...from,
    shape: from?.shape && HAT_SHAPE_NAMES.includes(from.shape) ? from.shape : EMPTY.shape,
  }));
  const [saving, setSaving] = useState(false);
  const edit = (patch: Partial<HatForm>) => setForm((f) => ({ ...f, ...patch }));
  const agents = useData((s) => s.agents);
  // Drawn on one of the owner's own agents, which is who will wear it.
  const wearer = Object.values(agents).find((a) =>
    hat?.project ? a.project_id === hat.project.id : a.kind === "agent" && a.project_id,
  );
  const blob = wearer && blobOf(wearer);
  const catalog = useModels((s) => s.catalog);
  const config = useModels((s) => s.config);
  const save = async () => {
    setSaving(true);
    const id = await saveForm({ ...form, name: form.name.trim(), description: form.description.trim() }, hat);
    setSaving(false);
    if (id) {
      onClose();
      onSaved(id);
    }
  };
  return (
    <form
      className="hatform"
      aria-label={hat ? t("hats.editTitle", { name: hat.name }) : t("hats.new")}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <header className="hatform__head">
        <h2>{hat ? t("hats.editTitle", { name: hat.name }) : t("hats.new")}</h2>
        <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" loading={saving} disabled={!form.name.trim() || !form.instructions.trim()}>
          {t("common.save")}
        </Button>
      </header>
      {imported && <p className="hatform__alert">{t("hats.importRead")}</p>}
      <div className="hatform__body">
        <div className="hatform__look">
          <div className="hatform__preview">
            <AgentAvatar
              name={wearer?.name ?? "APX"}
              blob={blob}
              size={150}
              animated={false}
              hat={<WornHat look={{ shape: form.shape ?? "bowler" }} blob={blob} />}
            />
          </div>
          <fieldset className="hatform__shapes" aria-label={t("hats.drawing")}>
            {HAT_SHAPE_NAMES.map((shape, i) => (
              // ui: a choice drawn as the hat itself, like the faces of an agent's picker.
              <button
                key={shape}
                type="button"
                className={shape === form.shape ? "hatform__shape is-on" : "hatform__shape"}
                aria-pressed={shape === form.shape}
                aria-label={t("hats.shape", { n: i + 1 })}
                onClick={() => edit({ shape })}
              >
                <HatMark look={{ shape }} size={40} />
              </button>
            ))}
          </fieldset>
        </div>
        <div className="hatform__fields">
          <Field label={t("hats.name")}>
            {(id) => (
              <Input
                id={id}
                maxLength={60}
                value={form.name}
                placeholder={t("hats.namePlaceholder")}
                onChange={(e) => edit({ name: e.currentTarget.value })}
              />
            )}
          </Field>
          <Field label={t("hats.for")}>
            {(id) => (
              <Input
                id={id}
                maxLength={200}
                value={form.description}
                placeholder={t("hats.forPlaceholder")}
                onChange={(e) => edit({ description: e.currentTarget.value })}
              />
            )}
          </Field>
          <Field label={t("hats.how")}>
            {(id) => (
              <Textarea
                id={id}
                rows={11}
                maxLength={30_000}
                value={form.instructions}
                placeholder={t("hats.howPlaceholder")}
                onChange={(e) => edit({ instructions: e.currentTarget.value })}
              />
            )}
          </Field>
          <WriteForMe form={form} onText={(instructions) => edit({ instructions })} />
          <div className="hatform__pair">
            <Field label={t("hats.pickSkills")}>
              <SkillsPick value={form.skills} project={hat?.project?.id} onChange={(skills) => edit({ skills })} />
            </Field>
            <Field label={t("hats.model")}>
              <ModelChoicePicker
                align="end"
                label={t("hats.model")}
                value={form.model ? { model: form.model, router: true } : null}
                text={
                  form.model ? choiceLabel({ model: form.model, router: true }, catalog, config) : t("hats.modelAgent")
                }
                onChange={(choice) => edit({ model: choice?.model })}
              />
            </Field>
          </div>
          <p className="hatform__note">
            <Icons.Info size={14} />
            <span>
              {t("hats.same")}
              {hat && hat.now.serves.length > 0 && (
                <> {t("hats.servesNote", { names: hat.now.serves.map((a) => a.name).join(", ") })}</>
              )}
            </span>
          </p>
        </div>
      </div>
    </form>
  );
}

/** The owner's own AI drafts how it works from what it is for; it never replaces what they wrote without asking. */
function WriteForMe({ form, onText }: { form: HatForm; onText(text: string): void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const about = form.description.trim() || form.name.trim();
  const write = async () => {
    setBusy(true);
    const { instructions } = await client
      .call("hats.draft", { name: form.name.trim(), about })
      .catch(() => ({ instructions: "" }));
    setBusy(false);
    if (instructions) onText(instructions);
    else notify(t("hats.writeNone"));
  };
  return (
    <div className="hatform__write">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        loading={busy}
        disabled={!about}
        leadingIcon={<Icons.Sparkles size={14} />}
        onClick={() => (form.instructions.trim() ? setAsking(true) : void write())}
      >
        {t(busy ? "hats.writing" : "hats.write")}
      </Button>
      <span>{t("hats.writeHint")}</span>
      {asking && (
        <ConfirmDialog
          title={t("hats.rewrite")}
          confirmLabel={t("hats.replace")}
          cancelLabel={t("common.cancel")}
          danger={false}
          onConfirm={() => void write()}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  );
}

/** Which skills the agent is offered with it on; none in particular leaves the agent its own. */
function SkillsPick({
  value,
  project,
  onChange,
}: {
  value: string[];
  project: string | undefined;
  onChange(v: string[]): void;
}) {
  const t = useT();
  const [skills, setSkills] = useState<SkillInfo[]>();
  const [q, setQ] = useState("");
  useEffect(() => {
    let live = true;
    void listSkills(project).then((s) => live && setSkills(s ?? []));
    return () => {
      live = false;
    };
  }, [project]);
  const has = (name: string) => value.some((v) => v.toLowerCase() === name.toLowerCase());
  const names = [
    ...new Map((skills ?? []).map((s) => [s.name, s.description])),
    // One it had that is no longer here can still be taken off.
    ...value.filter((v) => skills && !skills.some((s) => s.name.toLowerCase() === v.toLowerCase())).map((v) => [v, ""]),
  ] as [string, string][];
  const shown = names.filter(([n, d]) => `${n} ${d}`.toLowerCase().includes(q.trim().toLowerCase()));
  const count = value.length;
  return (
    <Popover
      label={t("hats.pickSkills")}
      width={340}
      trigger={
        // ui: the select-like trigger the model picker beside it has.
        <button type="button" className="selectbtn">
          <span className="selectbtn__text">
            {count ? t(count === 1 ? "hats.skillsPicked.one" : "hats.skillsPicked", { n: count }) : t("hats.skillsAll")}
          </span>
          <Icons.ChevronDown size={12} className="selectbtn__chevron" />
        </button>
      }
    >
      <div className="hatskills">
        {names.length ? (
          <>
            <SearchField
              size="sm"
              aria-label={t("common.search")}
              placeholder={t("common.search")}
              value={q}
              onChange={(e) => setQ(e.currentTarget.value)}
            />
            <div className="hatskills__list">
              {shown.map(([name, description]) => (
                <Checkbox
                  key={name}
                  label={name}
                  description={description}
                  checked={has(name)}
                  onCheckedChange={(on) =>
                    onChange(on ? [...value, name] : value.filter((v) => v.toLowerCase() !== name.toLowerCase()))
                  }
                />
              ))}
            </div>
          </>
        ) : (
          <p className="hatform__note">{t("hats.skillsEmpty")}</p>
        )}
      </div>
    </Popover>
  );
}
