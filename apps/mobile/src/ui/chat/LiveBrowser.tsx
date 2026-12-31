import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  type GestureResponderEvent,
  Image,
  KeyboardAvoidingView,
  Modal,
  PixelRatio,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { keyPress, pointOn, tapAt, typed } from "../../chat/liveHand";
import { t } from "../../i18n";
import { type ApxClient, ApxError, type LiveInput } from "../../protocol";
import { Button, EmptyState, IconButton, Spinner } from "../kit";
import { makeStyles } from "../theme";

type Picture = { seq: number; uri: string; width: number; height: number };
/** A finger that moves farther than this scrolls the page instead of touching it. */
const SLOP = 8;
const RETRY_MS = 1000;
const WIDEST = 1280;

/**
 * A page of the agent's browser, on the computer, inside the phone: what it shows as it changes, and the owner's
 * fingers and keyboard on it. Nothing is opened in the phone's own browser, so a page of the computer itself works too
 * (DECISIONS.md#d-348).
 */
export function LiveBrowser({
  client,
  tab,
  title,
  reason,
  onClose,
}: {
  client: ApxClient;
  tab: string;
  title: string;
  /** What the agent needs done there. */
  reason?: string | undefined;
  onClose: () => void;
}) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const [box, setBox] = useState<{ width: number; height: number }>();
  const { shown, next, settle, lost } = usePictures(client, tab, box);
  const hand = useHand(client, tab);
  const keys = useRef<TextInput>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const from = useRef<{ x: number; y: number; moved: boolean } | undefined>(undefined);

  const at = (event: GestureResponderEvent) => {
    const { locationX: x, locationY: y } = event.nativeEvent;
    return { x, y, on: box && shown ? pointOn(box, shown, { x, y }) : undefined };
  };
  const down = (event: GestureResponderEvent) => {
    const { x, y } = at(event);
    from.current = { x, y, moved: false };
  };
  const move = (event: GestureResponderEvent) => {
    const start = from.current;
    const { x, y, on } = at(event);
    if (!start || (!start.moved && Math.hypot(x - start.x, y - start.y) < SLOP)) return;
    if (on) hand([{ type: "wheel", ...on, dx: start.x - x, dy: start.y - y, modifiers: 0 }]);
    from.current = { x, y, moved: true };
  };
  const up = (event: GestureResponderEvent) => {
    const { on } = at(event);
    if (on && from.current && !from.current.moved) hand(tapAt(on));
    from.current = undefined;
  };
  const write = (value: string) => {
    const steps = typed(text, value);
    if (steps.length) hand(steps);
    setText(value);
  };
  const done = async () => {
    setBusy(true);
    try {
      await client.call("browser.control", { tab, mode: "done" });
      onClose();
    } catch {
      setBusy(false);
      Alert.alert(t("couldNotAnswer"));
    }
  };
  const layers = [shown, next].filter((p): p is Picture => Boolean(p));
  return (
    <Modal animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior="padding"
        style={[s.full, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      >
        <View style={s.head}>
          <IconButton icon="X" label={t("close")} onPress={onClose} />
          <Text numberOfLines={1} style={s.title}>
            {title}
          </Text>
          <IconButton
            icon="RotateCcw"
            label={t("liveReload")}
            onPress={() =>
              void client.call("browser.history", { tab, action: "reload", by: "operator" }).catch(() => undefined)
            }
          />
          <IconButton icon="Keyboard" label={t("liveKeyboard")} onPress={() => keys.current?.focus()} />
          <Button size="sm" label={t("done")} busy={busy} onPress={() => void done()} />
        </View>
        {reason ? <Text style={s.reason}>{reason}</Text> : null}
        <View
          style={s.page}
          accessibilityLabel={t("livePage", { title })}
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            setBox({ width, height });
          }}
          onStartShouldSetResponder={() => true}
          onResponderGrant={down}
          onResponderMove={move}
          onResponderRelease={up}
          onResponderTerminate={() => {
            from.current = undefined;
          }}
        >
          {/* The next picture is drawn under the one on screen, which stays until it is ready: no blink between them. */}
          <View pointerEvents="none" style={s.pictures}>
            {layers.reverse().map((picture) => (
              <Image
                key={picture.seq}
                fadeDuration={0}
                source={{ uri: picture.uri }}
                onLoad={() => settle(picture.seq)}
                style={[s.picture, box && { width: box.width, height: (box.width * picture.height) / picture.width }]}
              />
            ))}
          </View>
          {shown ? null : lost ? <EmptyState icon="TriangleAlert" title={t("liveLost")} body={t(lost)} /> : <Spinner />}
        </View>
        <Pressable accessible={false} importantForAccessibility="no-hide-descendants" style={s.keys}>
          <TextInput
            ref={keys}
            testID="live-keys"
            value={text}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            spellCheck={false}
            submitBehavior="submit"
            onChangeText={write}
            onKeyPress={({ nativeEvent }) => {
              if (nativeEvent.key === "Backspace" && !text) hand(keyPress("Backspace"));
            }}
            onSubmitEditing={() => {
              hand(keyPress("Enter"));
              setText("");
            }}
          />
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** The page's pictures, one call at a time: as fast as the connection carries them. */
function usePictures(client: ApxClient, tab: string, box: { width: number; height: number } | undefined) {
  const [shown, setShown] = useState<Picture>();
  const [next, setNext] = useState<Picture>();
  const [lost, setLost] = useState<false | "liveUpdate" | "liveLostBody">(false);
  const width = box && Math.round(box.width);
  const height = box && Math.round(box.height);
  useEffect(() => {
    if (!width || !height) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let after = 0;
    let misses = 0;
    // The page takes the phone's own size, as on any phone, instead of a computer's screen made tiny.
    const fit = { width: clamp(width, 280, 1600), height: clamp(height, 280, 2400) };
    const max_width = clamp(Math.ceil((width * PixelRatio.get()) / 160) * 160, 320, WIDEST);
    const pull = async () => {
      try {
        const frame = await client.call("browser.frame", { tab, after, max_width, fit });
        if (!live) return;
        misses = 0;
        setLost(false);
        after = frame.seq;
        if (frame.data) {
          const picture = {
            seq: frame.seq,
            uri: `data:${frame.mime};base64,${frame.data}`,
            width: frame.width,
            height: frame.height,
          };
          setNext(picture);
        }
        void pull();
      } catch (error) {
        if (!live) return;
        if (error instanceof ApxError && error.code === "unknown_method") {
          setLost("liveUpdate");
          return;
        }
        if (++misses >= 3) setLost("liveLostBody");
        timer = setTimeout(() => void pull(), RETRY_MS);
      }
    };
    void pull();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [client, tab, width, height]);
  const settle = (seq: number) => {
    if (next?.seq !== seq) return;
    setShown(next);
    setNext(undefined);
  };
  return { shown, next, settle, lost };
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/** Sends the owner's steps in order, one call at a time; turns of the wheel that wait add up. */
function useHand(client: ApxClient, tab: string): (events: LiveInput[]) => void {
  return useMemo(() => {
    let waiting: LiveInput[] = [];
    let busy = false;
    const flush = async () => {
      if (busy || !waiting.length) return;
      busy = true;
      const batch = waiting.slice(0, 50);
      waiting = waiting.slice(50);
      try {
        await client.call("browser.input", { tab, events: batch });
      } catch {
        waiting = [];
      }
      busy = false;
      void flush();
    };
    return (events) => {
      for (const event of events) {
        const last = waiting.at(-1);
        if (event.type === "wheel" && last?.type === "wheel")
          waiting[waiting.length - 1] = {
            ...event,
            dx: clamp(last.dx + event.dx, -5000, 5000),
            dy: clamp(last.dy + event.dy, -5000, 5000),
          };
        else waiting.push(event);
      }
      void flush();
    };
  }, [client, tab]);
}

const useStyles = makeStyles((theme) => ({
  full: { flex: 1, backgroundColor: theme.bg },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingLeft: 4,
    paddingRight: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  title: { flex: 1, color: theme.fg, fontSize: 15, fontWeight: "600" },
  reason: { color: theme.warningSoftFg, fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 10 },
  page: { flex: 1, overflow: "hidden", justifyContent: "center" },
  pictures: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  picture: { position: "absolute", top: 0, left: 0 },
  keys: { height: 1, opacity: 0, overflow: "hidden" },
}));
