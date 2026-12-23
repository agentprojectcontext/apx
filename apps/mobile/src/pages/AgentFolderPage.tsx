import { useCallback, useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { fullWhen } from "../format";
import type { Project } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { folderFile, type Result } from "../protocol";
import { flash } from "../ui/Flash";
import { Button, Card, EmptyState, Page, Screen, Segmented, Spinner, TopBar, useType } from "../ui/kit";
import { makeStyles } from "../ui/theme";

type File = Result<"projects.folder_versions">["files"][number];
type Keep = "apx" | "apc";
const newer = (f: File): Keep => (f.apc.at > f.apx.at ? "apc" : "apx");
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

function nameOf(path: string): string {
  const file = folderFile(path);
  if (file.is === "agent") return t("folderAgent", { name: file.name });
  return file.is === "settings" ? t("folderSettings") : file.is === "memory" ? t("folderMemory") : path;
}

/** A project with two versions of the same files: the owner picks which stays; a copy of the other is kept. */
export function AgentFolderPage({
  project,
  call,
  back,
}: {
  project: Project | undefined;
  call: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  back: () => void;
}) {
  const type = useType();
  const s = useStyles();
  const id = project?.id;
  const [files, setFiles] = useState<File[]>();
  const [failed, setFailed] = useState<string>();
  const [picks, setPicks] = useState<Record<string, Keep>>({});
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    if (!id) return;
    setFailed(undefined);
    call("projects.folder_versions", { project: id }).then(
      (r) => setFiles((r as Result<"projects.folder_versions">).files),
      (error) => setFailed(said(error)),
    );
  }, [id, call]);
  useEffect(load, [load]);
  const pick = (f: File) => picks[f.path] ?? newer(f);
  const run = async (method: string, params: Record<string, unknown>) => {
    setBusy(true);
    try {
      await call(method, params);
      flash(t("folderDone"), "Check");
      back();
    } catch (error) {
      Alert.alert(t("folderNotDone"), said(error));
      setBusy(false);
      load();
    }
  };
  const side = (f: File, which: Keep) => {
    const label = t(which === "apx" ? "folderInUse" : "folderBefore");
    return newer(f) === which ? t("folderNewer", { label }) : label;
  };
  return (
    <Page>
      <TopBar title={files?.length ? t("folderPick") : t("folderTitle")} sub={project?.name} back={back} />
      <Screen>
        {!project ? (
          <EmptyState title={t("folderGone")} />
        ) : failed ? (
          <EmptyState title={t("folderNotRead")} body={failed} />
        ) : !files ? (
          <Spinner />
        ) : files.length === 0 && !project.legacy_folder ? (
          <EmptyState title={t("folderAllSet")} body={t("folderAllSetBody")} />
        ) : files.length === 0 ? (
          <>
            <Text style={type.muted}>{t("folderStillBody")}</Text>
            <Button
              label={t("folderRetry")}
              busy={busy}
              onPress={() => void run("projects.move_folder", { project: id })}
            />
          </>
        ) : (
          <>
            <Text style={type.muted}>{t("folderBody")}</Text>
            {files.map((f) => (
              <Card key={f.path} style={s.card}>
                <Text style={s.name}>{nameOf(f.path)}</Text>
                <View>
                  <Text style={type.meta}>{t("folderInUseWhen", { when: fullWhen(f.apx.at) })}</Text>
                  <Text style={type.meta}>{t("folderBeforeWhen", { when: fullWhen(f.apc.at) })}</Text>
                </View>
                <Segmented
                  value={pick(f)}
                  onChange={(keep) => setPicks((p) => ({ ...p, [f.path]: keep }))}
                  options={[
                    { value: "apx", label: side(f, "apx") },
                    { value: "apc", label: side(f, "apc") },
                  ]}
                />
              </Card>
            ))}
            <Button
              label={t("folderKeep")}
              busy={busy}
              onPress={() =>
                void run("projects.keep_versions", {
                  project: id,
                  files: files.map((f) => ({ path: f.path, keep: pick(f) })),
                })
              }
            />
          </>
        )}
      </Screen>
    </Page>
  );
}

const useStyles = makeStyles((theme) => ({
  card: { gap: 10, padding: 14 },
  name: { color: theme.fg, fontSize: 15, fontWeight: "600" },
}));
