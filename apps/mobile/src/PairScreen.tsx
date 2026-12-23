import { CameraView, useCameraPermissions } from "expo-camera";
import Constants from "expo-constants";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  AppState,
  BackHandler,
  Easing,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Creds } from "./creds";
import { GooglePair, googleLinkConfig } from "./GooglePair";
import { type PairingMethod, usePairing } from "./hooks/usePairing";
import { t } from "./i18n";
import { parsePairingLink } from "./pairing";
import { GoogleMark } from "./ui/GoogleMark";
import { Icon } from "./ui/Icon";
import { makeStyles, themes, useTheme } from "./ui/theme";

type Method = PairingMethod | "google" | null;

/** Choose a pairing method before opening its camera or form; each one slides in under the same heading. */
export function PairScreen({ link, onPaired }: { link: string | undefined; onPaired: (creds: Creds) => void }) {
  const theme = useTheme();
  const s = useStyles();
  const [method, setMethod] = useState<Method>(link ? "link" : null);
  const { permission, scanning, setScanning, scan } = usePairCamera(method, setMethod);
  const [url, setUrl] = useState("");
  const [code, setCode] = useState("");
  const google = googleLinkConfig();
  const [locked, lock] = useState(false);
  const incoming = locked ? undefined : link;
  const { busy: pairBusy, error: pairError, errorMethod, pair } = usePairing(incoming, onPaired);
  const error = method === errorMethod ? pairError : "";
  const busy = locked || pairBusy;
  const insets = useSafeAreaInsets();
  const back = () => {
    if (busy) return;
    setScanning(false);
    setMethod(null);
  };
  useEffect(() => {
    if (incoming) setMethod("link");
  }, [incoming]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!method && !busy) return false;
      if (!busy) {
        setScanning(false);
        setMethod(null);
      }
      return true;
    });
    return () => subscription.remove();
  }, [method, busy, setScanning]);
  const parsed = parsePairingLink(url);
  const canSubmit = !busy && Boolean(url.trim()) && (Boolean(parsed) || code.trim().length >= 6);
  const submit = () => {
    if (!canSubmit) return;
    void pair(parsed?.urls ?? [url.trim()], parsed?.code ?? code);
  };
  const kicker =
    method === "google"
      ? t("googleMethod")
      : method === "qr"
        ? t("scan")
        : method === "manual"
          ? t("pairManual")
          : method === "link"
            ? t("pairing")
            : t("pairKicker");
  // Forward comes in from the right and back from the left; the first screen does not move.
  const shown = useRef(method);
  const from = useRef<-1 | 0 | 1>(0);
  if (shown.current !== method) {
    from.current = method ? 1 : -1;
    shown.current = method;
  }
  return (
    <KeyboardAvoidingView style={s.root} behavior="padding" keyboardVerticalOffset={insets.top}>
      <View style={s.brand}>
        {method ? (
          <Pressable accessibilityRole="button" disabled={busy} onPress={back} style={s.back}>
            <Icon name="ChevronLeft" size={18} />
            <Text style={s.secondaryText}>{t("back")}</Text>
          </Pressable>
        ) : null}
        <Image source={require("../assets/logo.png")} style={s.logo} />
        <Text style={s.brandName}>APX</Text>
      </View>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <View style={s.kickerRow}>
          <View style={s.kickerLine} />
          <Text style={s.kicker}>{kicker}</Text>
        </View>
        <Text accessibilityRole="header" style={s.title}>
          {t("pairHeading")}
          {"\n"}
          <Text style={s.green}>{t("pairHeadingEnd")}</Text>
        </Text>
        <MethodSlide key={method ?? "choose"} from={from.current}>
          {!method ? (
            <PairMethods
              busy={busy}
              google={Boolean(google)}
              choose={(choice) => {
                if (choice === "qr") void scan();
                else setMethod(choice);
              }}
            />
          ) : null}
          {method === "google" && google ? (
            <GooglePair setup={google} onPaired={onPaired} lock={lock} onCancel={back} />
          ) : null}
          {method === "qr" ? (
            <QrPairMethod
              permission={permission}
              scanning={scanning}
              busy={busy}
              recover={() => void scan(true)}
              read={(data) => {
                const value = parsePairingLink(data);
                if (!value || busy) return;
                setScanning(false);
                void pair(value.urls, value.code, "qr");
              }}
            />
          ) : null}
          {method === "manual" ? (
            <ManualPairForm
              url={url}
              code={code}
              setUrl={setUrl}
              setCode={setCode}
              busy={busy}
              canSubmit={canSubmit}
              error={error}
              submit={submit}
            />
          ) : null}
        </MethodSlide>
        {busy ? (
          <View style={s.progress} accessibilityLiveRegion="polite">
            <ActivityIndicator color={theme.accent} />
            <Text style={s.help}>{t("pairing")}</Text>
          </View>
        ) : method === "link" && error ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const value = link ? parsePairingLink(link) : undefined;
              if (value) void pair(value.urls, value.code, "link");
            }}
            style={s.secondary}
          >
            <Text style={s.secondaryText}>{t("retry")}</Text>
          </Pressable>
        ) : null}
        {method && method !== "google" && method !== "manual" && error ? (
          <Text accessibilityRole="alert" style={s.error}>
            {error}
          </Text>
        ) : null}
      </ScrollView>
      <Text style={s.version}>APX v{Constants.expoConfig?.version}</Text>
    </KeyboardAvoidingView>
  );
}

