import { type ElectronApplication, expect, test } from "@playwright/test";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { tempDir } from "../../apps/core/src/testkit/platform.ts";
import { ALL_SLIDES } from "../../apps/web/src/shell/welcomeFilm.ts";
import { pickAccount, until } from "../specs/kit.ts";
import { launchDesktop } from "./app-shell.test-support.ts";

const accounts = [
  { id: "instagram-e2e", type: "instagram", label: "Instagram Acme" },
  { id: "telegram-empty-e2e", type: "telegram", label: "Telegram Acme" },
  { id: "email-e2e", type: "email", label: "Email Acme" },
] as const;

const empty = "Todavía no hay mensajes en este canal";
const filtered = "Nada de acá coincide con el filtro";

test("Desktop distingue una cuenta sin mensajes de una búsqueda o un filtro sin resultados", async () => {
  const info = test.info();
  const sandbox = tempDir("apx-desktop-channel-inbox-");
  let app: ElectronApplication | undefined;
  let env: Awaited<ReturnType<typeof startCore>> | undefined;
  try {
    env = await startCore({ port: 0, llm: scriptedLlm(() => say("Ready.")) });
    const { core, client, home } = env;
    await client.call("setup.finish", {});
    for (const { id, ...account } of accounts) {
      // Test real account rows without connecting to external providers.
      await client.call("channels.set", {
        id,
        channel: { ...account, enabled: false, agent_id: "superagent" },
        ...(account.type === "telegram" ? { token: "test-only-telegram-token" } : {}),
      });
    }
    app = await launchDesktop(sandbox.path, { home, url: core.url });
    const main = await until(async () =>
      app?.windows().find((page) => page.url().startsWith(core.url) && !page.url().includes("quick=1")),
    );
    const errors: string[] = [];
    main.on("pageerror", (error) => errors.push(error.message));
    main.on("console", (message) => {
      if (message.type() === "error" && !/favicon|net::ERR_ABORTED/.test(message.text())) errors.push(message.text());
    });
    await main.emulateMedia({ colorScheme: "dark" });
    await main.addInitScript(
      ({ origin, seen }) => {
        if (window !== window.top || location.origin !== origin) return;
        localStorage.setItem("apx.corner", JSON.stringify({ discord: true, star: true, welcomeSeen: seen }));
        localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
      },
      { origin: new URL(core.url).origin, seen: ALL_SLIDES },
    );
    await main.route("**/rpc/storage.status", (route) =>
      route.fulfill({
        json: {
          ok: true,
          result: {
            free_bytes: 100 * 1024 ** 3,
            total_bytes: 500 * 1024 ** 3,
            low: false,
            threshold_bytes: 5 * 1024 ** 3,
          },
        },
      }),
    );
    await main.reload();
    const inbox = main.locator(".inbox");
    const list = inbox.locator(".inbox__list");
    const search = inbox.getByRole("searchbox", { name: "Buscar chats" });
    await pickAccount(main, "Instagram Acme");
    await expect(search).toHaveValue("");
    await expect(list.getByText(empty, { exact: true })).toBeVisible();
    await main.screenshot({ path: info.outputPath("instagram-vacio-oscuro.png") });

    const title = "Factura de Northwind";
    const mail = core.store.threads.create({
      kind: "channel",
      title,
      agent_ids: ["superagent"],
      channel: { id: "email-e2e", conversation: "northwind" },
    });
    await pickAccount(main, "Telegram Acme");
    await expect(list.getByText(empty, { exact: true })).toBeVisible();
    await search.fill("No existe");
    await expect(list.getByText("Sin resultados", { exact: true })).toBeVisible();
    await search.press("Escape");
    await expect(list.getByText(empty, { exact: true })).toBeVisible();

    await pickAccount(main, "Email Acme");
    await expect(list.getByText(title, { exact: true })).toBeVisible();
    await main.screenshot({ path: info.outputPath("email-con-chat.png") });
    await search.fill("No existe");
    await expect(list.getByText("Sin resultados", { exact: true })).toBeVisible();
    await main.screenshot({ path: info.outputPath("busqueda-sin-resultados.png") });
    await search.press("Escape");
    await expect(list.getByText(title, { exact: true })).toBeVisible();
    await inbox.locator(".inbox__accountlabel").click();
    await main.getByText("Todos los chats", { exact: true }).click();
    await inbox.getByRole("radio", { name: "Canales" }).click();
    await inbox.locator(".inboxfilter__btn").click();
    await main.locator(".inboxfilter.apx-popover .apx-pickrow", { hasText: "Email Acme" }).click();
    await main.keyboard.press("Escape");
    await expect(list.getByText(filtered, { exact: true })).toBeVisible();

    await client.call("threads.update", { thread: mail.id, archived: true });
    await pickAccount(main, "Instagram Acme");
    await expect(list.getByText(empty, { exact: true })).toBeVisible();
    await main.setViewportSize({ width: 390, height: 800 });
    const toList = main.getByRole("button", { name: "Volver a los chats" });
    const emptyState = list.getByText(empty, { exact: true });
    await expect(toList).toBeVisible();
    await toList.click();
    await expect(emptyState).toBeInViewport({ ratio: 1 });
    await main.screenshot({ path: info.outputPath("instagram-vacio-angosto.png"), animations: "disabled" });
    await main.setViewportSize({ width: 1280, height: 800 });
    await pickAccount(main, "Email Acme");
    await expect(list.getByRole("button", { name: /^Archivados/ })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await app?.close();
    await env?.core.close();
    await env?.cleanup();
    await sandbox.remove();
  }
});
