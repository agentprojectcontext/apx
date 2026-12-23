import type { LocalTranscription as Local } from "@apx/protocol";
import { Button, Icons, Select } from "@apx/ui";
import { useCallback, useEffect, useState } from "react";
import { client } from "../data/client.ts";
import { useCoreHostName } from "../data/usageStore.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { downloadPercent, InstallProgress } from "./InstallProgress.tsx";

const QUALITY: Record<Local["models"][number]["quality"], MessageKey> = {
  basic: "local.quality.basic",
  good: "local.quality.good",
  great: "local.quality.great",
};

export function LocalTranscription({ onInstalled }: { onInstalled(): void }) {
  const t = useT();
  const host = useCoreHostName();
  const [s, setStatus] = useState<Local>();
  const [pick, setPick] = useState<string>();
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    try {
      setStatus(await client.call("transcription.local", {}));
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const active = s?.active;
  useEffect(() => {
    if (active) onInstalled();
  }, [active, onInstalled]);
  const d = s?.download;
  const downloading = Boolean(d && !d.error);
  useEffect(() => {
    if (!downloading) return;
    const iv = setInterval(() => void load(), 1000);
    return () => clearInterval(iv);
  }, [downloading, load]);
  const selected = pick ?? d?.model ?? active ?? s?.recommended;
  const model = s?.models.find((m) => m.id === selected);
  const activeModel = s?.models.find((m) => m.id === active);
  const busy = requesting || downloading;
  const failed = requestError || Boolean(d?.error && d.model === selected);
  const current = Boolean(s?.machine.server && selected === active && !failed);
  const pct = d && downloadPercent(d.received, d.total);
  // Older cores expose another local engine only when its server is present.
  if (s?.install_hint && !s.machine.server && !d) return null;

  const install = async () => {
    if (!selected || busy) return;
    setRequesting(true);
    setRequestError(false);
    try {
      const next = await client.call("transcription.install", { model: selected });
      setStatus(next);
      if (next.active && next.active === active && !next.download) onInstalled();
    } catch {
      setRequestError(true);
    } finally {
      setRequesting(false);
    }
  };

  return (
    <section className="localstt" aria-labelledby="local-transcription-title">
      <div className="localstt__head">
        <Icons.Mic size={16} />
        <span className="localstt__title" id="local-transcription-title">
          {t("local.title")}
        </span>
        {s?.machine.server && activeModel && (
          <span className="localstt__active">{t("local.active", { model: t(QUALITY[activeModel.quality]) })}</span>
        )}
      </div>
      {loadError && !s && (
        <>
          <p className="localstt__error" role="status">
            {t("local.loadFailed")}
          </p>
          <div>
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              {t("voice.retry")}
            </Button>
          </div>
        </>
      )}
      {s && (
        <>
          <p className="localstt__hint">{host ? t("local.onHost", { host }) : t("local.where")}</p>
          <div className="localstt__row">
            <Select
              className="localstt__model"
              label={t("local.model")}
              disabled={busy}
              value={selected ?? null}
              onValueChange={(v) => {
                setPick(v ?? undefined);
                setRequestError(false);
              }}
              options={s.models.map((x) => ({
                value: x.id,
                label: t(QUALITY[x.quality]),
                hint: x.installed ? t("local.onDisk") : `${x.mb} MB`,
                ...(x.id === s.recommended ? { description: t("local.recommended") } : {}),
              }))}
            />
            {!current && (
              <Button
                size="sm"
                leadingIcon={<Icons.Download size={14} />}
                loading={busy}
                disabled={!selected || busy}
                onClick={() => void install()}
              >
                {t(failed ? "voice.retry" : "local.install")}
              </Button>
            )}
          </div>
          {!current && !busy && model && !model.installed && (
            <p className="localstt__hint">{t("local.modelSize", { mb: model.mb })}</p>
          )}
          {busy && (
            <InstallProgress
              label={pct === undefined ? t("local.installing") : t("voice.downloading", { pct })}
              received={d?.received ?? 0}
              total={d?.total ?? 0}
            />
          )}
          {!busy && failed && (
            <p className="localstt__error" role="status">
              {t("local.failed")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