/** One step of pairing: it enters from the side the person is going to. */
function MethodSlide({ from, children }: { from: -1 | 0 | 1; children: React.ReactNode }) {
  const s = useStyles();
  const { width } = useWindowDimensions();
  const x = useRef(new Animated.Value(from * width)).current;
  useEffect(() => {
    Animated.timing(x, { toValue: 0, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [x]);
  return <Animated.View style={[s.step, { transform: [{ translateX: x }] }]}>{children}</Animated.View>;
}

function usePairCamera(method: Method, setMethod: (method: Method) => void) {
  const [permission, askCamera, getCamera] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  useEffect(() => {
    if (method !== "qr") return;
    let current = true;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active")
        void getCamera()
          .then((next) => {
            if (current && next.granted) setScanning(true);
          })
          .catch(() => {
            if (current) setScanning(false);
          });
    });
    return () => {
      current = false;
      subscription.remove();
    };
  }, [method, getCamera]);
  const scan = async (recover = false) => {
    setMethod("qr");
    if (permission?.granted) setScanning(true);
    else if (permission && !permission.canAskAgain) {
      if (recover) await Linking.openSettings();
    } else setScanning((await askCamera()).granted);
  };
  return { permission, scanning, setScanning, scan };
}

function PairMethods({
  busy,
  google,
  choose,
}: {
  busy: boolean;
  google: boolean;
  choose(method: "google" | "qr" | "manual"): void;
}) {
  const theme = useTheme();
  const s = useStyles();
  return (
    <View style={s.methods}>
      <Text style={s.lead}>{t("pairChoose")}</Text>
      {google ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => choose("google")}
          style={[s.secondary, s.google]}
        >
          <GoogleMark size={20} />
          <Text style={s.googleText}>{t("googleMethod")}</Text>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => choose("qr")} style={s.secondary}>
        <Icon name="QrCode" color={theme.fg} size={19} />
        <Text style={s.secondaryText}>{t("scan")}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => choose("manual")} style={s.secondary}>
        <Icon name="Link" color={theme.fg} size={19} />
        <Text style={s.secondaryText}>{t("pairManual")}</Text>
      </Pressable>
    </View>
  );
}

function QrPairMethod({
  permission,
  scanning,
  busy,
  recover,
  read,
}: {
  permission: ReturnType<typeof useCameraPermissions>[0];
  scanning: boolean;
  busy: boolean;
  recover(): void;
  read(data: string): void;
}) {
  const s = useStyles();
  return (
    <View style={s.detail}>
      <Text style={s.help}>{t("pairQrHelp")}</Text>
      {scanning && permission?.granted ? (
        <CameraView
          style={s.camera}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={({ data }) => read(data)}
        />
      ) : !busy ? (
        <>
          <Text style={s.help}>{t(permission?.canAskAgain === false ? "pairCameraSettings" : "pairCameraHelp")}</Text>
          <Pressable accessibilityRole="button" onPress={recover} style={s.secondary}>
            <Text style={s.secondaryText}>
              {t(
                permission?.granted
                  ? "pairScanAgain"
                  : permission?.canAskAgain === false
                    ? "openSettings"
                    : "pairAllowCamera",
              )}
            </Text>
          </Pressable>
        </>
      ) : null}
      <Text style={s.help}>{t("pairHelp")}</Text>
    </View>
  );
}

