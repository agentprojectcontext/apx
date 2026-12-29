import { useState } from "react";
import { Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { type Call, EMPTY_HAT, type HatForm, type OwnerHat, saveHat } from "../hats/hats";
import { t } from "../i18n";
import type { Result } from "../protocol";
import { confirmation } from "../ui/ConfirmSheet";
import { HAT_IMAGES } from "../ui/hatImages";
import { Button, Card, HatMark, Page, Screen, TopBar, useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

const SHAPES = Object.keys(HAT_IMAGES);

/** Writing a hat: its drawing, its name, what it is for and how to work with it on. */
export function HatEditPage({
  hat,
  from,
  call,
  back,
  saved,
}: {
  hat?: OwnerHat | undefined;
  from?: HatForm | undefined;
  call: Call;
  back: () => void;
  saved: (id: string) => void;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [form, setForm] = useState<HatForm>(from ?? EMPTY_HAT);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const edit = (patch: Partial<HatForm>) => setForm((f) => ({ ...f, ...patch }));
  const title = hat ? t("hatsEdit", { name: hat.name }) : t("hatsNew");
  const about = form.description.trim() || form.name.trim();
  const save = () => {
    setBusy(true);
    saveHat(call, form, hat)
      .then(saved)
      .catch((e) => {
        setBusy(false);
        Alert.alert(t("couldNotSave"), e instanceof Error ? e.message : String(e));
      });
  };
  const write = () => {
    setWriting(true);
    call("hats.draft", { name: form.name.trim(), about })
      .then((r) => (r as Result<"hats.draft">).instructions)
      .catch(() => "")
      .then((instructions) => (instructions ? edit({ instructions }) : Alert.alert(title, t("hatsWriteNone"))))
      .finally(() => setWriting(false));
  };
  // What they wrote is never replaced without asking.
  const askWrite = () =>
    form.instructions.trim()
      ? confirmation.ask(t("hatsRewrite"), undefined, [
          { text: t("cancel"), style: "cancel" },
          { text: t("hatsReplace"), onPress: write },
        ])
      : write();
  return (
    <Page>
      <TopBar
        title={title}
        back={back}
        right={
          <Button
            size="sm"
            label={t("save")}
            busy={busy}
            disabled={busy || writing || !form.name.trim() || !form.instructions.trim()}
            onPress={save}
          />
        }
      />
      <Screen>
        <View style={s.preview}>
          <HatMark look={{ shape: form.shape }} size={96} />
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          accessibilityLabel={t("hatsDrawing")}
          contentContainerStyle={s.shapes}
        >
          {SHAPES.map((shape, i) => (
            <Pressable
              key={shape}
              accessibilityRole="button"
              accessibilityLabel={t("hatsShape", { n: i + 1 })}
              accessibilityState={{ selected: shape === form.shape }}
              onPress={() => edit({ shape })}
              style={[s.shape, shape === form.shape && s.shapeOn]}
            >
              <HatMark look={{ shape }} size={36} />
            </Pressable>
          ))}
        </ScrollView>
        <Card style={s.card}>
          <Text style={type.meta}>{t("hatsName")}</Text>
          <TextInput
            accessibilityLabel={t("hatsName")}
            value={form.name}
            onChangeText={(name) => edit({ name })}
            placeholder={t("hatsNameHint")}
            placeholderTextColor={theme.fgSubtle}
            maxLength={60}
            style={s.input}
          />
        </Card>
        <Card style={s.card}>
          <Text style={type.meta}>{t("hatsFor")}</Text>
          <TextInput
            accessibilityLabel={t("hatsFor")}
            value={form.description}
            onChangeText={(description) => edit({ description })}
            placeholder={t("hatsForHint")}
            placeholderTextColor={theme.fgSubtle}
            maxLength={200}
            multiline
            style={s.input}
          />
        </Card>
        <Card style={s.card}>
          <Text style={type.meta}>{t("hatsHow")}</Text>
          <TextInput
            accessibilityLabel={t("hatsHow")}
            value={form.instructions}
            onChangeText={(instructions) => edit({ instructions })}
            editable={!writing}
            placeholder={t("hatsHowHint")}
            placeholderTextColor={theme.fgSubtle}
            maxLength={30_000}
            multiline
            style={[s.input, s.words]}
          />
          <Button
            size="sm"
            variant="secondary"
            icon="Sparkles"
            label={t(writing ? "hatsWriting" : "hatsWrite")}
            busy={writing}
            disabled={writing || !about}
            onPress={askWrite}
          />
        </Card>
        <Text style={type.meta}>{t("hatsSame")}</Text>
      </Screen>
    </Page>
  );
}

const useStyles = makeStyles((theme) => ({
  preview: { height: 100, alignItems: "center", justifyContent: "center" },
  shapes: { gap: 8 },
  shape: {
    width: 56,
    height: 56,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radiusLg,
    borderWidth: 1,
    borderColor: "transparent",
  },
  shapeOn: { borderColor: theme.fg, backgroundColor: theme.fill },
  card: { gap: 6 },
  input: { color: theme.fg, fontSize: 15, paddingVertical: 4 },
  words: { minHeight: 180, lineHeight: 21, textAlignVertical: "top" },
}));
