import type { OwnerHat } from "@apx/protocol";
import { Button, Checkbox, Dialog, SearchField } from "@apx/ui";
import { useState } from "react";
import { HatMark } from "../common/Hats.tsx";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { pickHats, useHats } from "./store.ts";
import "./hats.css";

/** Which of the owner's hats a project's agent may put on: all of them, later ones too, or some. */
export function PickHats({ project, onClose }: { project: { id: string; name: string }; onClose(): void }) {
  const { hats, projects, ready } = useHats();
  const place = projects.find((p) => p.id === project.id);
  if (!ready) return null;
  return (
    <Picker
      project={project}
      mine={hats.filter((h) => !h.project)}
      own={hats.some((h) => h.project?.id === project.id)}
      all={place?.uses === "all"}
      onClose={onClose}
    />
  );
}

function Picker({
  project,
  mine,
  own,
  all: usesAll,
  onClose,
}: {
  project: { id: string; name: string };
  mine: OwnerHat[];
  own: boolean;
  all: boolean;
  onClose(): void;
}) {
  const t = useT();
  const [all, setAll] = useState(usesAll);
  const [picked, setPicked] = useState(() =>
    mine.flatMap((h) => (h.used_in.some((p) => p.id === project.id) ? [h.id] : [])),
  );
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const ok = await pickHats(project.id, all ? "all" : picked);
    setBusy(false);
    if (ok) onClose();
  };
  const shown = mine.filter((h) => `${h.name} ${h.description ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const mode = (value: boolean, title: string, hint: string) => (
    // ui: a card that is a radio; the kit has no such control.
    <label className={all === value ? "hatpick__mode is-on" : "hatpick__mode"}>
      <input type="radio" name="hat-mode" checked={all === value} onChange={() => setAll(value)} />
      <span>
        <b>{title}</b>
        <span>{hint}</span>
      </span>
    </label>
  );
  return (
    <Dialog
      open
      size="md"
      title={t("hats.of", { project: project.name })}
      description={own ? t("hats.ownNote", { project: project.name }) : undefined}
      closeLabel={t("common.close")}
      onOpenChange={(o) => !o && !busy && onClose()}
      footer={
        <>
          {!all && (
            <span className="hatpick__count">
              {t(picked.length === 1 ? "hats.chosenCount.one" : "hats.chosenCount", { n: picked.length })}
            </span>
          )}
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="hatpick">
        <fieldset className="hatpick__modes" aria-label={t("hats.of", { project: project.name })}>
          {mode(true, t("hats.all"), t("hats.allHint"))}
          {mode(false, t("hats.chosen"), t("hats.chosenHint"))}
        </fieldset>
        {!mine.length ? (
          <p className="hatlist__none">
            {t("hats.none")}{" "}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                onClose();
                go.hats("");
              }}
            >
              {t("hats.goMake")}
            </Button>
          </p>
        ) : (
          !all && (
            <>
              {mine.length > 6 && (
                <SearchField
                  size="sm"
                  aria-label={t("hats.search")}
                  placeholder={t("hats.search")}
                  value={q}
                  onChange={(e) => setQ(e.currentTarget.value)}
                />
              )}
              <ul className="hatpick__list">
                {shown.map((h) => (
                  <li key={h.id}>
                    {h.look && <HatMark look={h.look} size={34} />}
                    <Checkbox
                      label={h.name}
                      description={h.description}
                      checked={picked.includes(h.id)}
                      onCheckedChange={(on) => setPicked((l) => (on ? [...l, h.id] : l.filter((id) => id !== h.id)))}
                    />
                  </li>
                ))}
              </ul>
            </>
          )
        )}
      </div>
    </Dialog>
  );
}
