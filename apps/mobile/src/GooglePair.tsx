import { requireOptionalNativeModule } from "expo";
import { fetch as nativeFetch } from "expo/fetch";
import Constants from "expo-constants";
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytesAsync, randomUUID } from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View } from "react-native";
import { discoverPhones, type LinkConfig } from "../../../packages/protocol/src/phone-link-client.ts";
import { type Creds, saveCreds } from "./creds";
import { t } from "./i18n";
import { GoogleMark } from "./ui/GoogleMark";
import { makeStyles, useTheme } from "./ui/theme";

type Directory = Awaited<ReturnType<typeof discoverPhones>>;
type Request = Awaited<ReturnType<Directory["request"]>>;

type Native = Pick<Parameters<typeof discoverPhones>[2], "deviceToken" | "verify"> & {
  identify: (id: string) => Promise<string | null>;
};

export function googleLinkConfig() {
  const config = Constants.expoConfig?.extra?.phoneLink as LinkConfig | undefined;
  if (Platform.OS !== "android" || !config?.webClientId || !config.project || !config.apiKey) return;
  const native = requireOptionalNativeModule<Native>("ApxGoogleLink");
  if (
    typeof native?.verify === "function" &&
    typeof native.deviceToken === "function" &&
    typeof native.identify === "function"
  )
    return { config, native };
}

const transport = {
  now: () => Date.now(),
  requestKey: randomUUID,
  send: nativeFetch,
  hash: (value: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, value),
  random: async () => Array.from(await getRandomBytesAsync(32), (b) => b.toString(16).padStart(2, "0")).join(""),
};

type Setup = NonNullable<ReturnType<typeof googleLinkConfig>>;

function useApproval(
  request: Request | undefined,
  current: { current: Request | undefined },
  claiming: { current: boolean },
  expired: (offline: boolean) => void,
  approved: (state: boolean) => void,
) {
  useEffect(() => {
    if (!request) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const state = await request.status().catch(() => undefined);
      if (closed || current.current !== request) return;
      // The claim closes the request on the computer: its own answer decides, not this poll.
      if (claiming.current) {
        timer = setTimeout(() => void poll(), 2500);
        return;
      }
      if (!state || state === "closed" || request.until <= Date.now()) {
        expired(!state);
        return;
      }
      approved(state === "approved");
      timer = setTimeout(() => void poll(), 2500);
    };
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [request, current, claiming, expired, approved]);
}

type Props = { setup: Setup; onPaired: (c: Creds) => void; lock: (value: boolean) => void; onCancel?: () => void };

