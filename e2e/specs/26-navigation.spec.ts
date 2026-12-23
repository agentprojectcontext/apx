import type { Thread } from "../../packages/protocol/src/index.ts";
import { expect, open, rpc, test } from "./kit.ts";

test.beforeAll(async () => {
  await rpc("setup.finish");
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Buscador mantiene input sin resaltado y separa Esc del cierre en ambos temas", async ({ page }) => {
  await open(page);
  for (const mode of ["dark", "light"]) {
    await page
      .locator(".apx")
      .first()
      .evaluate((root, mode) => root.setAttribute("data-apx-mode", mode), mode);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.keyboard.press("ControlOrMeta+k");
      const box = page.getByRole("textbox", { name: "Buscar", exact: true });
      await expect(box).toBeFocused();
      await expect(box).toHaveCSS("outline-style", "none");
      await expect(box).toHaveCSS("box-shadow", "none");
      const geometry = await page.locator(".palette").evaluate((palette) => {
        const badge = palette.querySelector("kbd")?.getBoundingClientRect();
        const close = palette.querySelector(".apx-dialog__close")?.getBoundingClientRect();
        return { gap: badge && close ? close.left - badge.right : -1 };
      });
      expect(geometry.gap).toBeGreaterThanOrEqual(8);
      await page.keyboard.press("Escape");
      await expect(box).toBeHidden();
    }
  }
});

test("Cmd, Windows y Ctrl resaltan atajos; soltar o perder foco limpia resaltado", async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 1480, height: 800 });
  const hint = page.locator(".sidebar__search kbd");
  for (const mode of ["dark", "light"]) {
    await page
      .locator(".apx")
      .first()
      .evaluate((root, mode) => root.setAttribute("data-apx-mode", mode), mode);
    const resting = await hint.evaluate((el) => getComputedStyle(el).color);
    const active = await page
      .locator(".apx")
      .first()
      .evaluate((el) => getComputedStyle(el).color);
    for (const key of ["Meta", "Control"]) {
      await page.keyboard.down(key);
      await expect(hint).toHaveCSS("color", active);
      await page.keyboard.up(key);
      await expect(hint).toHaveCSS("color", resting);
    }
    await page.keyboard.down("Meta");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(hint).toHaveCSS("color", resting);
    await page.keyboard.up("Meta");
  }
});

