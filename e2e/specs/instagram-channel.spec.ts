import {
  deliverInstagram,
  fakeInstagram,
  IG,
  IG_KEYS,
  igComment,
} from "../../apps/core/src/channels/fake-instagram.test-support.ts";
import { instagramAdapter } from "../../apps/core/src/channels/instagram.ts";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, newChannel, open, pickApp, rpc, test, until } from "./kit.ts";

test("Instagram asks for its three keys, and the access token only if there is one", async ({ page }) => {
  await rpc("setup.finish", {});
  await open(page);
  await newChannel(page);
  await pickApp(page, "Instagram");
  const dialog = page.getByRole("dialog", { name: "Conectar Instagram" });
  await expect(dialog.getByText(/generá ahí mismo un token de acceso/)).toBeVisible();
  const connect = dialog.getByRole("button", { name: "Conectar", exact: true });
  await expect(connect).toBeDisabled();
  await dialog.getByLabel("ID de la cuenta de Instagram", { exact: true }).fill("17855555555555555");
  await dialog.getByLabel("Clave secreta de la app de Instagram", { exact: true }).fill("ab".repeat(16));
  await expect(connect).toBeDisabled();
  await dialog.getByLabel("Token de verificación", { exact: true }).fill("example-verify-token");
  await expect(connect).toBeEnabled();
  const access = dialog.getByLabel("Token de acceso (para publicar)", { exact: true });
  await access.fill("not-a-token");
  await expect(connect).toBeDisabled();
  await access.fill(IG.access);
  await expect(connect).toBeEnabled();
});

test("use saved variables in a social channel without showing their values", async ({ page }) => {
  await rpc("setup.finish", {});
  const secret = "cd".repeat(16);
  const { project } = await rpc<{ project: { id: string } }>("projects.create", { name: "Northwind channel" });
  await rpc("secrets.set", { name: "TEST_IG_SECRET", project: project.id, value: secret });
  await rpc("secrets.set", { name: "TEST_IG_SECRET", value: "invalid-global-value" });
  await rpc("secrets.set", { name: "TEST_IG_VERIFY", value: "verify-token-for-e2e" });
  try {
    await open(page);
    await newChannel(page);
    await pickApp(page, "Instagram");
    const dialog = page.getByRole("dialog", { name: "Conectar Instagram" });
    await dialog.getByLabel("ID de la cuenta de Instagram", { exact: true }).fill("17855555555555555");
    for (const [label, name] of [
      ["Clave secreta de la app de Instagram", "TEST_IG_SECRET"],
      ["Token de verificación", "TEST_IG_VERIFY"],
    ]) {
      await dialog.getByRole("button", { name: `Usar una variable ${label}` }).click();
      const scoped = name === "TEST_IG_SECRET";
      if (scoped) await expect(page.getByRole("option", { name: `${name} · Global` })).toBeVisible();
      await page.getByRole("option", { name: `${name} · ${scoped ? "Northwind channel" : "Global"}` }).click();
      await expect(
        dialog.getByText(`secret://${scoped ? `~${project.id}/` : ""}${name}`, { exact: true }),
      ).toBeVisible();
    }
    await expect(dialog).not.toContainText(secret);
    await dialog.getByRole("button", { name: "Conectar", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "¿Quién atiende?" })).toBeVisible();
  } finally {
    await rpc("secrets.set", { name: "TEST_IG_SECRET", project: project.id, value: null });
    await rpc("secrets.set", { name: "TEST_IG_SECRET", value: null });
    await rpc("secrets.set", { name: "TEST_IG_VERIFY", value: null });
  }
});

const REPLIES: Record<string, string> = {
  "11": "¡Gracias! El circuito nuevo sale en enero.",
  "12": "Sí, anda en Mac y en Windows.",
  "15": "Podés probar la demo gratis en la página del juego.",
};

