import { useEffect, useRef } from "react";
import { Animated, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { Attachment } from "../chat/useAttachments";
import { t } from "../i18n";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./kit";
import { MOVE, reducedMotion } from "./motion";
import { makeStyles, useTheme } from "./theme";

function DictationIndicator({ inline = false }: { inline?: boolean }) {
  const s = useStyles();
  const pulse = useRef(new Animated.Value(0)).current;
  const still = reducedMotion();
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1300, useNativeDriver: true, isInteraction: false }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, still]);
  if (inline) {
    // A fixed-size inline attachment follows the cursor without changing the draft or reflowing on each pulse.
    return (
      <View style={s.typing} testID="dictation-typing" pointerEvents="none" accessible={false}>
        {[0, 1, 2].map((index) => {
          const peak = 0.3 + index * 0.2;
          const opacity = still
            ? 1
            : pulse.interpolate({
                inputRange: [0, peak - 0.25, peak, peak + 0.25, 1],
                outputRange: [0.32, 0.32, 1, 0.32, 0.32],
              });
          return <Animated.View key={index} style={[s.typingDot, { opacity }]} />;
        })}
      </View>
    );
  }
  const opacity = still ? 1 : pulse.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.42, 1] });
  return (
    <Animated.View
      accessible
      accessibilityLabel={t("dictationListening")}
      pointerEvents="none"
      style={[s.liveDot, { opacity }]}
    />
  );
}

