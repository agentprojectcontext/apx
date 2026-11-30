import { act, fireEvent, render } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DocumentNavigation, type DocumentRef } from "../src/chat/documents";
import { mediaFile } from "../src/chat/mediaFiles";
import { lang, t, translator } from "../src/i18n";
import { DocumentPage } from "../src/pages/DocumentPage";
import { type ApxClient, ApxError, DOCUMENT_MAX_BYTES, type Message } from "../src/protocol";
import { ChatMessage } from "../src/ui/ChatMessage";
import { ChangesCard } from "../src/ui/chat/ChangesCard";
import { Markdown } from "../src/ui/Markdown";
import { deferred } from "./transport.test-support";

jest.mock("../src/chat/mediaFiles", () => ({ mediaFile: jest.fn(async () => "file:///snapshot.md") }));
jest.mock("expo-file-system", () => ({
  File: jest.fn(() => ({ size: 50, text: async () => "# Résumé\n\nTexto **real** con ñ." })),
}));
jest.mock("../src/ui/media/VideoCarousel", () => ({ VideoCarousel: () => null }));
jest.mock("../src/i18n", () => {
  const actual = jest.requireActual("../src/i18n");
  return { ...actual, t: jest.fn(actual.t) };
});
beforeEach(() => jest.mocked(t).mockImplementation(translator(lang)));
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
const snapshot: DocumentRef = {
  kind: "snapshot",
  id: "med_report",
  name: "report.md",
  bytes: 50,
  mime: "text/markdown",
  title: "Report",
  format: "markdown",
};
const file: DocumentRef = {
  kind: "file",
  recorded: { message: "msg_changes", part: 0 },
  thread: "chat_one",
  path: "report.md",
  scratch: true,
  title: "Report",
  format: "markdown",
};
const api = (call = jest.fn(async () => ({ text: "# Live file", binary: false, truncated: false }))) =>
  ({ call }) as unknown as ApxClient;
const wrap = (children: React.ReactNode) => <SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>;

test("document cards open their snapshot rather than the source path", async () => {
  const open = jest.fn();
  const message = {
    id: "msg_one",
    thread_id: "chat_one",
    author: { kind: "agent", id: "agent_one" },
    created_at: "2026-01-01T12:00:00Z",
    parts: [
      {
        type: "file",
        media_id: snapshot.id,
        name: snapshot.name,
        bytes: 50,
        mime: snapshot.mime,
        document: { title: "Report", format: "markdown", source: { path: "/untrusted/report.md" } },
      },
    ],
  } as Message;
  const ui = await render(
    wrap(
      <DocumentNavigation.Provider value={open}>
        <ChatMessage message={message} agents={[]} respond={jest.fn()} />
      </DocumentNavigation.Provider>,
    ),
  );
  await fireEvent.press(ui.getByRole("button", { name: "Report" }));
  expect(open).toHaveBeenCalledWith(snapshot);
  const removed: Message = {
    ...message,
    parts: message.parts.map((part) => (part.type === "file" ? { ...part, removed_at: "2026-01-02T12:00:00Z" } : part)),
  };
  await ui.rerender(
    wrap(
      <DocumentNavigation.Provider value={open}>
        <ChatMessage message={removed} agents={[]} respond={jest.fn()} />
      </DocumentNavigation.Provider>,
    ),
  );
  expect(ui.getByText(t("mediaUnavailable"))).toBeVisible();
  expect(ui.getByRole("button", { name: "Report" })).toBeDisabled();
  await fireEvent.press(ui.getByRole("button", { name: "Report" }));
  expect(open).toHaveBeenCalledTimes(1);
});

test("changed text files open scoped to the chat, never the supplied cwd; unsupported and deleted files stay disabled", async () => {
  const open = jest.fn();
  const ui = await render(
    <DocumentNavigation.Provider value={open}>
      <ChangesCard
        thread="chat_one"
        message="msg_changes"
        index={0}
        part={{
          type: "changes",
          cwd: "/untrusted",
          scratch: true,
          files: [
            { path: "report.md", status: "A" },
            { path: "removed.txt", status: "D" },
            { path: "also-removed.txt", status: "MD" },
            { path: "image.png", status: "A" },
          ],
        }}
      />
    </DocumentNavigation.Provider>,
  );
  expect(ui.getAllByRole("button")).toHaveLength(1);
  expect(ui.getByRole("button", { name: /report.md/ })).toBeEnabled();
  await fireEvent.press(ui.getByText("report.md"));
  expect(open).toHaveBeenCalledWith({ ...file, title: "report.md" });
  await fireEvent.press(ui.getByText("removed.txt"));
  await fireEvent.press(ui.getByText("image.png"));
  await fireEvent.press(ui.getByText("also-removed.txt"));
  expect(open).toHaveBeenCalledTimes(1);
});

test("document code fences remain literal and never mount remote images, including nested quotes", async () => {
  const data = JSON.stringify({
    items: [{ title: "Remote", image: "https://example.com/pixel.png" }],
    fallback: "Remote",
  });
  const block = `\`\`\`apx-cards\n${data}\n\`\`\``;
  const text = `${block}\n\n${block
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")}`;
  const client = api(jest.fn().mockResolvedValue({ text, binary: false, truncated: false }));
  const ui = await render(wrap(<DocumentPage document={file} client={client} back={jest.fn()} />));
  expect(await ui.findAllByText(data)).toHaveLength(2);
  expect(JSON.stringify(ui.toJSON())).not.toContain('"uri":"https://example.com/pixel.png"');
  await ui.rerender(wrap(<Markdown text={block} />));
  expect(JSON.stringify(ui.toJSON())).toContain('"uri":"https://example.com/pixel.png"');
});