test.describe("comments", () => {
  test.use({ shortChannelSettings: true });

  for (const [width, colorScheme] of [
    [1280, "light"],
    [390, "dark"],
  ] as const)
    test(`each person who comments has a chat, with its reply to publish or edit (${width})`, async ({
      page,
    }, info) => {
      const graph = await fakeInstagram();
      const env = await startCore({
        port: 0,
        llm: scriptedLlm((req) => {
          const asked = /public reply to comment #(\d+)/.exec(String(req.messages.at(-1)?.content))?.[1] ?? "";
          return say(REPLIES[asked] ?? "Gracias por comentar.");
        }),
        channelAdapters: { instagram: (_c, secret) => instagramAdapter(secret, graph.url) },
      });
      const { client: api, core } = env;
      const shot = (name: string) =>
        page.screenshot({ path: info.outputPath(`${name}-${width}.png`), animations: "disabled" });
      try {
        await api.call("setup.finish", {});
        await api.call("webhooks.set", { mode: "custom", url: "https://example.org" });
        const { id } = await api.call("channels.add", {
          type: "instagram",
          label: "Acme Bikes",
          token: IG_KEYS.join("\n"),
        });
        await api.call("channels.finish", { id, line: "business", answers: { kind: "new", name: "Recepción" } });
        await until(async () => (await api.call("channels.list", {})).channels[0]?.status === "running");
        const { port } = await api.call("webhooks.get", {});
        const deliver = (...changes: object[]) => deliverInstagram(`http://127.0.0.1:${port}/hooks/${id}`, { changes });
        const pending = async () => (await api.call("contacts.suggestions.list", {})).suggestions.length;

        await page.emulateMedia({ colorScheme });
        await page.addInitScript(() => {
          if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
        });
        await page.setViewportSize({ width, height: 844 });
        const settings = page.getByRole("dialog", { name: "Acme Bikes" });
        const gear = page.getByRole("button", { name: "Configuración de Acme Bikes" });

        // What it needs to publish is said where the comments are, and added on its own.
        await page.goto(`${core.url}/#view=channels`);
        await gear.click();
        await expect(settings.getByText("Todavía no puede publicar: falta el token de acceso.")).toBeVisible();
        await expect(settings.getByText("Canales", { exact: true })).toHaveCount(0);
        await shot("1-settings");
        await settings.getByRole("combobox", { name: "Comentarios" }).scrollIntoViewIfNeeded();
        await settings.getByRole("combobox", { name: "Comentarios" }).click();
        await shot("2-comments-choice");
        await expect(page.getByRole("option")).toHaveText([
          "Te muestra antes de publicar",
          "Publica sin preguntarte",
          "No contesta",
        ]);
        await page.keyboard.press("Escape");
        await settings.getByRole("button", { name: "Agregarlo" }).click();
        await settings.getByLabel("Token de acceso (para publicar)").fill(IG.access);
        await shot("3-token");
        await settings.locator(".acct__fold").getByRole("button", { name: "Guardar", exact: true }).click();
        await expect(settings.getByText("Puede publicar las respuestas en Instagram.")).toBeVisible();
        await until(async () => (await api.call("channels.list", {})).channels[0]?.status === "running");
        await settings.getByRole("button", { name: /^Comentarios/ }).click();
        await shot("4-comments-advanced");
        await settings.getByRole("switch", { name: "Avanzado" }).click();

        // What it may use: a step inside the settings, with a way back that does not close them.
        await settings.getByRole("button", { name: "Sumar", exact: true }).click();
        const add = page.getByRole("dialog", { name: "Sumar algo que pueda hacer" });
        await expect(add.getByRole("button", { name: "Volver" })).toBeVisible();
        await expect(add.getByRole("button", { name: "Cerrar" })).toHaveCount(0);
        await shot("5-add");
        await add.getByRole("button", { name: "Volver" }).click();
        await expect(add).toHaveCount(0);
        await expect(settings).toBeVisible();
        await settings.getByRole("button", { name: "Cerrar", exact: true }).click();

        // Two people on the same reel, one of them on another too: two chats, every comment a line of its author's.
        const juan = { username: "juancito" };
        await deliver(
          igComment("11", "222", "911", "comments", { ...juan, text: "¡Qué lujo! ¿Cuándo sale el circuito nuevo?" }),
          igComment("15", "333", "911", "comments", { username: "pedrito", text: "¿Dónde lo bajo?" }),
        );
        await deliver(igComment("12", "222", "912", "comments", { ...juan, text: "¿Anda en Windows?" }));
        await until(async () => (await pending()) === 3);
        const thread = core.store.threads.byConversation(id, "222")?.id;
        const other = core.store.threads.byConversation(id, "333")?.id;
        expect(core.store.messages.list(thread ?? "")).toHaveLength(2);
        expect(core.store.messages.list(other ?? "")).toHaveLength(1);

        await page.goto(`${core.url}/#view=channels&channel=${id}`);
        await expect(page.getByText("Vinculá tu Instagram")).toHaveCount(0);
        await page.getByText("@juancito").first().click();
        const chat = page.getByRole("region", { name: "@juancito" });
        await expect(chat.getByText("¡Qué lujo! ¿Cuándo sale el circuito nuevo?")).toBeVisible();
        await expect(chat.getByText("¿Anda en Windows?")).toBeVisible();
        await expect(chat.getByText("¿Dónde lo bajo?")).toHaveCount(0);
        await expect(chat.getByText(/#11/)).toHaveCount(0);
        const drafts = chat.locator(".chan__draft");
        await expect(drafts).toHaveCount(2);
        await shot("6-chat");
        await drafts.nth(0).getByRole("button", { name: "Publicar" }).click();
        await until(async () => graph.published.length === 1);
        await expect(drafts).toHaveCount(1);
        await drafts.getByRole("button", { name: "Editar" }).click();
        await drafts.getByRole("textbox").fill("Sí, y pronto en Linux.");
        await shot("7-edit");
        await drafts.getByRole("button", { name: "Publicar" }).click();
        await until(async () => graph.published.length === 2);
        expect(graph.published).toEqual([
          { comment: "11", message: REPLIES["11"] },
          { comment: "12", message: "Sí, y pronto en Linux." },
        ]);
        await expect(drafts).toHaveCount(0);
        await expect(chat.getByText("Sí, y pronto en Linux.")).toBeVisible();
        await shot("8-published");
      } finally {
        await page.goto("about:blank");
        await env.core.close();
        await env.cleanup();
        graph.close();
      }
    });
});
