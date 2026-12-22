import { act, fireEvent, render } from "@testing-library/react-native";
import { t } from "../src/i18n";
import type { Message } from "../src/protocol";
import { InputCard } from "../src/ui/chat/InputCard";

type Input = Extract<Message["parts"][number], { type: "input" }>;
const question: Input = {
  type: "input",
  input_id: "ready",
  kind: "question",
  state: "pending",
  prompt: "¿Ya está desbloqueado el dispositivo de laboratorio?",
  options: ["Ya está", "Todavía no"],
};

test("a readiness option sends once without a second submit and never approves an action", async () => {
  let finish: (() => void) | undefined;
  const respond = jest.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const ui = await render(<InputCard part={question} respond={respond} />);
  expect(respond).not.toHaveBeenCalled();
  await fireEvent.press(ui.getByText("Ya está"));
  expect(respond).toHaveBeenCalledWith("ready", { text: "Ya está" });
  await fireEvent.press(ui.getByText("Todavía no"));
  expect(respond).toHaveBeenCalledTimes(1);
  await act(async () => finish?.());
});

test("open questions have no invented answers and keep free text and skip", async () => {
  const respond = jest.fn(async () => {});
  const ui = await render(
    <InputCard part={{ ...question, prompt: "Which color?", options: undefined }} respond={respond} />,
  );
  expect(ui.queryByText("Ya está")).toBeNull();
  await fireEvent.changeText(ui.getByPlaceholderText(t("yourAnswer")), "Blue, please");
  await fireEvent.press(ui.getByText(t("send")));
  expect(respond).toHaveBeenCalledWith("ready", { text: "Blue, please" });
  await fireEvent.press(ui.getByText(t("inputSkip")));
  expect(respond).toHaveBeenLastCalledWith("ready", { text: t("inputSkipped") });
});

test("multiple choices wait for submit and preserve their provided order", async () => {
  const respond = jest.fn(async () => {});
  const ui = await render(<InputCard part={{ ...question, multi: true }} respond={respond} />);
  await fireEvent.press(ui.getByText("Todavía no"));
  await fireEvent.press(ui.getByText("Ya está"));
  expect(respond).not.toHaveBeenCalled();
  const send = ui.getAllByText(t("send"));
  const selected = send[0];
  if (!selected) throw new Error("missing selected answer submit");
  await fireEvent.press(selected);
  expect(respond).toHaveBeenCalledWith("ready", { text: "Ya está, Todavía no" });
});

test("action confirmations remain accept/decline, not readiness answers", async () => {
  const respond = jest.fn(async () => {});
  const ui = await render(
    <InputCard
      part={{ ...question, kind: "confirm", prompt: "Publish this draft?", options: undefined }}
      respond={respond}
    />,
  );
  expect(ui.queryByText("Ya está")).toBeNull();
  expect(ui.queryByPlaceholderText(t("yourAnswer"))).toBeNull();
  expect(respond).not.toHaveBeenCalled();
});

const loginQuestion = {
  ...question,
  tool: "browser_sign_in",
  options: undefined,
  login: { origin: "https://example.org", kind: "username" as const },
};
test.each([true, false])("login uses only the dedicated RPC, save=%s", async (save) => {
  const call = jest.fn(async () => ({}));
  const respond = jest.fn();
  const ui = await render(
    <InputCard
      part={loginQuestion}
      respond={respond}
      client={{ call } as unknown as import("../src/protocol").ApxClient}
    />,
  );
  expect(ui.queryByPlaceholderText(t("yourAnswer"))).toBeNull();
  const field = ui.getByPlaceholderText(t("loginPass"));
  expect(field.props.secureTextEntry).toBe(true);
  await fireEvent.changeText(field, "fixture");
  const button = ui.getByText(t(save ? "loginSave" : "loginOnce"));
  await fireEvent.press(button);
  expect(call).not.toHaveBeenCalled();
  await fireEvent.changeText(ui.getByPlaceholderText(t("loginUser")), "test");
  await fireEvent.press(button);
  expect(call).toHaveBeenCalledWith("secrets.provide_login", {
    input: "ready",
    username: "test",
    password: "fixture",
    save,
  });
  expect(respond).not.toHaveBeenCalled();
  expect(ui.queryByDisplayValue("fixture")).toBeNull();
});
test("sign-in choices never offer a free text reply", async () => {
  const ui = await render(<InputCard part={{ ...question, tool: "browser_sign_in" }} respond={jest.fn()} />);
  expect(ui.queryByPlaceholderText(t("yourAnswer"))).toBeNull();
  expect(ui.getByText("Ya está")).toBeTruthy();
});
