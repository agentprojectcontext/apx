import { Dialog, Icons, MarkdownView, NavItem, Skeleton } from "@apx/ui";
import { type ReactElement, useEffect, useState } from "react";
import { useMarkdownLabels } from "../common/useMarkdownLabels.ts";
import { getSkillFile } from "../data/resources.ts";
import { useT } from "../i18n/index.ts";
import { joinLines, linkedFile, linkFiles } from "./skillLinks.ts";

const MAIN = "SKILL.md";

/** The body without its frontmatter, for the rendered view. */
export const bodyOf = (text: string) => joinLines(text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim());

/** A whole skill to read: SKILL.md and, beside it, every other file it brings; a link to one of them opens it here. */
export function SkillReader({
  name,
  projectId,
  main,
  files,
  onClose,
}: {
  name: string;
  projectId: string | undefined;
  main: string;
  files: string[];
  onClose(): void;
}) {
  const t = useT();
  const labels = useMarkdownLabels();
  const [file, setFile] = useState(MAIN);
  // What was read, with whose it is: a slow answer never shows under another file's name.
  const [got, setGot] = useState<{ file: string; text: string | undefined }>();
  useEffect(() => {
    if (file === MAIN) return;
    let live = true;
    void getSkillFile(name, file, projectId).then((r) => live && setGot({ file, text: r?.text }));
    return () => {
      live = false;
    };
  }, [name, projectId, file]);
  const shown = file === MAIN ? { file, text: main } : got?.file === file ? got : undefined;
  const link = (href: string, a: ReactElement) => {
    const to = linkedFile(href);
    return to ? (
      // biome-ignore lint/a11y/useValidAnchor: it opens another file of the skill in this same reader.
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault();
          setFile(to);
        }}
      >
        {(a.props as { children?: React.ReactNode }).children}
      </a>
    ) : (
      a
    );
  };

  return (
    <Dialog
      open
      size="xl"
      className="skillread"
      onOpenChange={(o) => !o && onClose()}
      title={name}
      closeLabel={t("common.close")}
    >
      <div className={`skillread__cols${files.length ? "" : " is-single"}`}>
        {files.length > 0 && (
          <nav className="skillread__files" aria-label={t("res.skillFiles")}>
            {[MAIN, ...files].map((f) => (
              <NavItem
                key={f}
                label={f}
                icon={<Icons.FileText size={14} />}
                active={f === file}
                onClick={() => setFile(f)}
              />
            ))}
          </nav>
        )}
        <div className="skillread__text" key={file}>
          {!shown ? (
            <Skeleton height={180} />
          ) : shown.text === undefined ? (
            <p className="resd__note">{t("res.skillNoText")}</p>
          ) : /\.(md|markdown)$/i.test(file) ? (
            <MarkdownView source={linkFiles(bodyOf(shown.text), file, files)} labels={labels} renderLink={link} />
          ) : (
            <pre className="skillread__source">{shown.text}</pre>
          )}
        </div>
      </div>
    </Dialog>
  );
}
