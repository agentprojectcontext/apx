import type { ChannelInfo } from "../../packages/protocol/src/index.ts";
import { expect, open, rpc, test, until, world } from "./kit.ts";

const ACCOUNT = "discord-hours";
const get = async () =>
  (await rpc<{ channels: ChannelInfo[] }>("channels.list")).channels.find((c) => c.id === ACCOUNT);

test("Discord hours: the two room options start off and save independently at desktop and phone widths", async ({
  page,
}, info) => {
  const { discord } = await world.info();
  await rpc("channels.set", {
    id: ACCOUNT,
    channel: {
      type: "discord",
      label: "Acme Discord",
      agent_id: "superagent",
      rooms: { rooms: [{ id: "100000000000000001", name: "help", mode: "mention" }] },
    },
    token: discord,
  });
  try {
    await until(async () => (await get())?.status === "running");
    await open(page, "#view=channels");
    const manage = page.getByRole("button", { name: "Configuración de Acme Discord" });
    const dialog = page.getByRole("dialog");
    const behavior = async () => {
      await manage.click();
      await dialog.getByRole("button", { name: "Comportamiento" }).click();
    };
    await behavior();
    const hours = dialog.getByRole("switch", { name: "Horario de atención" });
    const notice = dialog.getByRole("switch", { name: "Avisar fuera del horario" });
    const reopen = dialog.getByRole("switch", { name: "Responder al reabrir" });
    await expect(notice).toHaveCount(0);
    await hours.click();
    await expect(
      dialog.getByText("El bot sigue este horario para responderles a otras personas.", { exact: false }),
    ).toBeVisible();
    await expect(notice).not.toBeChecked();
    await expect(reopen).not.toBeChecked();
    await notice.click();
    await notice.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("discord-hours-desktop.png") });
    await dialog.getByRole("button", { name: "Guardar y cerrar" }).click();
    await until(async () => (await get())?.hours?.discord_notice);
    expect((await get())?.hours?.discord_reopen).toBeFalsy();

    await page.setViewportSize({ width: 390, height: 844 });
    await behavior();
    await expect(notice).toBeChecked();
    await notice.click();
    await reopen.click();
    await reopen.scrollIntoViewIfNeeded();
    const modal = await dialog.boundingBox();
    const end = await dialog.getByRole("textbox", { name: "Hasta" }).boundingBox();
    expect(modal && end && end.x + end.width <= modal.x + modal.width).toBe(true);
    await page.screenshot({ path: info.outputPath("discord-hours-phone.png") });
    const save = dialog.getByRole("button", { name: "Guardar y cerrar" });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    await page.screenshot({ path: info.outputPath("discord-hours-phone-save.png") });
    await save.click();
    await until(async () => (await get())?.hours?.discord_reopen);
    expect((await get())?.hours?.discord_notice).toBe(false);
  } finally {
    await rpc("channels.set", { id: ACCOUNT, channel: null });
  }
});
