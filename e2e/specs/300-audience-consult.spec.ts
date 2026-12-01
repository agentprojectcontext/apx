import type { ChannelInfo } from "../../packages/protocol/src/index.ts";
import { expect, open, rpc, test, until, world } from "./kit.ts";

const ACCOUNT = "consult-community";
const ROOM = "100000000000000001";
const get = async () =>
  (await rpc<{ channels: ChannelInfo[] }>("channels.list")).channels.find((c) => c.id === ACCOUNT);

test("account and room consultation settings can be changed without admitting more rooms", async ({ page }, info) => {
  const { discord } = await world.info();
  await rpc("channels.set", {
    id: ACCOUNT,
    channel: {
      type: "discord",
      label: "Acme Consult",
      agent_id: "superagent",
      rooms: {
        rooms: [{ id: ROOM, name: "general", mode: "mention" }],
      },
    },
    token: discord,
  });
  try {
    await until(async () => (await get())?.status === "running");
    await open(page, "#view=channels");
    await page.getByRole("button", { name: "Configuración de Acme Consult" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /Comportamiento/ }).click();
    const choice = dialog.getByRole("combobox", { name: "Consultar al super-agente" });
    const purpose = dialog.getByText("El bot puede pedir ayuda para responder en salas y chats con contactos.", {
      exact: false,
    });
    await expect(purpose).toBeVisible();
    await expect(choice).toContainText("Solo donde lo permitas");
    await choice.click();
    await page.getByRole("option", { name: "Permitir", exact: true }).click();
    await purpose.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("consult-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await purpose.scrollIntoViewIfNeeded();
    await expect(choice).toBeVisible();
    await page.screenshot({ path: info.outputPath("consult-account-phone.png") });
    await dialog.getByRole("button", { name: /^Salas/ }).click();
    const roomChoice = dialog.getByRole("combobox", { name: "Consultar al super-agente en #general" });
    await expect(roomChoice).toContainText("Consulta: usar el ajuste general");
    await expect(roomChoice).toBeVisible();
    await page.screenshot({ path: info.outputPath("consult-room-default-phone.png") });
    await page.setViewportSize({ width: 1280, height: 800 });
    await roomChoice.click();
    await expect(page.getByRole("option", { name: "Consulta: usar el ajuste general" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("consult-room-default-desktop.png") });
    await page.getByRole("option", { name: "Consulta: bloqueada", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(roomChoice).toContainText("Consulta: bloqueada");
    await expect(roomChoice).toBeVisible();
    await page.screenshot({ path: info.outputPath("consult-phone.png") });
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await until(async () => (await get())?.rooms?.rooms[0]?.audience_consult === false);
    const c = await get();
    expect(c?.audience_consult).toBe(true);
    expect(c?.rooms?.rooms.map((r) => [r.id, r.mode, r.audience_consult])).toEqual([[ROOM, "mention", false]]);
  } finally {
    await rpc("channels.set", { id: ACCOUNT, channel: null });
  }
});
