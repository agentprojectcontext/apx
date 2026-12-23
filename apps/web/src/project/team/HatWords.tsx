import type { Result } from "@apx/protocol";
import { Button, Dialog, Icons, SegmentedControl, Spinner } from "@apx/ui";
import { useEffect, useState } from "react";
import { client } from "../../data/client.ts";
import { notify } from "../../data/notices.ts";
import { useT } from "../../i18n/index.ts";

type Words = Result<"projects.hat_words">;

/** How a hat, or the one agent, works: its text now, and as it was written with what it no longer uses crossed out. */
export function HatWords({ id, name, onClose }: { id: string; name: string; onClose(): void }) {
  const t = useT();
  const [words, setWords] = useState<Words>();
  const [view, setView] = useState("now");
  const [busy, setBusy] = useState(false);
  const failed = () => notify(t("team.words.error"), "error");
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once for each one opened
  useEffect(() => {
    let live = true;
    client.call("projects.hat_words", { agent: id }).then(
      (w) => live && setWords(w),
      () => {
        if (!live) return;
        failed();
        onClose();
      },
    );
    return () => {
      live = false;
    };
  }, [id]);
  const use = async (original: boolean) => {
    setBusy(true);
    try {
      await client.call("projects.hat_words_set", { agent: id, original });
      setWords((w) => w && { ...w, original });
      setView("now");
    } catch {
      failed();
    }
    setBusy(false);
  };
  const cut = words?.parts.some((p) => p.cut);
  const crossed = view === "original";
  const shown = words?.parts.filter((p) => crossed || words.original || !p.cut) ?? [];
  const empty = !shown.some((p) => p.text.trim());
  return (
    <Dialog
      open
      size="lg"
      title={name}
      description={t("team.words.title")}
      onOpenChange={(open) => !open && !busy && onClose()}
      footer={
        cut ? (
          <Button
            variant="secondary"
            loading={busy}
            leadingIcon={words?.original ? <Icons.Eraser size={15} /> : <Icons.RotateCcw size={15} />}
            onClick={() => void use(!words?.original)}
          >
            {t(words?.original ? "team.words.back" : "team.words.use")}
          </Button>
        ) : undefined
      }
    >
      <div className="hatwords">
        {cut && (
          <SegmentedControl
            size="sm"
            label={t("team.words.title")}
            value={view}
            onValueChange={setView}
            options={[
              { value: "now", label: t("team.words.now") },
              { value: "original", label: t("team.words.original") },
            ]}
          />
        )}
        {!words ? (
          <Spinner size={18} />
        ) : empty ? (
          <p className="hatwords__note">{t("team.words.none")}</p>
        ) : (
          <div className="hatwords__text">
            {shown.map((p, i) =>
              p.cut && crossed && !words.original ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, in order
                <span key={i}>
                  <del>{p.text.trimEnd()}</del>
                  {p.text.slice(p.text.trimEnd().length)}
                </span>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, in order
                <span key={i}>{p.text}</span>
              ),
            )}
          </div>
        )}
        {cut && (crossed || words?.original) && (
          <p className="hatwords__note">{t(words?.original ? "team.words.whole" : "team.words.note")}</p>
        )}
      </div>
    </Dialog>
  );
}
