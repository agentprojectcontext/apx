import type { SkillOrigin } from "@apx/protocol";
import {
  AgentChip,
  Badge,
  Button,
  Dialog,
  IconButton,
  Icons,
  MarkdownView,
  SegmentedControl,
  Skeleton,
  Switch,
  Tag,
  Textarea,
} from "@apx/ui";
import { useEffect, useState } from "react";
import { useMarkdownLabels } from "../common/useMarkdownLabels.ts";
import { coreOnThisComputer } from "../data/files.ts";
import { projectName } from "../data/identity.ts";
import { notify } from "../data/notices.ts";
import { getSkill, revealSkill, type SkillInfo, saveSkill, toggleSkill } from "../data/resources.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { ByProject, OriginChip } from "./ByProject.tsx";
import { copyTag, ENGINE_LABEL, engineOf, sourceTag } from "./labels.ts";
import { bodyOf, SkillReader } from "./SkillReader.tsx";

/**
 * One skill: where it comes from, who uses it, where it is on, and its SKILL.md to read or edit. A global skill edited
 * from a project asks whether to change the original or give the project its own copy.
 */
export function SkillDetail({
  skill,
  projectId,
  onChanged,
  onCopy,
  onUseCopy,
  editing = false,
}: {
  skill: SkillInfo;
  projectId: string | undefined;
  onChanged(next?: SkillInfo): Promise<void> | void;
  /** Copies another app's skill into APX, to change it here. */
  onCopy?(): void;
  /** Makes one of its copies (by its SKILL.md path) the one agents use. */
  onUseCopy?(path: string): void;
  /** Opened from "Edit": its SKILL.md source first. */
  editing?: boolean;
}) {
  const t = useT();
  const mdLabels = useMarkdownLabels();
  const projects = useData((s) => s.projects);
  const agents = useData((s) => s.agents);
  const [content, setContent] = useState<string>();
  const [draft, setDraft] = useState<string>();
  const [mode, setMode] = useState(editing ? "source" : "view");
  const [files, setFiles] = useState<string[]>([]);
  const [from, setFrom] = useState<SkillOrigin>();
  const [reading, setReading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const context = projectId ?? skill.project_id;
  useEffect(() => {
    void getSkill(skill.name, context).then((r) => {
      setContent(r?.content ?? "");
      setFiles(r?.files ?? []);
      setFrom(r?.from);
    });
  }, [skill.name, context]);

  const inherited = Boolean(projectId) && skill.scope === "global";
  const usedBy = Object.values(agents).filter((a) =>
    a.skills?.some((s) => s.toLowerCase() === skill.name.toLowerCase()),
  );
  const dirty = draft !== undefined && draft !== content;
  const save = async (target: "global" | "project") => {
    if (draft === undefined) return;
    setBusy(true);
    const next = await saveSkill(skill.name, target, draft, target === "project" ? context : undefined);
    setBusy(false);
    setAsking(false);
    if (!next) return;
    setContent(draft);
    setDraft(undefined);
    await onChanged(next);
  };
  const tag = sourceTag(skill, t);
  const apx = skill.source === "apx";
  const app = engineOf(skill.source);

  return (
    <article className="resd">
      <header className="resd__head">
        <h2 className="resd__name">{skill.name}</h2>
        <OriginChip project={skill.scope === "project" ? skill.project_id : undefined} />
        <Tag>{t("res.kind.skill")}</Tag>
        {inherited && <Badge>{t("res.inherited")}</Badge>}
        {tag && <Tag>{tag}</Tag>}
        <span className="resd__spacer" />
        {!apx && (
          <Switch
            checked={skill.on}
            label={t(skill.on ? "res.onLabel" : "res.offLabel")}
            // Off everywhere wins: a project cannot turn it back on for itself (the global view can).
            disabled={Boolean(projectId) && skill.off_everywhere}
            onCheckedChange={(on) =>
              void toggleSkill(skill.name, on, projectId ?? skill.project_id).then(() => onChanged())
            }
          />
        )}
      </header>
      {skill.description && <p className="resd__desc">{skill.description}</p>}
      {projectId && skill.off_everywhere && <p className="resd__note">{t("res.skillOffEverywhere")}</p>}
      {inherited && (
        <p className="resd__note">{t("res.skillInheritedNote", { name: projectName(projects, projectId) })}</p>
      )}
      <div className="resd__buttons">
        <Button size="sm" leadingIcon={<Icons.BookOpen size={14} />} onClick={() => setReading(true)}>
          {t("res.skillRead")}
        </Button>
        {coreOnThisComputer() && (
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<Icons.FolderOpen size={14} />}
            onClick={() => void revealSkill(skill.name, context)}
          >
            {t("files.reveal")}
          </Button>
        )}
      </div>

      <dl className="resd__facts">
        <dt>{t("res.loads")}</dt>
        <dd>{t("res.loadsOnDemand")}</dd>
        <dt>{t("res.usedBy")}</dt>
        <dd className="resd__chips">
          {usedBy.length ? (
            usedBy.map((a) => <AgentChip key={a.id} name={a.name} blob={a.blob} tone="neutral" />)
          ) : (
            <Tag>{t("res.everyone")}</Tag>
          )}
        </dd>
        {from && (
          <>
            <dt>{t("res.from")}</dt>
            <dd className="resd__from">
              <a href={from.url} target="_blank" rel="noreferrer noopener">
                {from.label}
              </a>
              <IconButton
                size="sm"
                label={t("link.copy")}
                icon={<Icons.Copy size={13} />}
                onClick={() =>
                  void navigator.clipboard.writeText(from.url).then(
                    () => notify(t("link.copied"), "info"),
                    () => {},
                  )
                }
              />
            </dd>
          </>
        )}
        <dt>{t("res.path")}</dt>
        <dd className="resd__mono">{skill.path}</dd>
        {skill.copies.length > 0 && (
          <>
            <dt className="resd__top">{t("res.copies")}</dt>
            <dd>
              <ul className="resd__copies">
                {skill.copies.map((c) => (
                  <li key={c.path}>
                    <Tag>{copyTag(c, t)}</Tag>
                    <span className="resd__mono">{c.path}</span>
                    <Badge tone={c.same ? "neutral" : "warning"}>
                      {t(c.same ? "res.copySame" : "res.copyDiffers")}
                    </Badge>
                    {!c.same && onUseCopy && (
                      <Button size="sm" variant="ghost" onClick={() => onUseCopy(c.path)}>
                        {t("res.useThis")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              <span className="resd__hint">{t("res.copiesNote")}</span>
            </dd>
          </>
        )}
      </dl>
      {/* Another app's skill: said before its text, which may be long, with the way to change it here. */}
      {!skill.editable && app !== "apx" && (
        <p className="resd__note resd__noteaction">
          {t("res.appReadOnly", { app: ENGINE_LABEL[app] })}
          {onCopy && (
            <Button size="sm" variant="secondary" leadingIcon={<Icons.Copy size={14} />} onClick={onCopy}>
              {t("res.copyToApx")}
            </Button>
          )}
        </p>
      )}

      {!projectId && (
        <ByProject
          name={skill.name}
          origin={skill.scope === "project" ? skill.project_id : undefined}
          withBase={skill.scope === "global"}
          disabled={apx}
          isOn={(id) => apx || (!skill.off_everywhere && (id === undefined || !skill.off_in.includes(id)))}
          onToggle={(id, on) =>
            void toggleSkill(skill.name, on, id ?? (skill.scope === "project" ? skill.project_id : undefined)).then(
              () => onChanged(),
            )
          }
        />
      )}

      <div className="resd__viewbar">
        <SegmentedControl
          size="sm"
          label={t("res.skillView")}
          value={mode}
          onValueChange={setMode}
          options={[
            { value: "view", label: t("res.view") },
            { value: "source", label: t("res.source") },
          ]}
        />
        {dirty && (
          <span className="resd__actions">
            <Button size="sm" variant="secondary" onClick={() => setDraft(undefined)}>
              {t("res.discard")}
            </Button>
            <Button size="sm" loading={busy} onClick={() => (inherited ? setAsking(true) : void save(skill.scope))}>
              {t("common.save")}
            </Button>
          </span>
        )}
      </div>
      {content === undefined ? (
        <Skeleton height={180} />
      ) : mode === "view" ? (
        <div className="resd__doc">
          <MarkdownView source={bodyOf(draft ?? content)} labels={mdLabels} />
        </div>
      ) : (
        <Textarea
          className="resd__source"
          aria-label={t("res.source")}
          rows={18}
          readOnly={!skill.editable}
          value={draft ?? content}
          onChange={(e) => setDraft(e.currentTarget.value)}
        />
      )}
      {!skill.editable && app === "apx" && (
        <p className="resd__note">{t(apx ? "res.apxSkillNote" : "res.extensionReadOnly")}</p>
      )}

      {reading && content !== undefined && (
        <SkillReader
          name={skill.name}
          projectId={context}
          main={draft ?? content}
          files={files}
          onClose={() => setReading(false)}
        />
      )}
      {asking && (
        <Dialog
          open
          onOpenChange={(o) => !o && setAsking(false)}
          title={t("res.saveWhere")}
          footer={
            <>
              <Button variant="secondary" onClick={() => void save("global")} loading={busy}>
                {t("res.saveOriginal")}
              </Button>
              <Button onClick={() => void save("project")} loading={busy}>
                {t("res.saveCopy", { name: projectName(projects, projectId) })}
              </Button>
            </>
          }
        >
          <p className="resd__note">{t("res.saveWhereBody", { name: projectName(projects, projectId) })}</p>
        </Dialog>
      )}
    </article>
  );
}
