// A contact whose message nobody answered: one notice for them, which opens their chat on what happened and what the
// owner can do. Nothing reaches the contact until the owner presses.
import { expect, open, rpc, test, until, world } from "./kit.ts";

const VERA = { id: 1717, name: "Vera" };

test("the notice of a failed answer opens the contact's chat, where the owner answers", async ({ page }, info) => {
  // A dropped connection is tried again a few times before the turn fails.
  test.setTimeout(120_000);
  await world.telegram(VERA, "hello");
  const code = /\b(\d{6})\b/.exec((await until(async () => (await world.sentTo(VERA.id))[0]))?.text ?? "")?.[1];
  await rpc("pairing.respond", { code, decision: "contact", name: VERA.name });
  type Notice = { ref?: string; title: string; body: string; read_at?: string; thread_id?: string };
  const told = async () =>
    (await rpc<{ notifications: Notice[] }>("notifications.list")).notifications.filter(
      (n) => n.title === "Vera" && n.ref?.startsWith("unanswered:"),
    );
  await world.telegram(VERA, "lose the connection: is Thursday free?");
  await until(async () => (await told()).length === 1, 40_000);
  await world.telegram(VERA, "lose the connection: are you there?");
  const thread = (await told())[0]?.thread_id as string;
  await until(async () => {
    const { runs } = await rpc<{ runs: Array<{ state: string }> }>("threads.get", { thread });
    return runs.filter((r) => r.state === "failed").length === 2;
  }, 40_000);
  expect(await told()).toHaveLength(1);

  await open(page);
  await page.getByRole("button", { name: /avisos para vos$/ }).click();
  await page.getByRole("dialog", { name: "Notificaciones" }).getByText("No pude responderle a Vera").click();
  const card = page.getByRole("region", { name: /no pudo contestarle a Vera$/ });
  await expect(card).toBeInViewport();
  await expect(card.getByText("No se pudo llegar al proveedor del modelo: sin conexión.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Que lo intente de nuevo" })).toBeEnabled();
  await page.screenshot({ path: info.outputPath("desktop.png") });

  const before = (await world.sentTo(VERA.id)).length;
  await card.getByRole("button", { name: "Contestar yo" }).click();
  await page.keyboard.type("Thursday at ten works.");
  expect((await world.sentTo(VERA.id)).length).toBe(before);
  await page.keyboard.press("Enter");
  await until(async () => (await world.sentTo(VERA.id)).some((m) => m.text?.includes("Thursday at ten works.")));
  await expect(card).toBeHidden();
  await until(async () => (await told()).every((n) => n.read_at));
});