function useGooglePair({ setup, onPaired, lock, onCancel }: Props) {
  const [directory, setDirectory] = useState<Directory>();
  const [request, setRequest] = useState<Request>();
  const [error, setError] = useState("");
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const mounted = useRef(true);
  const running = useRef(false);
  const current = useRef<Request | undefined>(undefined);
  const claiming = useRef(false);
  const stop = useCallback(() => {
    const last = current.current;
    current.current = undefined;
    if (last) void last.cancel().catch(() => undefined);
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, [stop]);
  const expired = useCallback(
    (offline: boolean) => {
      stop();
      setRequest(undefined);
      setError(t(offline ? "googleFailed" : "googleClosed"));
    },
    [stop],
  );
  useApproval(request, current, claiming, expired, setApproved);
  const run = useCallback(
    async (action: () => Promise<void>) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      setError("");
      try {
        await action();
      } catch {
        if (mounted.current) {
          stop();
          setRequest(undefined);
          setDirectory(undefined);
          setError(t("googleFailed"));
        }
      } finally {
        running.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [stop],
  );
  const select = useCallback(async (result: Directory, target: Directory["targets"][number]) => {
    const next = await result.request(target);
    if (!mounted.current) {
      await next.cancel();
      return;
    }
    current.current = next;
    setCode("");
    setApproved(false);
    setRequest(next);
    setDirectory(undefined);
  }, []);
  const signIn = useCallback(async () => {
    const googleId = await setup.native.identify(setup.config.webClientId);
    if (!mounted.current) return;
    if (!googleId) {
      onCancel?.();
      return;
    }
    const result = await discoverPhones(setup.config, googleId, {
      ...transport,
      deviceToken: () => setup.native.deviceToken(),
      verify: (key, message, signature) => setup.native.verify(key, message, signature),
    });
    if (!mounted.current) return;
    const first = result.targets[0];
    if (first && result.targets.length === 1) await select(result, first);
    else setDirectory(result);
  }, [setup, select, onCancel]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(signIn);
  }, [run, signIn]);
  const finish = async () => {
    if (!request || request !== current.current || !approved) return;
    lock(true);
    claiming.current = true;
    try {
      const creds = await request.claim(code);
      current.current = undefined;
      await saveCreds(creds);
      if (mounted.current) onPaired(creds);
    } catch (error) {
      // A wrong code keeps the request: the person may be reading another request on the computer.
      if (error instanceof Error && error.message === "mismatch" && mounted.current) {
        setCode("");
        setError(t("googleCodeWrong"));
        return;
      }
      current.current = undefined;
      void request.cancel().catch(() => undefined);
      throw error;
    } finally {
      claiming.current = false;
      lock(false);
    }
  };
  return {
    code,
    setCode,
    busy,
    request,
    approved,
    directory,
    error,
    run,
    signIn,
    select,
    finish,
    cancel: async () => {
      stop();
      setRequest(undefined);
      onCancel?.();
    },
  };
}

export function GooglePair(props: Props) {
  const theme = useTheme();
  const s = styles();
  const { code, setCode, busy, request, approved, directory, error, run, signIn, select, finish, cancel } =
    useGooglePair(props);
  const button = (label: string, action: () => Promise<void>, key = label) => (
    <Pressable key={key} accessibilityRole="button" disabled={busy} onPress={() => void run(action)} style={s.action}>
      {action === signIn ? <GoogleMark size={18} /> : null}
      <Text style={s.label}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={s.group}>
      {request ? (
        <>
          <Text selectable style={s.label}>
            {new URL(request.url).host}
          </Text>
          <Text style={s.help}>{t("googleCompare")}</Text>
          <Text selectable style={s.phrase}>
            {request.phrase}
          </Text>
          <TextInput
            accessibilityLabel={t("googleCode")}
            editable={!busy}
            style={s.code}
            placeholder={t("googleCode")}
            placeholderTextColor={theme.subtle}
            keyboardType="number-pad"
            maxLength={6}
            value={code}
            onChangeText={(value) => setCode(value.replace(/[^0-9]/g, ""))}
          />
          {approved ? (
            code.length === 6 ? (
              button(t("googleConfirm"), finish)
            ) : null
          ) : (
            <Text accessibilityLiveRegion="polite" style={s.help}>
              {t("googleWaiting")}
            </Text>
          )}
          {button(t("cancel"), cancel)}
        </>
      ) : directory ? (
        <>
          <Text accessibilityLiveRegion="polite" style={s.help}>
            {t(directory.targets.length ? "googleTarget" : "googleEmpty")}
          </Text>
          {directory.targets.map((target) =>
            button(new URL(target.url).host, () => select(directory, target), target.instance),
          )}
          {button(t("googleSwitch"), signIn)}
        </>
      ) : busy ? (
        <Text accessibilityLiveRegion="polite" style={s.help}>
          {t("googleLooking")}
        </Text>
      ) : (
        <>
          <Text style={s.help}>{t("googleHelp")}</Text>
          {button(t("googleSignIn"), signIn)}
        </>
      )}
      {busy ? <ActivityIndicator accessibilityLabel={t("pairing")} color={theme.accent} /> : null}
      {error ? (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = makeStyles((theme) => ({
  group: { gap: 12, marginTop: 16 },
  help: { fontSize: 14, lineHeight: 20, color: theme.muted },
  error: { fontSize: 14, color: theme.danger },
  phrase: { fontSize: 20, fontWeight: "600", color: theme.fg },
  code: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.borderStrong,
    backgroundColor: theme.surface,
    color: theme.fg,
    fontSize: 16,
    letterSpacing: 2,
  },
  action: {
    flexDirection: "row",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.surface,
    borderColor: theme.borderStrong,
    borderWidth: 1,
  },
  label: { flexShrink: 1, color: theme.fg, fontSize: 14, fontWeight: "500" },
}));
