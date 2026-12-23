import { useEffect, useRef } from "react";
import { Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Attachment } from "../chat/useAttachments";
import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { TaskTile } from "../tasks/TaskTile";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./kit";
import { MOVE } from "./motion";
import { makeStyles, useTheme } from "./theme";

export function ChatComposer({
  text,
  onChangeText,
  onSend,
  onStop,
  onAttach,
  onModel,
  about,
  attachments,
  onRemoveAttachment,
  voice,
  online,
  busy,
  stopping,
  agentName,
  model,
  usage,
}: {
  text: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  onAttach: () => void;
  onModel: () => void;
  /** The task the message is about, over the words. */
  about?: { task: Task; drop: () => void };
  attachments: Attachment[];
  onRemoveAttachment: (key: string) => void;
  voice: { state: "idle" | "recording" | "transcribing"; seconds: number; start: () => void; stop: () => void };
  online: boolean;
  busy: boolean;
  stopping: boolean;
  agentName: string;
  model: string;
  usage?: string;
}) {
  const theme = useTheme();
  const s = useStyles();
  const uploading = attachments.some((item) => !item.id);
  const typed = Boolean(text.trim()) || (attachments.length > 0 && !uploading);
  const field = useRef<TextInput>(null);
  const aboutId = about?.task.id;
  // Coming from a task to answer it, the next thing is typing.
  useEffect(() => {
    if (!aboutId) return;
    // Once the page came in: the keyboard's own move, halfway through the page's, leaves the page blank on iOS.
    const later = setTimeout(() => field.current?.focus(), MOVE.page + 80);
    return () => clearTimeout(later);
  }, [aboutId]);
  const recording = voice.state === "recording";
  // With nothing typed while the agent works, the main button stops it; with words, they go in (and steer it).
  const mainStops = busy && !typed;
  const disabled = !online || stopping || uploading || (!mainStops && !typed);
  const clock = `${Math.floor(voice.seconds / 60)}:${String(voice.seconds % 60).padStart(2, "0")}`;
  // One card: the words on top; under them + and the model on the left, away from the mic and send on the right.
  return (
    <View style={s.wrap}>
      <View style={s.composer}>
        {about ? (
          <View style={s.about}>
            <TaskTile task={about.task} size={28} />
            <Text numberOfLines={1} style={s.aboutTitle}>
              {about.task.title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("tkAboutDrop", { name: about.task.title })}
              hitSlop={12}
              onPress={about.drop}
            >
              <Icon name="X" size={16} color={theme.fgMuted} />
            </Pressable>
          </View>
        ) : null}
        {attachments.length ? (
          <View style={s.chips}>
            {attachments.map((item) => (
              <AttachmentTile key={item.key} item={item} onRemove={() => onRemoveAttachment(item.key)} />
            ))}
          </View>
        ) : null}
        {recording || voice.state === "transcribing" ? (
          <View style={s.recording}>
            {recording ? <View style={s.redDot} /> : <Spinner size={14} />}
            <Text style={s.recordingText}>{recording ? `${t("recording")} ${clock}` : t("transcribing")}</Text>
          </View>
        ) : (
          <TextInput
            ref={field}
            accessibilityLabel={t("message")}
            multiline
            value={text}
            onChangeText={onChangeText}
            placeholder={t("writeToAgent", { name: agentName })}
            placeholderTextColor={theme.fgSubtle}
            style={s.input}
          />
        )}
        <View style={s.line}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("attach")}
            onPress={onAttach}
            disabled={recording}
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
          {/* The mic stays while the agent works: a voice note goes in like typed words. */}
          {!typed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(recording ? "stopRecording" : "voiceNote")}
              disabled={!online || voice.state === "transcribing"}
              onPress={recording ? voice.stop : voice.start}
              hitSlop={6}
              style={[s.round, s.filled, recording && { backgroundColor: theme.danger }]}
            >
              <Icon
                name={recording ? "Square" : "Mic"}
                size={recording ? 14 : 18}
                color={recording ? "#fff" : theme.fg}
              />
            </Pressable>
          ) : null}
          {busy && typed ? (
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
            accessibilityState={{ disabled, busy: stopping }}
            onPress={mainStops ? onStop : onSend}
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
  about: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 6,
    paddingRight: 12,
    marginBottom: 4,
    borderRadius: 14,
    backgroundColor: theme.fillStrong,
  },
  aboutTitle: { flexShrink: 1, color: theme.fg, fontSize: 14 },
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
  recording: { minHeight: 38, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 8 },
  redDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.danger },
  recordingText: { color: theme.fg, fontSize: 15, fontVariant: ["tabular-nums"] },
  wrap: { paddingHorizontal: 10, paddingTop: 4, paddingBottom: 8 },
  composer: {
    padding: 8,
    borderRadius: theme.composerRadius,
    backgroundColor: theme.fill,
  },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  input: {
    maxHeight: 132,
    minHeight: 38,
    color: theme.fg,
    fontSize: 16,
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 8,
    textAlignVertical: "center",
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
