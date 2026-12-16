import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { APP_CLIENT } from "../appInfo";
import { type Creds, saveCreds } from "../creds";
import { t } from "../i18n";
import { firstReachable, parsePairingLink } from "../pairing";
import { ApxClient, ApxError } from "../protocol";

export type PairingMethod = "manual" | "qr" | "link";

export function usePairing(link: string | undefined, onPaired: (creds: Creds) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errorMethod, setErrorMethod] = useState<PairingMethod>();
  const inFlight = useRef(false);
  const consumedLink = useRef<string | undefined>(undefined);
  const pair = useCallback(
    async (urls: string[], code: string, method: PairingMethod = "manual") => {
      if (inFlight.current) return;
      inFlight.current = true;
      setErrorMethod(method);
      setBusy(true);
      setError("");
      try {
        const reachable = await firstReachable(urls);
        if (!reachable) {
          setError(t("unreachable"));
          return;
        }
        const client = new ApxClient({ url: reachable, client: APP_CLIENT });
        const platform = Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "other";
        const name = Platform.OS === "android" ? Platform.constants.Model : Platform.OS === "ios" ? "iPhone" : "Phone";
        const result = await client.call("devices.pair", { code: code.trim(), name, platform });
        const creds = { url: reachable, token: result.token, device: result.device.id };
        await saveCreds(creds);
        onPaired(creds);
      } catch (error) {
        setError(
          error instanceof ApxError && error.code === "unauthorized"
            ? t(/too many/i.test(error.message) ? "lockedCode" : "badCode")
            : t("failed", { error: error instanceof Error ? error.message : String(error) }),
        );
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [onPaired],
  );
  useEffect(() => {
    if (!link || consumedLink.current === link) return;
    consumedLink.current = link;
    const parsed = parsePairingLink(link);
    if (parsed) void pair(parsed.urls, parsed.code, "link");
  }, [link, pair]);
  return { busy, error, errorMethod, pair };
}
