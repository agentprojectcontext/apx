import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, RefreshControl, Text, View } from "react-native";
import { type Call, type HatForm, type OwnerHat, saveHat } from "../hats/hats";
import { readyHats } from "../hats/ready";
import type { HatsRead } from "../hats/useHats";
import { lang, t } from "../i18n";
import { Button, EmptyState, HatMark, ListGroup, ListRow, Page, Screen, Spinner, TopBar, useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Hats: every way of working the owner has, theirs first, then a project's own, then the ones ready to add. */
export function HatsPage({
  hats,
  call,
  open,
  write,
}: {
  hats: HatsRead;
  call: Call;
  open: (id: string) => void;
  write: () => void;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [query, setQuery] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [adding, setAdding] = useState<string>();
  const { list, load } = hats;
  useEffect(() => void load(), [load]);
  const found = useCallback(
    (h: { name: string; description?: string | undefined }) =>
      fold(`${h.name} ${h.description ?? ""}`).includes(fold(query?.trim() ?? "")),
    [query],
  );
  const shown = useMemo(() => list?.hats.filter(found) ?? [], [list, found]);
  const mine = shown.filter((h) => !h.project);
  const theirs = shown.filter((h) => h.project);
  const has = new Set((list?.hats ?? []).flatMap((h) => (h.project ? [] : [fold(h.name)])));
  const offers = readyHats[lang].filter((h) => !has.has(fold(h.name)) && found(h));
  const add = (form: Omit<HatForm, "skills">) => {
    setAdding(form.name);
    saveHat(call, { ...form, skills: [] })
      .then(async (id) => {
        await load();
        open(id);
      })
      .catch((e) => Alert.alert(t("couldNotSave"), e instanceof Error ? e.message : String(e)))
      .finally(() => setAdding(undefined));
  };
  const row = (h: OwnerHat) => (
    <ListRow
      key={h.id}
      label={h.name}
      sub={[h.project?.name, h.description].filter(Boolean).join(" · ")}
      leading={<View style={s.mark}>{h.look ? <HatMark look={h.look} size={36} /> : null}</View>}
      onPress={() => open(h.id)}
    />
  );
  return (
    <Page>
      <TopBar
        title={t("hats")}
        search={{ value: query, set: setQuery, label: t("hatsSearch") }}
        actions={[{ icon: "Plus", label: t("hatsNew"), onPress: write }]}
      />
      <Screen
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={theme.fgMuted}
            colors={[theme.fg]}
            progressBackgroundColor={theme.surfaceRaised}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
          />
        }
      >
        <Text style={type.muted}>{t("hatsLead")}</Text>
        {!list ? (
          hats.failed ? (
            <EmptyState title={t("hatsFailed")} icon="WifiOff">
              <Button label={t("retry")} variant="secondary" onPress={() => void load()} />
            </EmptyState>
          ) : (
            <View style={s.loading}>
              <Spinner size={20} />
            </View>
          )
        ) : (
          <>
            {mine.length ? <ListGroup>{mine.map(row)}</ListGroup> : null}
            {theirs.length ? (
              <>
                <Text accessibilityRole="header" style={type.meta}>
                  {t("hatsOfProjects")}
                </Text>
                <ListGroup>{theirs.map(row)}</ListGroup>
              </>
            ) : null}
            {offers.length ? (
              <>
                <Text accessibilityRole="header" style={type.meta}>
                  {t("hatsReady")}
                </Text>
                <ListGroup>
                  {offers.map((h) => (
                    <ListRow
                      key={h.name}
                      label={h.name}
                      sub={h.description}
                      leading={
                        <View style={s.mark}>
                          <HatMark look={h} size={36} />
                        </View>
                      }
                      trailing={
                        <Button
                          size="sm"
                          variant="secondary"
                          label={t("hatsAdd")}
                          accessibilityLabel={t("hatsAddNamed", { name: h.name })}
                          busy={adding === h.name}
                          disabled={adding !== undefined}
                          onPress={() => add(h)}
                        />
                      }
                    />
                  ))}
                </ListGroup>
              </>
            ) : null}
            {!shown.length && !offers.length ? <Text style={type.muted}>{t("hatsNoMatch")}</Text> : null}
          </>
        )}
      </Screen>
    </Page>
  );
}

const useStyles = makeStyles(() => ({
  mark: { width: 36, alignItems: "center" },
  loading: { padding: 40, alignItems: "center" },
}));
