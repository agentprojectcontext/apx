import { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { type Call, type HatForm, readHat, setHatIn } from "../hats/hats";
import type { HatsRead } from "../hats/useHats";
import { type Key, t } from "../i18n";
import { confirmation } from "../ui/ConfirmSheet";
import {
  Button,
  Card,
  EmptyState,
  HatMark,
  ListGroup,
  ListRow,
  Page,
  Screen,
  Spinner,
  Toggle,
  TopBar,
  useType,
} from "../ui/kit";
import { makeStyles } from "../ui/theme";

const USED: ReadonlyArray<["chats" | "tasks" | "routines", Key]> = [
  ["chats", "hatsUsedChats"],
  ["tasks", "hatsUsedTasks"],
  ["routines", "hatsUsedRoutines"],
];
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One hat: how it works, what it uses and the projects whose agent may put it on. */
export function HatPage({
  id,
  hats,
  call,
  back,
  edit,
}: {
  id: string;
  hats: HatsRead;
  call: Call;
  back: () => void;
  edit: (form: HatForm) => void;
}) {
  const type = useType();
  const s = useStyles();
  const { list, load } = hats;
  const hat = list?.hats.find((h) => h.id === id);
  const [form, setForm] = useState<HatForm>();
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  /** The project being given it or losing it. */
  const [moving, setMoving] = useState<string>();
  useEffect(() => {
    // One just saved from a card may come before the list was ever read.
    if (!list) void load();
  }, [list, load]);
  // Read again when any of it was saved.
  useEffect(() => {
    if (!hat) return;
    let live = true;
    setFailed(false);
    readHat(call, hat)
      .then((f) => live && setForm(f))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [call, hat]);
  if (!hat)
    return (
      <Page>
        <TopBar title={t("hats")} back={back} />
        <Screen>
          {list || hats.failed ? (
            <EmptyState title={t(list ? "hatGone" : "hatsFailed")} icon="Info" />
          ) : (
            <View style={s.loading}>
              <Spinner size={20} />
            </View>
          )}
        </Screen>
      </Page>
    );
  const remove = () => {
    const used = USED.flatMap(([kind, key]) => (hat.now[kind] ? [t(key, { n: hat.now[kind] })] : [])).join(", ");
    confirmation.ask(
      t("hatsDeleteAsk", { name: hat.name }),
      used ? t("hatsDeleteUsed", { what: used }) : t("hatsDeleteFree"),
      [
        { text: t("cancel"), style: "cancel" },
        {
          text: t("delete"),
          style: "destructive",
          onPress: () =>
            void call("hats.delete", { hat: hat.id })
              .then(() => {
                back();
                return load();
              })
              .catch((e) => Alert.alert(hat.name, why(e))),
        },
      ],
    );
  };
  const words = form?.instructions ?? "";
  const long = words.length > 500 || words.split("\n").length > 10;
  const turn = () =>
    void call("hats.off", { hats: [hat.id], off: !hat.off })
      .then(load)
      .catch((e) => Alert.alert(hat.name, why(e)));
  const use = (project: string, on: boolean) => {
    setMoving(project);
    setHatIn(call, list?.hats ?? [], project, hat.id, on)
      .then(load)
      .catch((e) => Alert.alert(hat.name, why(e)))
      .finally(() => setMoving(undefined));
  };
  return (
    <Page>
      <TopBar
        title={hat.name}
        back={back}
        actions={[
          { icon: "Power", label: t(hat.off ? "hatsOn" : "hatsOff"), onPress: turn },
          // One of a project goes with it: it is taken out on the computer.
          ...(hat.project ? [] : [{ icon: "Trash2" as const, label: t("hatsDelete"), onPress: remove }]),
        ]}
        right={<Button size="sm" label={t("hatsEditShort")} disabled={!form} onPress={() => form && edit(form)} />}
      />
      <Screen>
        <View style={s.head}>
          {hat.look ? <HatMark look={hat.look} size={104} /> : null}
          {hat.description ? <Text style={[type.muted, s.for]}>{hat.description}</Text> : null}
          {hat.off ? <Text style={[type.muted, s.for]}>{t("hatsOffNote")}</Text> : null}
        </View>
        {hat.skills?.length ? (
          <Card style={s.card}>
            <Text style={type.meta}>{t("hatsSkills")}</Text>
            <Text style={type.body}>{hat.skills.join(", ")}</Text>
          </Card>
        ) : null}
        {hat.model ? (
          <Card style={s.card}>
            <Text style={type.meta}>{t("hatsModel")}</Text>
            <Text style={type.body}>{hat.model}</Text>
          </Card>
        ) : null}
        <Text accessibilityRole="header" style={type.meta}>
          {t("hatsWhere")}
        </Text>
        {hat.project ? (
          <ListGroup>
            <ListRow label={hat.project.name} />
          </ListGroup>
        ) : list?.projects.length ? (
          <ListGroup>
            {list.projects.map((p) => (
              <ListRow
                key={p.id}
                label={p.name}
                trailing={
                  <Toggle
                    label={t("hatsUseIn", { project: p.name })}
                    value={hat.used_in.some((u) => u.id === p.id)}
                    disabled={moving !== undefined}
                    onChange={(on) => use(p.id, on)}
                  />
                }
              />
            ))}
          </ListGroup>
        ) : (
          <Text style={type.muted}>{t("hatsNoPlaces")}</Text>
        )}
        <Card style={s.card}>
          <Text style={type.meta}>{t("hatsHow")}</Text>
          {form ? (
            <Text selectable style={s.words} {...(long && !all ? { numberOfLines: 8 } : {})}>
              {form.instructions}
            </Text>
          ) : failed ? (
            <Text style={type.muted}>{t("hatsFailed")}</Text>
          ) : (
            <Spinner size={18} />
          )}
          {long ? (
            <Button
              size="sm"
              variant="secondary"
              label={t(all ? "hatsSeeLess" : "hatsSeeAll")}
              accessibilityExpanded={all}
              onPress={() => setAll(!all)}
            />
          ) : null}
        </Card>
      </Screen>
    </Page>
  );
}

const useStyles = makeStyles((theme) => ({
  head: { alignItems: "center", gap: 10, paddingVertical: 8 },
  for: { textAlign: "center" },
  card: { gap: 8 },
  words: { color: theme.fg, fontSize: 14, lineHeight: 21 },
  loading: { padding: 40, alignItems: "center" },
}));