test("snapshots render Unicode Markdown and the header returns without any external opener", async () => {
  const back = jest.fn();
  const ui = await render(wrap(<DocumentPage document={snapshot} client={api()} back={back} />));
  expect(await ui.findByText("Résumé")).toBeVisible();
  expect(ui.getByText(/con ñ/)).toBeVisible();
  expect(mediaFile).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ media_id: "med_report" }));
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  expect(back).toHaveBeenCalledTimes(1);
});

test("scoped file loading, failure, retry, truncation and empty content are explicit", async () => {
  const pending = deferred<{ text: string; binary: boolean; truncated: boolean }>();
  const call = jest
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ text: "", binary: false, truncated: true });
  const client = api(call);
  const ui = await render(wrap(<DocumentPage document={file} client={client} back={jest.fn()} />));
  expect(ui.getByText(t("documentLoading"))).toBeVisible();
  await act(async () => pending.reject(new Error("Denied")));
  expect(ui.getByText(t("documentUnavailable"))).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("retry") }));
  expect(await ui.findByText(t("documentEmpty"))).toBeVisible();
  expect(ui.getByText(t("filesTruncated"))).toBeVisible();
  expect(call).toHaveBeenLastCalledWith("files.read", {
    thread: "chat_one",
    scratch: true,
    path: "report.md",
    recorded: file.recorded,
  });
});

test("a late response cannot overwrite a different document; binary files show an error", async () => {
  const pending = deferred<{ text: string; binary: boolean; truncated: boolean }>();
  const call = jest.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ binary: true });
  const client = api(call);
  const ui = await render(wrap(<DocumentPage document={file} client={client} back={jest.fn()} />));
  await ui.rerender(
    wrap(<DocumentPage document={{ ...file, path: "second.txt", format: "text" }} client={client} back={jest.fn()} />),
  );
  expect(await ui.findByText(t("documentUnavailable"))).toBeVisible();
  await act(async () => pending.resolve({ text: "Stale content", binary: false, truncated: false }));
  expect(ui.queryByText("Stale content")).toBeNull();
});

test.each([
  ["not_found", "documentNoAccess"],
  ["unauthorized", "documentNoAccess"],
] as const)("%s explains why and retains a working exit without a misleading retry", async (code, body) => {
  const back = jest.fn();
  const client = api(jest.fn().mockRejectedValue(new ApxError({ code, message: "Private error detail" })));
  const ui = await render(wrap(<DocumentPage document={file} client={client} back={back} />));
  expect(await ui.findByText(t(body))).toBeVisible();
  expect(ui.queryByRole("button", { name: t("retry") })).toBeNull();
  expect(ui.queryByText("Private error detail")).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  expect(back).toHaveBeenCalledTimes(1);
});

test.each(["en", "es"] as const)(
  "empty, permanent and temporary error states use %s wording and appropriate actions",
  async (language) => {
    const translate = translator(language);
    expect(translate("documentUnavailableBody")).toBe(
      language === "en" ? "Try opening it again in a moment." : "Probá abrirlo de nuevo en un momento.",
    );
    jest.mocked(t).mockImplementation(translate);
    const read = jest
      .fn()
      .mockResolvedValueOnce({ text: "", binary: false, truncated: false })
      .mockResolvedValueOnce({ binary: true, truncated: false })
      .mockRejectedValueOnce(new Error("offline"));
    const client = api(read);
    const back = jest.fn();
    const ui = await render(wrap(<DocumentPage document={file} client={client} back={back} />));
    expect(await ui.findByText(translate("documentEmpty"))).toBeVisible();
    expect(ui.getByText(translate("documentEmptyBody"))).toBeVisible();
    await ui.rerender(wrap(<DocumentPage document={{ ...file, path: "binary.md" }} client={client} back={back} />));
    expect(await ui.findByText(translate("documentNotText"))).toBeVisible();
    expect(ui.queryByRole("button", { name: translate("retry") })).toBeNull();
    await ui.rerender(wrap(<DocumentPage document={{ ...file, path: "offline.md" }} client={client} back={back} />));
    expect(await ui.findByText(translate("documentUnavailableBody"))).toBeVisible();
    expect(ui.getByRole("button", { name: translate("retry") })).toBeEnabled();
    await fireEvent.press(ui.getByRole("button", { name: translate("back") }));
    expect(back).toHaveBeenCalledTimes(1);
  },
);

test.each([
  `${"> ".repeat(3000)}Complete document`,
  [`|${"Heading|".repeat(100)}`, `|${"---|".repeat(100)}`, ...Array.from({ length: 100 }, () => "|a|")].join("\n"),
])("complex Markdown remains fully readable and the document exit still works: %#", async (text) => {
  const back = jest.fn();
  const client = api(jest.fn().mockResolvedValue({ text, binary: false, truncated: false }));
  const ui = await render(wrap(<DocumentPage document={file} client={client} back={back} />));
  expect(await ui.findByText(text, { exact: true })).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  expect(back).toHaveBeenCalledTimes(1);
});

test("snapshot size follows the shared protocol budget", async () => {
  const ui = await render(
    wrap(<DocumentPage document={{ ...snapshot, bytes: DOCUMENT_MAX_BYTES }} client={api()} back={jest.fn()} />),
  );
  expect(await ui.findByText("Résumé")).toBeVisible();
  await ui.rerender(
    wrap(<DocumentPage document={{ ...snapshot, bytes: DOCUMENT_MAX_BYTES + 1 }} client={api()} back={jest.fn()} />),
  );
  expect(await ui.findByText(t("documentTooLarge"))).toBeVisible();
  expect(ui.queryByRole("button", { name: t("retry") })).toBeNull();
});
