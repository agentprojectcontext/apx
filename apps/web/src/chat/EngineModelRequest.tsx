import type { Thread } from "@apx/protocol";
import { effortLabel, modelOf, splitRef, useModels } from "../data/models.ts";
import { useT } from "../i18n/index.ts";

export function EngineModelRequest({ thread, engine }: { thread: Thread; engine: string }) {
  const t = useT();
  const catalog = useModels((s) => s.catalog);
  const ref = thread.model_choice?.model;
  const requested = ref ? splitRef(ref) : undefined;
  const name = ref && modelOf(ref, catalog)?.name;
  return (
    <div className="chat__crumb chat__modelrequest">
      <span>{t("chat.modelRequested")}</span>
      {requested?.model ? (
        name ? (
          <span>{name}</span>
        ) : (
          <code>{requested.model}</code>
        )
      ) : (
        <span>{t("chat.modelEngineDefault", { engine })}</span>
      )}
      {requested?.effort && <span>· {effortLabel(requested.effort)}</span>}
    </div>
  );
}