export function ChatComposer({
  text,
  onChangeText,
  onSend,
  onStop,
  onAttach,
  onModel,
  write = false,
  attachments,
  onRemoveAttachment,
  voice,
  online,
  busy,
  stopping,
  agentName,
  hint,
  model,
  usage,
}: {
  text: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  onAttach: () => void;
  onModel: () => void;
  /** Opened to write: the keyboard comes up. */
  write?: boolean;
  attachments: Attachment[];
  onRemoveAttachment: (key: string) => void;
  voice: {
    state: "idle" | "starting" | "recording" | "transcribing";
    heard: string;
    waiting?: boolean;
    start: () => void;
    startLocal?: (() => void) | undefined;
    /** Stops and waits for final words. If asked to send, sends text only. */
    stop: (send?: boolean) => void;
  };
  online: boolean;
  busy: boolean;
  stopping: boolean;
  agentName: string;
  /** What the box says before it is written in, when the chat asks for something of its own (a task's). */
  hint?: string | undefined;
  model: string;
  usage?: string;
}) {
  const theme = useTheme();
  const s = useStyles();
  const uploading = attachments.some((item) => !item.id);
  const typed = Boolean(text.trim()) || (attachments.length > 0 && !uploading);
  const field = useRef<TextInput>(null);
  const transcript = useRef<ScrollView>(null);
  const followWords = () => transcript.current?.scrollToEnd({ animated: false });
  // Coming from a task to answer it, the next thing is typing.
  useEffect(() => {
    if (!write) return;
    // Once the page came in: the keyboard's own move, halfway through the page's, leaves the page blank on iOS.
    const later = setTimeout(() => field.current?.focus(), MOVE.page + 80);
    return () => clearTimeout(later);
  }, [write]);
  const recording = voice.state === "recording";
  const finalizing = voice.state === "transcribing";
  const talking = voice.state !== "idle";
  const micBusy = talking && !recording;
  const micLabel = finalizing
    ? "transcribing"
    : micBusy
      ? "dictationStarting"
      : recording
        ? "stopRecording"
        : "dictate";
  const settled = text.trimEnd();
  const live = voice.heard;
  const typing = recording && voice.waiting;
  const preview = settled || live || typing;
  // With nothing typed while the agent works, the main button stops it; with words, they go in (and steer it).
  const mainStops = busy && !typed && !talking;
  const disabled = !online || uploading || (talking ? !(recording || finalizing) : stopping || (!mainStops && !typed));
  // One card: the words on top; under them + and the model on the left, away from the mic and send on the right.
  return (
    <View style={s.wrap}>
      <View style={s.composer}>
        {attachments.length ? (
          <View style={s.chips}>
            {attachments.map((item) => (
              <AttachmentTile key={item.key} item={item} onRemove={() => onRemoveAttachment(item.key)} />
            ))}
          </View>
        ) : null}
        {talking ? (
          <View style={s.recording}>
            {recording ? <DictationIndicator /> : null}
            {preview ? (
              <ScrollView
                ref={transcript}
                style={s.transcript}
                onContentSizeChange={followWords}
                onLayout={followWords}
                showsVerticalScrollIndicator={false}
                nestedScrollEnabled
              >
                <Text textBreakStrategy="simple" style={s.words}>
                  {settled}
                  {settled && live ? " " : null}
                  {live ? (
                    <Text testID="dictation-live" style={{ color: theme.fgMuted }}>
                      {live}
                    </Text>
                  ) : null}
                  {typing ? <DictationIndicator inline /> : null}
                </Text>
              </ScrollView>
            ) : null}
          </View>
        ) : (
          <TextInput
            ref={field}
            accessibilityLabel={t("message")}
            multiline
            value={text}
            onChangeText={onChangeText}
            placeholder={hint ?? t("writeToAgent", { name: agentName })}
            placeholderTextColor={theme.fgSubtle}
            textBreakStrategy="simple"
            style={[s.words, s.input]}
          />
        )}
        <View style={s.line}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("attach")}
            onPress={onAttach}
            disabled={talking}
            hitSlop={4}
            style={({ pressed }) => [s.round, s.filled, pressed && { backgroundColor: theme.fillStrong }]}
          >
            <Icon name="Plus" size={18} color={theme.fg} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("modelForChat")}
            onPress={onModel}
            hitSlop={MODEL_SLOP}
            style={({ pressed }) => [s.model, pressed && { backgroundColor: theme.fillStrong }]}
          >
            {/* Cut in the middle, so the effort at its end ("· Medium") stays on a narrow phone. */}
            <Text numberOfLines={1} ellipsizeMode="middle" style={s.modelText}>
              {model}
            </Text>
            <Icon name="ChevronDown" size={13} color={theme.fgMuted} />
          </Pressable>
          <View style={s.space} />
          {usage ? (
            <View style={s.usage}>
              <Icon name="Zap" size={12} color={theme.fgSubtle} />
              <Text style={s.usageText}>{usage}</Text>
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(micLabel)}
            accessibilityState={{ disabled: micBusy, busy: micBusy }}
            disabled={micBusy}
            accessibilityHint={!talking && voice.startLocal ? t("dictateLocal") : undefined}
            onLongPress={voice.startLocal}
            onPress={recording ? () => voice.stop() : voice.start}
            hitSlop={6}
            style={[s.round, s.filled, recording && { backgroundColor: theme.danger }]}
          >
            {micBusy ? (
              <Spinner size={16} />
            ) : (
              <Icon
                name={recording ? "Square" : "Mic"}
                size={recording ? 14 : 18}
                color={recording ? theme.accentFg : theme.fg}
              />
            )}
          </Pressable>
          {busy && typed && !talking ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("stopAgent")}
              disabled={!online || stopping}
              onPress={onStop}
              hitSlop={6}
              style={[s.round, s.stop]}
            >
              {stopping ? <Spinner size={14} /> : <Icon name="Square" size={14} color={theme.fg} />}
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(mainStops ? "stopAgent" : "send")}
            accessibilityState={{ disabled, busy: stopping && mainStops }}
            onPress={mainStops ? onStop : talking ? () => voice.stop(true) : onSend}
            disabled={disabled}
            hitSlop={6}
            style={[s.round, s.send, { backgroundColor: disabled ? theme.fillStrong : theme.accent }]}
          >
            {stopping && mainStops ? (
              <Spinner size={14} />
            ) : (
              <Icon
                name={mainStops ? "Square" : "ArrowUp"}
                size={mainStops ? 14 : 17}
                color={disabled ? theme.fgMuted : theme.accentFg}
              />
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

/** A tap meant for the words above or the mic beside must not open the model picker. */
const MODEL_SLOP = { top: 0, right: 0, bottom: 4, left: 0 };

const fileIcon = (mime: string): IconName =>
  mime.startsWith("audio/")
    ? "FileAudio"
    : /zip|tar|rar|7z|gzip/.test(mime)
      ? "FileArchive"
      : /^text\/|pdf|json|xml|word|document|sheet|csv|markdown/.test(mime)
        ? "FileText"
        : "File";

/** A photo as its thumbnail; any other file as its kind's icon over a name cut short. */
function AttachmentTile({ item, onRemove }: { item: Attachment; onRemove: () => void }) {
  const theme = useTheme();
  const s = useStyles();
  return (
    <View style={s.tile}>
      {item.kind === "image" ? (
        <Image source={{ uri: item.uri }} style={s.thumb} />
      ) : (
        <View style={s.fileTile}>
          <Icon name={fileIcon(item.mime)} size={20} color={theme.fgMuted} />
          <Text numberOfLines={1} ellipsizeMode="middle" style={s.fileName}>
            {item.name}
          </Text>
        </View>
      )}
      {item.id ? null : (
        <View style={s.tileBusy}>
          <Spinner size={16} />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("removeAttachment")}: ${item.name}`}
        hitSlop={8}
        onPress={onRemove}
        style={s.tileRemove}
      >
        <Icon name="X" size={11} color={theme.fg} />
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 8, paddingTop: 6, paddingBottom: 2 },
  tile: { width: 64, height: 64, marginTop: 4, marginRight: 4 },
  thumb: { width: 64, height: 64, borderRadius: 12, backgroundColor: theme.fill },
  fileTile: {
    width: 64,
    height: 64,
    borderRadius: 12,
    backgroundColor: theme.fill,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 6,
  },
  fileName: { color: theme.fgMuted, fontSize: 10, maxWidth: 52 },
  tileBusy: {
    ...StyleSheet.absoluteFill,
    borderRadius: 12,
    backgroundColor: theme.overlay,
    alignItems: "center",
    justifyContent: "center",
  },
  tileRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: theme.fillStrong,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: "center",
    justifyContent: "center",
  },
  // Keep the recording dot in the existing 8 dp inset.
  recording: { minHeight: 38 },
  liveDot: {
    position: "absolute",
    top: 5,
    end: 0,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.danger,
  },
  typing: { width: 19, height: 10, flexDirection: "row", gap: 2, alignItems: "center", justifyContent: "center" },
  typingDot: { width: 3, height: 3, borderRadius: 2, backgroundColor: theme.fgMuted },
  transcript: { maxHeight: 132 },
  wrap: { paddingHorizontal: 10, paddingTop: 4, paddingBottom: 8 },
  composer: {
    padding: 8,
    borderRadius: theme.composerRadius,
    backgroundColor: theme.fill,
  },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  input: { maxHeight: 132, textAlignVertical: "center" },
  words: {
    minHeight: 38,
    color: theme.fg,
    fontSize: 16,
    lineHeight: 24,
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 8,
  },
  round: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  filled: { backgroundColor: theme.fillStrong },
  send: { marginLeft: 2 },
  stop: { borderWidth: 1, borderColor: theme.borderStrong },
  model: {
    height: 38,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingLeft: 14,
    paddingRight: 10,
    borderRadius: 19,
    backgroundColor: theme.fillStrong,
  },
  modelText: { color: theme.fg, fontSize: 13, flexShrink: 1 },
  space: { flexGrow: 1 },
  usage: { flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 },
  usageText: { color: theme.fgMuted, fontSize: 12 },
}));
