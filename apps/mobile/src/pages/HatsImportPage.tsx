import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import { Alert, Text, View } from "react-native";
import { readHatFile } from "../hats/file";
import { addHats, type Call, type HatInFile, type ReadyHat, readyHats } from "../hats/hats";
import type { HatsRead } from "../hats/useHats";
import { type Key, t } from "../i18n";
import { Icon } from "../ui/Icon";
import {
  Button,
  EmptyState,
  HatMark,
  IconButton,
  ListGroup,
  ListRow,
  Page,
  Screen,
  Spinner,
  TopBar,
  useType,
} from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { fold } from "./HatsPage";

const GROUPS: ReadonlyArray<[ReadyHat["group"], Key]> = [
  ["build", "hatsGroupBuild"],
  ["design", "hatsGroupDesign"],
  ["sell", "hatsGroupSell"],
  ["write", "hatsGroupWrite"],
  ["run", "hatsGroupRun"],
  ["learn", "hatsGroupLearn"],
  ["home", "hatsGroupHome"],
];
const MAX_FILE = 200_000;

type Offer = HatInFile & { key: string; group?: ReadyHat["group"] };

/** The ready hats and the ones in files: the owner marks several and adds them at once. */
export function HatsImportPage({ hats, call, back }: { hats: HatsRead; call: Call; back: () => void }) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [offers, setOffers] = useState<Offer[]>();
  const [failed, setFailed] = useState(false);
  const [files, setFiles] = useState<Offer[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [read, setRead] = useState<string>();
  const [query, setQuery] = useState<string>();
  const [busy, setBusy] = useState(false);
  const opened = useRef(0);
  const { list, load } = hats;
  useEffect(() => {
    if (!list) void load();
  }, [list, load]);
  useEffect(() => {
    let live = true;
    readyHats(call).then(
      (ready) => live && setOffers(ready.map(({ id, ...hat }) => ({ skills: [], ...hat, key: id }))),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [call]);
  const has = new Set((list?.hats ?? []).flatMap((h) => (h.project ? [] : [fold(h.name)])));
  const found = (h: Offer) => fold(`${h.name} ${h.description}`).includes(fold(query?.trim() ?? ""));
  const mark = (key: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const openFiles = async () => {
    const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (result.canceled) return;
    const wrong: string[] = [];
    const good: Offer[] = [];
    for (const asset of result.assets) {
      const text = (asset.size ?? 0) < MAX_FILE ? await new File(asset.uri).text().catch(() => "") : "";
      const form = readHatFile(text, asset.name);
      if (form) good.push({ ...form, key: `file:${++opened.current}` });
      else wrong.push(asset.name);
    }
    if (wrong.length) Alert.alert(t("hatsImport"), t("hatsImportError", { names: wrong.join(", ") }));
    setFiles((now) => [...good, ...now]);
    setPicked((now) => new Set([...now, ...good.map((f) => f.key)]));
  };
  const chosen = [...files, ...(offers ?? [])].filter((o) => picked.has(o.key));
  const add = () => {
    setBusy(true);
    addHats(
      call,
      chosen.map(({ key: _, group: __, ...hat }) => hat),
    )
      .then(async () => {
        await load();
        back();
      })
      .catch((e) => Alert.alert(t("couldNotSave"), e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  const row = (h: Offer) => {
    const had = Boolean(h.group) && has.has(fold(h.name));
    const on = picked.has(h.key);
    const reading = read === h.key;
    return (
      <View key={h.key}>
        <ListRow
          label={h.name}
          sub={had ? t("hatsHave") : h.description}
          selected={on}
          chevron={false}
          leading={<View style={s.mark}>{h.shape ? <HatMark look={{ shape: h.shape }} size={36} /> : null}</View>}
          trailing={
            <View style={s.end}>
              {on ? <Icon name="Check" size={18} color={theme.brand} /> : null}
              <IconButton
                icon={reading ? "ChevronUp" : "ChevronDown"}
                size={16}
                label={t("hatsSee", { name: h.name })}
                onPress={() => setRead(reading ? undefined : h.key)}
              />
            </View>
          }
          {...(had ? {} : { onPress: () => mark(h.key) })}
        />
        {reading ? <Text style={s.words}>{h.instructions}</Text> : null}
      </View>
    );
  };
  const groups = GROUPS.map(([id, title]) => ({
    title,
    rows: (offers ?? []).filter((o) => o.group === id && found(o)),
  })).filter((g) => g.rows.length);
  return (
    <Page>
      <TopBar title={t("hatsImport")} back={back} search={{ value: query, set: setQuery, label: t("hatsSearch") }} />
      <Screen>
        <Text style={type.muted}>{t("hatsImportLead")}</Text>
        <Button label={t("hatsOpenFiles")} icon="Folder" variant="secondary" onPress={() => void openFiles()} />
        {files.length ? (
          <>
            <Text accessibilityRole="header" style={type.meta}>
              {t("hatsFromFiles")}
            </Text>
            <Text style={type.muted}>{t("hatsImportRead")}</Text>
            <ListGroup>{files.map(row)}</ListGroup>
          </>
        ) : null}
        {offers ? (
          groups.map((g) => (
            <View key={g.title} style={s.group}>
              <Text accessibilityRole="header" style={type.meta}>
                {t(g.title)}
              </Text>
              <ListGroup>{g.rows.map(row)}</ListGroup>
            </View>
          ))
        ) : failed ? (
          <EmptyState title={t("hatsFailed")} icon="WifiOff" />
        ) : (
          <View style={s.loading}>
            <Spinner size={20} />
          </View>
        )}
        {offers && !groups.length ? <Text style={type.muted}>{t("hatsNoMatch")}</Text> : null}
      </Screen>
      {chosen.length ? (
        <View style={s.foot}>
          <Button
            label={chosen.length === 1 ? t("hatsAddManyOne") : t("hatsAddMany", { n: chosen.length })}
            busy={busy}
            disabled={busy}
            onPress={add}
          />
        </View>
      ) : null}
    </Page>
  );
}

const useStyles = makeStyles((theme) => ({
  mark: { width: 36, alignItems: "center" },
  end: { flexDirection: "row", alignItems: "center", gap: 4 },
  words: { paddingHorizontal: 16, paddingBottom: 14, color: theme.fg, fontSize: 14, lineHeight: 21 },
  group: { gap: 8 },
  foot: { paddingHorizontal: 16, paddingVertical: 10 },
  loading: { padding: 40, alignItems: "center" },
}));
