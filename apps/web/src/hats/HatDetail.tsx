import type { HatPlace, OwnerHat } from "@apx/protocol";
import {
  Button,
  ConfirmDialog,
  IconButton,
  Icons,
  MarkdownView,
  Menu,
  type MenuEntry,
  ProjectTile,
  Skeleton,
} from "@apx/ui";
import { useEffect, useRef, useState } from "react";
import { HatMark } from "../common/Hats.tsx";
import { projectInitial, projectTone } from "../data/identity.ts";
import { choiceLabel, useModels } from "../data/models.ts";
import { notify } from "../data/notices.ts";
import { type MessageKey, type T, useT } from "../i18n/index.ts";
import { hatFile } from "./file.ts";
import { deleteHat, type HatForm, hatForm, keepHat, setHatIn, turnHat } from "./store.ts";

const USED = ["chats", "tasks", "routines"] as const;

/** What goes on without a hat, in words; empty when nothing works with it. */
function usedWords(t: T, hat: OwnerHat): string {
  return USED.flatMap((k) => {
    const n = hat.now[k];
    const key: MessageKey = n === 1 ? `hats.used.${k}.one` : `hats.used.${k}`;
    return n ? [t(key, { n })] : [];
  }).join(", ");
}

function download(form: HatForm) {
  const url = URL.createObjectURL(new Blob([hatFile(form)], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${form.name.replaceAll(/[\\/:*?"<>|]+/g, " ").trim()}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One hat: how it works, what it uses and the projects whose agent may put it on. */
export function HatDetail({
  hat,
  projects,
  onEdit,
  onDuplicate,
  onGone,
}: {
  hat: OwnerHat;
  projects: HatPlace[];
  onEdit(): void;
  onDuplicate(): void;
  onGone(): void;
}) {
  const t = useT();
  const catalog = useModels((s) => s.catalog);
  const config = useModels((s) => s.config);
  const [form, setForm] = useState<HatForm>();
  const [deleting, setDeleting] = useState(false);
  // Read again when any of it was saved.
  useEffect(() => {
    let live = true;
    void hatForm(hat).then((f) => live && setForm(f));
    return () => {
      live = false;
    };
  }, [hat]);

  const free = projects.filter((p) => !hat.used_in.some((u) => u.id === p.id));
  const used = usedWords(t, hat);
  const { project } = hat;
  const takeOut = async () => {
    if (!project || !(await keepHat(hat.id, false))) return;
    onGone();
    notify(t("hats.takenOut", { name: hat.name, project: project.name }), "info", {
      label: t("hats.undo"),
      run: () => void keepHat(hat.id, true),
    });
  };
  const turn = async () => {
    if (!(await turnHat(hat.id, !hat.off)) || hat.off) return;
    notify(t("hats.turnedOff", { name: hat.name }), "info", {
      label: t("hats.undo"),
      run: () => void turnHat(hat.id, false),
    });
  };
  const items: MenuEntry[] = [
    {
      label: t(hat.off ? "hats.on" : "hats.off"),
      icon: <Icons.Power size={14} />,
      onSelect: () => void turn(),
    },
    {
      label: t("hats.export"),
      icon: <Icons.Download size={14} />,
      disabled: !form,
      onSelect: () => form && download(form),
    },
    { type: "separator" },
    {
      label: project ? t("hats.takeOut", { project: project.name }) : t("hats.delete"),
      icon: <Icons.Trash2 size={14} />,
      danger: true,
      onSelect: () => (project ? void takeOut() : setDeleting(true)),
    },
  ];
  return (
    <article className="hatview" aria-label={hat.name}>
      <header className="hatview__head">
        {hat.look && <HatMark look={hat.look} size={128} />}
        <div className="hatview__who">
          <h2>{hat.name}</h2>
          {hat.description && <p>{hat.description}</p>}
          {hat.off && <p className="hatview__off">{t("hats.offNote")}</p>}
          <div className="hatview__actions">
            <Button onClick={onEdit}>{t("hats.edit")}</Button>
            <Button variant="secondary" leadingIcon={<Icons.Copy size={14} />} onClick={onDuplicate}>
              {t("hats.duplicate")}
            </Button>
            <Menu
              align="start"
              items={items}
              trigger={
                <IconButton
                  shape="circle"
                  label={t("hats.more", { name: hat.name })}
                  icon={<Icons.Ellipsis size={16} />}
                />
              }
            />
          </div>
        </div>
      </header>
      <div className="hatview__body">
        <HatText form={form} />
        <aside className="hatview__facts">
          <section>
            <h3>{t("hats.where")}</h3>
            <div className="hatview__places">
              {hat.used_in.map((p) => (
                <span key={p.id} className="hatview__place">
                  <ProjectTile tone={projectTone(p.id)} initial={projectInitial(p.name)} size={18} />
                  {p.name}
                  {!project && (
                    <IconButton
                      size="sm"
                      shape="circle"
                      label={t("hats.stopUsing", { project: p.name })}
                      icon={<Icons.X size={12} />}
                      onClick={() => {
                        const place = projects.find((x) => x.id === p.id);
                        if (place) void setHatIn(place, hat.id, false);
                      }}
                    />
                  )}
                </span>
              ))}
              {!project && free.length > 0 && (
                <Menu
                  align="start"
                  items={free.map((p) => ({
                    label: p.name,
                    icon: <ProjectTile tone={projectTone(p.id)} initial={projectInitial(p.name)} size={18} />,
                    onSelect: () => void setHatIn(p, hat.id, true),
                  }))}
                  trigger={
                    <Button size="sm" variant="outline" leadingIcon={<Icons.Plus size={13} />}>
                      {t("hats.project")}
                    </Button>
                  }
                />
              )}
            </div>
            {!hat.used_in.length && (
              <p className="hatview__quiet">{t(projects.length ? "hats.whereNone" : "hats.noPlaces")}</p>
            )}
          </section>
          <section>
            <h3>{t("hats.skills")}</h3>
            {hat.skills?.length ? (
              <ul className="hatview__skills">
                {hat.skills.map((s) => (
                  <li key={s}>
                    <Icons.FileText size={14} />
                    {s}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hatview__quiet">{t("hats.skillsNone")}</p>
            )}
          </section>
          <section>
            <h3>{t("hats.model")}</h3>
            <p className={hat.model ? undefined : "hatview__quiet"}>
              {!hat.model
                ? t("hats.modelNone")
                : hat.model_used
                  ? choiceLabel({ model: hat.model, router: true }, catalog, config)
                  : t("team.hats.modelOut", {
                      model: choiceLabel({ model: hat.model, router: true }, catalog, config),
                    })}
            </p>
          </section>
        </aside>
      </div>
      {deleting && (
        <ConfirmDialog
          title={t("hats.deleteTitle", { name: hat.name })}
          description={used ? t("hats.deleteUsed", { what: used }) : t("hats.deleteFree")}
          confirmLabel={t("hats.delete")}
          cancelLabel={t("common.cancel")}
          onConfirm={async () => {
            if (await deleteHat(hat.id)) onGone();
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </article>
  );
}

/** How it works, cut when it is tall until the owner wants all of it. */
function HatText({ form }: { form: HatForm | undefined }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [all, setAll] = useState(false);
  const text = form?.instructions;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another text is measured again
  useEffect(() => {
    const el = box.current;
    if (!el || all) return;
    const watch = new ResizeObserver(() => setLong(el.scrollHeight > el.clientHeight + 4));
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, all]);
  return (
    <section className="hatview__how">
      <h3>{t("hats.how")}</h3>
      {text === undefined ? (
        <Skeleton shape="block" height={96} />
      ) : (
        <div ref={box} className={`hatview__text${all ? "" : " is-cut"}${long && !all ? " is-long" : ""}`}>
          <MarkdownView source={text} />
        </div>
      )}
      {long && (
        <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {t(all ? "hats.seeLess" : "hats.seeAll")}
        </Button>
      )}
    </section>
  );
}