test("Atrás y Adelante restauran pantalla y chat; navegar después descarta futuro", async ({ page }) => {
  const chat = await rpc<{ id: string }>("threads.create", {
    kind: "loose",
    agent_id: "superagent",
    title: "Una conversación con nombre largo para comprobar ubicación",
  });
  await open(page, `#thread=${chat.id}&panel=usage`);
  const bar = page.locator(".topbar");
  const back = bar.getByRole("button", { name: "Atrás", exact: true });
  const forward = bar.getByRole("button", { name: "Adelante", exact: true });
  await expect(back).toBeDisabled();
  await page.getByRole("button", { name: "Tareas", exact: true }).first().click();
  await page.getByRole("button", { name: "Recursos", exact: true }).first().click();
  await back.click();
  await expect(page).toHaveURL(/#view=tasks$/);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page).toHaveURL(new RegExp(`#thread=${chat.id}&panel=usage$`));
  await expect(page.getByRole("complementary", { name: "Panel lateral" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+]");
  await expect(page).toHaveURL(/#view=tasks$/);
  await forward.click();
  await expect(page).toHaveURL(/#view=resources$/);
  await expect(forward).toBeDisabled();
  await back.click();
  await page.getByRole("button", { name: "Inbox", exact: true }).click();
  await expect(forward).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+,");
  await expect(page.getByRole("dialog", { name: "Configuración" })).toBeVisible();
  await page.keyboard.press("Escape");
  await back.click();
  await expect(page).toHaveURL(/#view=tasks$/);
});

test("El navegador se cierra al pasar a otro chat; Atrás lo trae con su chat", async ({ page }) => {
  const first = await rpc<{ id: string }>("threads.create", {
    kind: "loose",
    agent_id: "superagent",
    title: "Chat con navegador",
  });
  const second = await rpc<{ id: string }>("threads.create", {
    kind: "loose",
    agent_id: "superagent",
    title: "Chat sin navegador",
  });
  await open(page, `#thread=${first.id}&panel=browser`);
  await page.setViewportSize({ width: 1480, height: 800 });
  const side = page.getByRole("complementary", { name: "Panel lateral" });
  await expect(side).toBeVisible();
  await page.getByText("Chat sin navegador", { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#thread=${second.id}$`));
  await expect(side).toBeHidden();
  await page.getByRole("button", { name: "Atrás", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#thread=${first.id}&panel=browser$`));
  await expect(side).toBeVisible();
  await page.getByRole("button", { name: "Adelante", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#thread=${second.id}$`));
});

for (const platform of ["web", "mac", "win", "linux"])
  test(`${platform}: controles accesibles y buscador a mano con un chat de título largo`, async ({ page }) => {
    const chat = await rpc<{ id: string }>("threads.create", {
      kind: "loose",
      agent_id: "superagent",
      title: "Una conversación con título tan largo que supera espacio disponible barra superior",
    });
    await page.route("**/rpc/system.updates", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: { ...body, result: { ...body.result, behind: 12, changes: ["feat: navigation"] } },
      });
    });
    await page.route("**/rpc/threads.list", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const threads = body.result.threads.map((thread: { id: string; state: string }, i: number) => ({
        ...thread,
        state: i === 0 ? "working" : i === 1 ? "input-required" : thread.state,
      }));
      await route.fulfill({ response, json: { ...body, result: { ...body.result, threads } } });
    });
    await open(page, `#thread=${chat.id}`);
    await expect(page.locator('[data-card="update"]')).toBeVisible();
    if (platform !== "web")
      await page.locator(".topbar").evaluate((bar, os) => bar.classList.add("is-desktop", `is-${os}`), platform);
    for (const width of platform === "web" ? [1480, 1280, 980, 800, 390] : [1480, 1280, 1100, 980]) {
      await page.setViewportSize({ width, height: 800 });
      const search = page.locator(".sidebar__top").getByRole("button", { name: /^Buscar/ });
      await expect(async () => {
        const geometry = await page.locator(".topbar").evaluate((bar) => {
          const controls = [...bar.querySelectorAll("button")].filter((button) => button.getClientRects().length);
          return {
            overlaps: controls
              .filter((button, i) => {
                const b = button.getBoundingClientRect();
                return controls.slice(i + 1).some((other) => {
                  const o = other.getBoundingClientRect();
                  return Math.min(b.right, o.right) - Math.max(b.left, o.left) > 1;
                });
              })
              .map((button) => button.getAttribute("aria-label")),
            outOfBounds: controls
              .filter((button) => {
                const b = button.getBoundingClientRect();
                return b.left < 0 || b.right > innerWidth;
              })
              .map((button) => button.getAttribute("aria-label")),
          };
        });
        expect(geometry.overlaps, `overlaps at ${width}px`).toEqual([]);
        expect(geometry.outOfBounds).toEqual([]);
      }).toPass({ timeout: 3000 });
      await search.click();
      await expect(page.getByRole("textbox", { name: "Buscar", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
    }
  });

test("Sesiones externas y Canales son una fila que abre su lista al lado, también con la barra plegada", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1480, height: 800 });
  await page.route("**/rpc/engines.status", (route) =>
    route.fulfill({
      json: {
        ok: true,
        result: { engines: [{ id: "codex", label: "Codex", installed: true, logged_in: false, default: false }] },
      },
    }),
  );
  await open(page);
  const sidebar = page.locator(".sidebar");
  const engine = page.getByRole("dialog", { name: "Sesiones externas" }).getByRole("button", { name: /^Codex/ });
  const manage = page.getByRole("dialog", { name: "Canales" }).getByRole("button", { name: "Administrar canales" });
  for (const rail of [false, true]) {
    if (rail) await page.getByRole("separator", { name: "Plegar o cambiar el ancho de la barra", exact: true }).click();
    await sidebar.getByRole("button", { name: /^Sesiones externas/ }).click();
    await expect(engine).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(engine).toBeHidden();
    await sidebar.getByRole("button", { name: /^Canales/ }).click();
    await expect(manage).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(manage).toBeHidden();
  }
});

test("Canales: todos en su lista, con sin leer, y el orden que les da el dueño queda guardado", async ({ page }) => {
  await page.setViewportSize({ width: 1480, height: 800 });
  const chat = await rpc<{ id: string }>("threads.create", {
    kind: "loose",
    agent_id: "superagent",
    title: "Avisos Slack",
  });
  await page.route("**/rpc/channels.list", (route) =>
    route.fulfill({
      json: {
        ok: true,
        result: {
          channels: ["telegram", "discord", "slack"].map((id) => ({
            id,
            type: id,
            label: id[0]?.toUpperCase() + id.slice(1),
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
  await page.route("**/rpc/threads.list", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.result.threads = body.result.threads.map((thread: Thread) =>
      thread.id === chat.id
        ? { ...thread, channel: { id: "slack", conversation: "slack-e2e" }, unread: 3 }
        : { ...thread, unread: 0 },
    );
    await route.fulfill({ response, json: body });
  });
  await open(page);
  const nav = page.locator(".sidebar").getByRole("button", { name: /^Canales/ });
  const rows = page.locator(".channelsnav__shown [data-channel-id]");
  const ids = () => rows.evaluateAll((all) => all.map((row) => row.getAttribute("data-channel-id")));
  await expect(nav.locator(".sideflyout__alert")).toBeAttached();
  await nav.click();
  // The one with news comes first.
  await expect.poll(async () => (await ids())[0]).toBe("slack");
  await expect(page.locator('[data-channel-id="slack"] .apx-nav__count')).toHaveText("3");
  const last = (await ids()).at(-1) as string;
  await page.locator(`[data-channel-id="${last}"]`).hover();
  await page
    .locator(`[data-channel-id="${last}"]`)
    .getByRole("button", { name: /^Opciones de / })
    .click();
  await page.getByRole("menuitem", { name: "Mostrar primero" }).click();
  await page.reload();
  await nav.click();
  await expect.poll(async () => (await ids())[0]).toBe(last);
});
