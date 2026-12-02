import { Button, Dialog } from "@apx/ui";
import { showCoreHelp } from "../data/updates.ts";
import { useT } from "../i18n/index.ts";

/**
 * The core answering this panel runs an older release than the app: usually the one install.sh put in ~/.apx/v2/app,
 * which a service keeps running and the desktop app's own update never touches. Methods the panel uses may be missing.
 */
export function CoreBehind({ version }: { version: string }) {
  const t = useT();
  const app = import.meta.env.VITE_APX_VERSION;
  const close = () => showCoreHelp(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && close()}
      title={t("update.coreBehindTitle")}
      footer={<Button onClick={close}>{t("common.close")}</Button>}
    >
      <p>{t("update.coreBehindBody", { core: version, app })}</p>
      <p>{t("update.coreBehindUpdate")}</p>
      <pre className="updatepill__cmd">curl -fsSL https://apxagent.app/install.sh | bash</pre>
      <p>{t("update.coreBehindAppOnly")}</p>
      <pre className="updatepill__cmd">apx service uninstall</pre>
    </Dialog>
  );
}