function ManualPairForm({
  url,
  code,
  setUrl,
  setCode,
  busy,
  canSubmit,
  error,
  submit,
}: {
  url: string;
  code: string;
  setUrl(value: string): void;
  setCode(value: string): void;
  busy: boolean;
  canSubmit: boolean;
  error: string;
  submit(): void;
}) {
  const theme = useTheme();
  const s = useStyles();
  return (
    <View style={s.detail}>
      <Text style={s.help}>{t("pairManualHelp")}</Text>
      <Text style={s.label}>{t("serverAddress")}</Text>
      <View style={s.field}>
        <Icon name="Link" size={17} />
        <TextInput
          accessibilityLabel={t("serverAddress")}
          editable={!busy}
          style={s.input}
          placeholder="https://…"
          placeholderTextColor={theme.subtle}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={url}
          onChangeText={setUrl}
        />
      </View>
      <Text style={s.label}>{t("pairingCode")}</Text>
      <View style={s.field}>
        <Icon name="KeyRound" size={17} />
        <TextInput
          accessibilityLabel={t("pairingCode")}
          editable={!busy}
          style={[s.input, s.code]}
          placeholder="ABCD2345"
          placeholderTextColor={theme.subtle}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={16}
          textContentType="oneTimeCode"
          value={code}
          onChangeText={setCode}
          onSubmitEditing={submit}
        />
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        disabled={!canSubmit}
        onPress={submit}
        style={[s.primary, !canSubmit && s.disabled]}
      >
        <Icon name="ArrowUp" size={18} color={theme.accentFg} />
        <Text style={s.primaryText}>{t(busy ? "pairing" : "pair")}</Text>
      </Pressable>
      <Text style={s.help}>{t("pairHelp")}</Text>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  root: { flex: 1, backgroundColor: theme.bg },
  brand: { height: 60, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  back: {
    position: "absolute",
    left: 12,
    minHeight: 48,
    paddingHorizontal: 8,
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  logo: { width: 28, height: 28 },
  brandName: { color: theme.fg, fontSize: 17, fontWeight: "600" },
  // From the top, so the heading stays where it is while the steps under it change height.
  content: {
    padding: 24,
    paddingTop: 40,
    flexGrow: 1,
    maxWidth: 560,
    width: "100%",
    alignSelf: "center",
  },
  kickerRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 16 },
  kickerLine: { width: 24, height: 1, backgroundColor: theme.brandSoftFg },
  kicker: {
    color: theme.brandSoftFg,
    fontSize: 11,
    letterSpacing: 0.3,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  title: { fontSize: 36, lineHeight: 39, color: theme.fg, fontWeight: "600", letterSpacing: -1 },
  green: { color: theme.brandSoftFg },
  step: { marginTop: 16 },
  lead: { color: theme.muted, fontSize: 14, lineHeight: 22, marginBottom: 12 },
  secondary: {
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: theme.borderStrong,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  secondaryText: { color: theme.fg, fontSize: 14, fontWeight: "500", flexShrink: 1 },
  methods: { gap: 10 },
  google: { backgroundColor: themes.light.surface, borderColor: themes.light.borderStrong },
  googleText: { color: themes.light.fg, fontSize: 14, fontWeight: "500", flexShrink: 1 },
  detail: { gap: 12 },
  help: { color: theme.muted, fontSize: 14, lineHeight: 22 },
  label: { color: theme.muted, fontSize: 12, marginTop: 8 },
  field: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.borderStrong,
    backgroundColor: theme.surface,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  input: { flex: 1, fontSize: 14, color: theme.fg, paddingVertical: 12 },
  code: { letterSpacing: 2, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
  primary: {
    minHeight: 48,
    borderRadius: 24,
    backgroundColor: theme.accent,
    marginTop: 8,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 9,
    paddingVertical: 12,
  },
  primaryText: { fontSize: 14, color: theme.accentFg, fontWeight: "600" },
  disabled: { opacity: 0.4 },
  error: { color: theme.danger, fontSize: 12, marginTop: 10, lineHeight: 18 },
  progress: { flexDirection: "row", gap: 12, alignItems: "center", marginTop: 16 },
  camera: { height: 240, borderRadius: 18, overflow: "hidden" },
  version: { color: theme.subtle, fontSize: 11, paddingVertical: 12, textAlign: "center" },
}));
