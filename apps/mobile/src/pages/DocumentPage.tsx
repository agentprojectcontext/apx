import { File } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import type { DocumentRef } from "../chat/documents";
import { mediaFile } from "../chat/mediaFiles";
import { type Key, t } from "../i18n";
import { type ApxClient, ApxError, DOCUMENT_MAX_BYTES } from "../protocol";
import { Button, EmptyState, Spinner, SubHeader } from "../ui/kit";
import { Markdown } from "../ui/Markdown";
import { makeStyles } from "../ui/theme";

class DocumentReadError extends Error {
  readonly body: Key;
  constructor(body: Key) {
    super(body);
    this.body = body;
  }
}
type ReadError = { body: Key; retry: boolean };
type Content = { text: string; truncated: boolean };
function readError(error: unknown): ReadError {
  if (error instanceof DocumentReadError) return { body: error.body, retry: false };
  if (error instanceof ApxError && ["not_found", "unauthorized", "forbidden"].includes(error.code))
    return { body: "documentNoAccess", retry: false };
  return { body: "documentUnavailableBody", retry: true };
}

async function readDocument(document: DocumentRef, client: ApxClient): Promise<Content> {
  if (document.kind === "file") {
    const result = await client.call("files.read", {
      thread: document.thread,
      scratch: document.scratch,
      recorded: document.recorded,
      path: document.path,
    });
    if (result.binary || result.text === undefined) throw new DocumentReadError("documentNotText");
    return { text: result.text, truncated: result.truncated };
  }
  if (document.bytes > DOCUMENT_MAX_BYTES) throw new DocumentReadError("documentTooLarge");
  const uri = await mediaFile(client, {
    key: document.id,
    kind: "file",
    media_id: document.id,
    name: document.name,
    mime: document.mime,
    bytes: document.bytes,
  });
  const file = new File(uri);
  if (file.size > DOCUMENT_MAX_BYTES) throw new DocumentReadError("documentTooLarge");
  return { text: await file.text(), truncated: false };
}

export function DocumentPage({
  document,
  client,
  back,
}: {
  document: DocumentRef;
  client: ApxClient;
  back: () => void;
}) {
  const s = useStyles();
  const [content, setContent] = useState<Content>();
  const [error, setError] = useState<ReadError>();
  const generation = useRef(0);
  const load = useCallback(() => {
    const current = ++generation.current;
    setContent(undefined);
    setError(undefined);
    void readDocument(document, client).then(
      (value) => current === generation.current && setContent(value),
      (error: unknown) => current === generation.current && setError(readError(error)),
    );
  }, [document, client]);
  useEffect(() => {
    load();
    return () => {
      generation.current++;
    };
  }, [load]);
  return (
    <View style={s.root}>
      <SubHeader title={document.title} back={back} />
      {error ? (
        <View style={s.state}>
          <EmptyState icon="FileText" title={t("documentUnavailable")} body={t(error.body)} />
          {error.retry ? <Button label={t("retry")} onPress={load} /> : null}
        </View>
      ) : content ? (
        <ScrollView contentContainerStyle={s.content}>
          {content.truncated ? <Text style={s.note}>{t("filesTruncated")}</Text> : null}
          {content.text ? (
            document.format === "markdown" ? (
              <Markdown text={content.text} rich={false} />
            ) : (
              <Text selectable style={s.text}>
                {content.text}
              </Text>
            )
          ) : (
            <EmptyState icon="FileText" title={t("documentEmpty")} body={t("documentEmptyBody")} />
          )}
        </ScrollView>
      ) : (
        <View style={s.state}>
          <Spinner />
          <Text style={s.note}>{t("documentLoading")}</Text>
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  root: { flex: 1, backgroundColor: theme.bg },
  content: { padding: 20, paddingBottom: 40 },
  state: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16, padding: 20 },
  note: { color: theme.fgMuted, fontSize: 13, marginBottom: 12 },
  text: { color: theme.fg, fontSize: 16, lineHeight: 24 },
}));
