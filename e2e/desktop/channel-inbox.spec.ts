import { type ElectronApplication, expect, test } from "@playwright/test";
import { tempDir } from "../../apps/core/src/testkit/platform.ts";
import { ALL_SLIDES } from "../../apps/web/src/shell/welcomeFilm.ts";
import type { Thread } from "../../packages/protocol/src/index.ts";
import { pickAccount, rpc, until, world } from "../specs/kit.ts";
import { launchDesktop } from "./app-shell.test-support.ts";

const accounts = [
  { id: "instagram-e2e", type: "instagram", label: "Instagram Acme" },
  { id: "telegram-empty-e2e", type: "telegram", label: "Telegram Acme" },
  { id: "email-e2e", type: "email", label: "Email Acme" },
];

const empty = "Todavía no hay mensajes en este canal";
const filtered = "Nada de acá coincide con el filtro";

test("Desktop distingue una cuenta sin mensajes de una búsqueda o un filtro sin resultados", async () => {
  const info = test.info();
  const sandbox = tempDir("apx-desktop-channel-inbox-");
  let app: ElectronApplication | undefined;
  let seededThread: Thread | undefined;
  try {
    await rpc("setup.finish");
    const title = "Factura de Northwind";
    seededThread = await rpc<Thread>("threads.create", { kind: "loose", agent_id: "superagent", title });
    const mail = { ...seededThread, channel: { id: "email-e2e", conversation: "northwind" } };
    app = await launchDesktop(sandbox.path);
    const { core } = await world.info();
    const main = await until(async () =>
      app?.windows().find((page) => page.url().startsWith(core) && !page.url().includes("quick=1")),
    );
    const errors: string[] = [];
    main.on("pageerror", (error) => errors.push(error.message));
    main.on("console", (message) => {
      if (message.type() === "error" && !/favicon|net::ERR_ABORTED/.test(message.text())) errors.push(message.text());
    });
    await main.emulateMedia({ colorScheme: "dark" });
    await main.evaluate((seen) => {
      localStorage.setItem("apx.corner", JSON.stringify({ discord: true, star: true, welcomeSeen: seen }));
      localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    }, ALL_SLIDES);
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
    // Use account fixtures without signing in to any external service.
    await main.route("**/rpc/channels.list", (route) =>
      route.fulfill({
        json: {
          ok: true,
          result: {
            channels: accounts.map((account) => ({
              ...account,
              enabled: true,
              agent_id: "superagent",
              strangers: "pair",
              concurrency: "queue",
              owner_thread: "own",
              token_set: true,
              status: "running",
            })),
          },
        },
      }),
    );
    let threads: Thread[] = [];
    await main.route("**/rpc/threads.list", (route) => route.fulfill({ json: { ok: true, result: { threads } } }));
    await main.route("**/rpc/threads.get", async (route) => {
      if (route.request().postDataJSON().thread !== mail.id) return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      json.result.thread = mail;
      await route.fulfill({ response, json });
    });
    const inbox = main.locator(".inbox");
    const list = inbox.locator(".inbox__list");
    const search = inbox.getByRole("searchbox", { name: "Buscar chats" });

    const reloadInbox = async () => {
      await main.evaluate(() => {
        location.hash = "view=inbox";
      });
      await main.reload();
    };
    await reloadInbox();
    await pickAccount(main, "Instagram Acme");
    await expect(search).toHaveValue("");
    await expect(list.getByText(empty, { exact: true })).toBeVisible();
    await main.screenshot({ path: info.outputPath("instagram-vacio-oscuro.png") });

    threads = [mail];
    await reloadInbox();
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

    threads = [{ ...mail, archived: true }];
    await reloadInbox();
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
    await sandbox.remove();
    if (seededThread) await rpc("threads.delete", { thread: seededThread.id });
  }
});
