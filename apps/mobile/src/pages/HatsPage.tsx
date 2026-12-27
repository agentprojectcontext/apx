import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshControl, Text, View } from "react-native";
import type { OwnerHat } from "../hats/hats";
import type { HatsRead } from "../hats/useHats";
import { t } from "../i18n";
import { Icon } from "../ui/Icon";
import { Button, EmptyState, HatMark, ListGroup, ListRow, Page, Screen, Spinner, TopBar, useType } from "../ui/kit";
import { OptionSheet } from "../ui/OptionSheet";
import { makeStyles, useTheme } from "../ui/theme";

export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Which ones the list shows, besides one project's. */
const ALL = "all";
const MINE = "mine";

/** Hats: every way of working the owner has, theirs first, then a project's own, then the ones turned off. */
export function HatsPage({
  hats,
  open,
  write,
  bring,
  review,
}: {
  hats: HatsRead;
  open: (id: string) => void;
  write: () => void;
  /** The ones to import. */
  bring: () => void;
  /** The super-agent going over them all: its name, and the chat it opens. */
  review?: { name: string; start: (mine: boolean) => Promise<void> } | undefined;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [query, setQuery] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [scope, setScope] = useState(ALL);
  const [choosing, setChoosing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [asking, setAsking] = useState(false);
  const { list, load } = hats;
  useEffect(() => void load(), [load]);
  const found = useCallback(
    (h: { name: string; description?: string | undefined }) =>
      fold(`${h.name} ${h.description ?? ""}`).includes(fold(query?.trim() ?? "")),
    [query],
  );
  const shown = useMemo(
    () =>
      list?.hats.filter(
        (h) =>
          found(h) &&
          (scope === ALL ||
            (scope === MINE ? !h.project : h.project?.id === scope || h.used_in.some((p) => p.id === scope))),
      ) ?? [],
    [list, found, scope],
  );
  const mine = shown.filter((h) => !h.project && !h.off);
  const theirs = shown.filter((h) => h.project && !h.off);
  const off = shown.filter((h) => h.off);
  const places = new Map(
    [...(list?.projects ?? []), ...(list?.hats ?? []).flatMap((h) => h.project ?? [])].map((p) => [p.id, p.name]),
  );
  const start = async (mine: boolean) => {
    if (!review || starting) return;
    setStarting(true);
    await review.start(mine).finally(() => setStarting(false));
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
        actions={[
          ...(places.size
            ? [
                {
                  icon: "ListFilter" as const,
                  label: t("hatsFilter"),
                  dot: scope !== ALL,
                  onPress: () => setChoosing(true),
                },
              ]
            : []),
          { icon: "Plus", label: t("hatsNew"), onPress: write },
        ]}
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
        <ListGroup>
          <ListRow
            label={t("hatsImport")}
            leading={<Icon name="Download" size={18} color={theme.fgMuted} />}
            onPress={bring}
          />
          {review && list?.hats.length ? (
            <ListRow
              label={t("hatsReview", { name: review.name })}
              sub={t("hatsReviewHint")}
              leading={<Icon name="Sparkles" size={18} color={theme.fgMuted} />}
              {...(starting ? { trailing: <Spinner size={16} />, chevron: false } : {})}
              onPress={() => !starting && setAsking(true)}
            />
          ) : null}
        </ListGroup>
        {scope === ALL ? null : (
          <Text accessibilityRole="header" style={type.rowTitle}>
            {scope === MINE ? t("hatsFilterMine") : places.get(scope)}
          </Text>
        )}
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
            {off.length ? (
              <>
                <Text accessibilityRole="header" style={type.meta}>
                  {t("hatsOffTitle")}
                </Text>
                <ListGroup style={s.off}>{off.map(row)}</ListGroup>
              </>
            ) : null}
            {!shown.length ? (
              <Text style={type.muted}>
                {t(query?.trim() ? "hatsNoMatch" : places.has(scope) ? "hatsNoneProject" : "hatsNone")}
              </Text>
            ) : null}
          </>
        )}
      </Screen>
      {choosing ? (
        <OptionSheet
          title={t("hatsFilter")}
          value={scope}
          options={[
            { value: ALL, label: t("hatsFilterAll") },
            { value: MINE, label: t("hatsFilterMine") },
            ...[...places].map(([value, label]) => ({ value, label })),
          ]}
          onPick={setScope}
          onClose={() => setChoosing(false)}
        />
      ) : null}
      {asking && review ? (
        <OptionSheet
          title={t("hatsReview", { name: review.name })}
          options={[
            { value: "all", label: t("hatsReviewAll") },
            { value: "mine", label: t("hatsReviewMine") },
          ]}
          onPick={(pick) => void start(pick === "mine")}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </Page>
  );
}

const useStyles = makeStyles(() => ({
  off: { opacity: 0.6 },
  mark: { width: 36, alignItems: "center" },
  loading: { padding: 40, alignItems: "center" },
}));
