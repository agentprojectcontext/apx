// The spend breaker: the owner writing over Telegram renews the agents' budget like writing in the app, and a
// delegation it refuses shows the owner the pause in the chat, with the ways to let agents go on.
import type { Part } from "../../packages/protocol/src/index.ts";
import { expect, open, rpc, test, until, world } from "./kit.ts";

/** Linked as the owner's Telegram account in 06-telegram. */
const owner = { id: 4242, name: "Ana" };

type Thread = { id: string; title: string };
// Asking the same worker again goes on in its session (D-190): count its answers, not its sessions.
const workerAnswers = async () => {
  const threads = (await rpc<{ threads: Thread[] }>("threads.list", { include_subthreads: true })).threads.filter((t) =>
    t.title.includes("→ Researcher: check the sources"),
  );
  let answers = 0;
  for (const t of threads) {
    const { messages } = await rpc<{ messages: { author: { kind: string; id?: string }; run_id?: string }[] }>(
      "threads.get",
      { thread: t.id },
    );
    answers += messages.filter((m) => m.author.kind === "agent" && m.run_id).length;
  }
  return answers;
};

test.afterEach(async () => {
  await rpc("agents.set_limits", { runs: 0, tokens: 0 });
});

test("the owner writing on Telegram gives agents a fresh budget each time", async () => {
  await rpc("agents.set_limits", { runs: 1, tokens: 0 });
  const before = await workerAnswers();
  await world.telegram(owner, "start a worker for the first source");
  await until(async () => (await workerAnswers()) === before + 1);
  await until(async () =>
    (await world.sentTo(owner.id)).some((m) => m.text?.includes("Got it: start a worker for the first source")),
  );
  // One unattended turn spent: only the owner's new message lets the next delegation run.
  await world.telegram(owner, "start a worker for the second source");
  await until(async () => (await workerAnswers()) === before + 2);
});

for (const mode of ["reset", "release"] as const) {
  test(`${mode} resumes paused work and keeps the notice resolved after navigation and reload`, async ({ page }) => {
    await rpc("agents.set_limits", { runs: 1, tokens: 0 });
    const chat = await rpc<{ id: string }>("threads.create", { kind: "agent", agent_id: "superagent" });
    await open(page, `#thread=${chat.id}`);
    const main = page.getByRole("main");
    const composer = main.getByRole("textbox").last();
    await composer.fill("start two workers");
    await composer.press("Enter");

    const notice = main.getByRole("status").filter({ hasText: "Researcher empieza «check the sources»" });
    await expect(notice).toContainText("En pausa: los agentes hicieron 1 turnos solos");
    await expect(notice.getByRole("button", { name: "Liberar en esta ronda" })).toBeVisible();
    const llmCalls = await world.llmCalls();
    await notice
      .getByRole("button", {
        name: mode === "reset" ? "Reiniciar presupuesto" : "Liberar en esta ronda",
      })
      .click();
    await expect(notice.getByText("Los agentes siguieron")).toBeVisible();
    // Going on gives the agent that was refused a turn of its own, without the owner typing.
    await until(async () => (await world.llmCalls()) > llmCalls);

    await open(page, "#thread=home");
    await open(page, `#thread=${chat.id}`);
    await expect(notice.getByText("Los agentes siguieron")).toBeVisible();
    await expect(notice.getByRole("button", { name: "Liberar en esta ronda" })).toHaveCount(0);
    // A previously resolved notice is durable even before the optional action code loads again.
    let allowActions = () => {};
    const actionsReady = new Promise<void>((resolve) => {
      allowActions = resolve;
    });
    await page.route("**/assets/GoOn-*.js", async (route) => {
      await actionsReady;
      await route.continue();
    });
    const history = page.waitForResponse(
      (response) =>
        response.url().endsWith("/rpc/threads.get") && response.request().postDataJSON()?.thread === chat.id,
    );
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      // Cold startup must fetch this chat before the notice's rendering budget starts.
      const response = await history;
      expect(response.ok()).toBe(true);
      const body = (await response.json()) as { ok: boolean; result: { messages: { parts: Part[] }[] } };
      expect(body.ok).toBe(true);
      const held = body.result.messages
        .flatMap((message) => message.parts)
        .filter((part) => part.type === "notice" && part.code === "breaker.held");
      expect(held).toHaveLength(1);
      expect(held[0]).toMatchObject({ vars: { thread: chat.id, resolved: mode } });
      await expect(notice.getByText("Los agentes siguieron")).toBeVisible();
      await expect(notice.getByRole("button", { name: "Reiniciar presupuesto" })).toHaveCount(0);
    } finally {
      allowActions();
    }
  });
}
