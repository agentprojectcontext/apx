import { useEffect, useState } from "react";
import { View } from "react-native";
import { t } from "./i18n";
import type { ApxClient, Surface } from "./protocol";
import { EmptyState, IconTile, ListGroup, ListRow, Screen, Spinner, TopBar } from "./ui/kit";
import { SurfaceWeb, turnScreen, useTurnable } from "./ui/SurfaceWeb";
import { makeStyles } from "./ui/theme";

type Summary = Omit<Surface, "html">;

/** The owner's pinned widgets and apps, live from the core; `open` gets the one picked, to show it full screen. */
export function SurfacesScreen({ client, open }: { client: ApxClient; open: (surface: Surface) => void }) {
  const styles = useStyles();
  const [list, setList] = useState<Summary[]>();
  useEffect(() => {
    client
      .call("surfaces.list", {})
      .then((r) => setList(r.surfaces.filter((s) => s.pinned || s.in_apps || s.app)))
      .catch(() => setList([]));
  }, [client]);

  return (
    <View style={styles.root}>
      <TopBar title={t("apps")} />
      <Screen>
        {list === undefined ? (
          <View style={styles.loading}>
            <Spinner size={20} />
          </View>
        ) : list.length ? (
          <ListGroup>
            {list.map((item) => (
              <ListRow
                key={item.id}
                label={item.title}
                sub={item.name}
                leading={<IconTile icon="LayoutGrid" tone="brand" />}
                onPress={() => void client.call("surfaces.get", { surface: item.id }).then(open)}
              />
            ))}
          </ListGroup>
        ) : (
          <EmptyState title={t("apps")} body={t("noApps")} icon="LayoutGrid" />
        )}
      </Screen>
    </View>
  );
}

/** One of them, over the whole screen. */
export function SurfaceView({ surface, client, onBack }: { surface: Surface; client: ApxClient; onBack: () => void }) {
  const styles = useStyles();
  // Open on its own, a widget may turn with the phone to show larger.
  useTurnable(true);
  return (
    <View style={styles.root}>
      <TopBar
        title={surface.title}
        back={onBack}
        actions={[{ icon: "RotateCcw", label: t("widgetTurn"), onPress: () => void turnScreen().catch(() => {}) }]}
      />
      <SurfaceWeb surface={surface} client={client} />
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  root: { flex: 1, backgroundColor: theme.bg },
  loading: { padding: 40, alignItems: "center" },
}));
