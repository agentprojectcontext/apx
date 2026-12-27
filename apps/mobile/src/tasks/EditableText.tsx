import { useState } from "react";
import { Pressable, type StyleProp, Text, TextInput, type TextStyle, View } from "react-native";
import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Button, Card, IconButton, useType } from "../ui/kit";
import { Markdown } from "../ui/Markdown";
import { makeStyles, useTheme } from "../ui/theme";

/** Text reads normally until edited; Save keeps the change and Cancel restores it. */
export function EditableText({
  value,
  label,
  placeholder,
  maxLength,
  textStyle,
  multiline,
  save,
  editing: forced,
  onDone,
  children,
}: {
  value: string;
  label: string;
  placeholder: string;
  maxLength: number;
  textStyle?: StyleProp<TextStyle>;
  multiline?: boolean;
  save: (text: string) => void;
  editing?: boolean;
  onDone?: () => void;
  /** What shows at rest instead of the plain text (the description's markdown). */
  children?: React.ReactNode;
}) {
  const theme = useTheme();
  const s = useStyles();
  const [own, setOwn] = useState(false);
  const [draft, setDraft] = useState(value);
  const editing = own || Boolean(forced);
  const stop = () => {
    setOwn(false);
    onDone?.();
  };
  if (!editing)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("tkEdit")}: ${label}`}
        onPress={() => {
          setDraft(value);
          setOwn(true);
        }}
        style={s.inset}
      >
        {children ?? <Text style={[textStyle, !value && s.placeholder]}>{value || placeholder}</Text>}
      </Pressable>
    );
  return (
    <View style={s.editing}>
      <TextInput
        autoFocus
        value={draft}
        onChangeText={setDraft}
        placeholder={placeholder}
        placeholderTextColor={theme.fgSubtle}
        accessibilityLabel={label}
        maxLength={maxLength}
        multiline
        submitBehavior={multiline ? "newline" : "blurAndSubmit"}
        onSubmitEditing={
          multiline
            ? undefined
            : () => {
                save(draft);
                stop();
              }
        }
        style={[textStyle, s.input, multiline && s.inputTall]}
      />
      <View style={s.editActions}>
        <Button label={t("cancel")} variant="secondary" size="sm" onPress={stop} />
        <Button
          label={t("save")}
          size="sm"
          disabled={draft === value}
          onPress={() => {
            save(draft);
            stop();
          }}
        />
      </View>
    </View>
  );
}

/** The description as markdown, with a pencil; empty, a tap adds one. */
export function Description({ title, task, save }: { title: string; task: Task; save: (text: string) => void }) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [editing, setEditing] = useState(false);
  const text = task.description?.trim() ?? "";
  return (
    <Card style={s.descriptionCard}>
      <View style={s.descriptionHead}>
        <Text style={[type.meta, { flex: 1 }]}>{title}</Text>
        {editing ? null : (
          <IconButton
            icon="Pencil"
            label={t("tkEdit")}
            size={16}
            color={theme.fgMuted}
            onPress={() => setEditing(true)}
            style={s.pencil}
          />
        )}
      </View>
      <EditableText
        // A fresh draft each time the pencil opens it.
        key={editing ? "editing" : "reading"}
        value={task.description ?? ""}
        label={title}
        placeholder={t("tkAddDescription")}
        maxLength={10_000}
        textStyle={s.description}
        multiline
        editing={editing}
        onDone={() => setEditing(false)}
        save={(next) => {
          if (next !== (task.description ?? "")) save(next);
        }}
      >
        {text ? <Markdown text={text} /> : <Text style={[s.description, s.placeholder]}>{t("tkAddDescription")}</Text>}
      </EditableText>
    </Card>
  );
}

const useStyles = makeStyles((theme) => ({
  inset: { paddingHorizontal: 4 },
  placeholder: { color: theme.fgSubtle },
  editing: { gap: 8 },
  input: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: theme.fill,
    textAlignVertical: "top",
  },
  inputTall: { minHeight: 120 },
  editActions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  descriptionCard: { gap: 2, paddingTop: 4 },
  descriptionHead: { flexDirection: "row", alignItems: "center", paddingLeft: 4 },
  pencil: { width: 36, height: 36, marginRight: -8 },
  description: { color: theme.fg, fontSize: 14, lineHeight: 20 },
}));
