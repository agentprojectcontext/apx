// A hat made by chatting (DECISIONS.md#d-349): the card of one the owner asked for, with what to do next, and the card
// of one that waits for them. Desktop and phone width, light and dark.

import { asCall, hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { SUPER_AGENT_ID } from "../../packages/protocol/src/index.ts";
import { expect, test } from "./kit.ts";

const HOW =
  "Medí antes de tocar nada y anotá cada medida.\n\nMostrá una vista de la pieza antes de imprimirla.\n\n- Rodamientos y arandelas: contá cuántos hay y dónde van.\n- Correas: revisá la alineación en cada polea.\n\nCuando algo no cierre, decilo antes de seguir.";

test("a hat asked for in a chat is made at once, and goes on an agent from its card", async ({ page }, info) => {
  test.setTimeout(90_000);
  const h = await hatsProject({ port: 0 });
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled" });
  const wide = () => page.setViewportSize({ width: 1280, height: 860 });
  const both = async (name: string) => {
    await shot(`${name}-pc`);
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(`${name}-tel`);
    await wide();
  };
  const mine = async (name: string) => (await h.call("hats.list", {})).hats.find((x) => x.name === name);
  try {
    await h.apply();
    await h.call("setup.finish", {});
    const { id } = await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID });
    await page.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
    });
    await h.send(
      id,
      asCall("hat_write", {
        name: "Impresoras 3D",
        description: "Diseño y armado de impresoras 3D",
        instructions: HOW,
        shape: "hardhat",
        asked: true,
      }),
    );
    await wide();
    await page.goto(`${h.env.core.url}/#thread=${id}`);
    const chat = page.locator("section.chat");
    const card = chat.locator(".chplan").last();
    await expect(card.getByRole("heading", { name: "Impresoras 3D" })).toBeVisible();
    await expect(card.getByText("Guardado")).toBeVisible();
    // One line: how it works is on its page.
    await expect(card.getByText("Cómo trabaja")).toHaveCount(0);
    expect((await card.boundingBox())?.height).toBeLessThan(72);
    const hat = await mine("Impresoras 3D");
    expect(hat).toBeDefined();
    await both("1-creado");
    await card.getByRole("button", { name: "Qué hacer con Impresoras 3D" }).click();
    await page.getByRole("menuitem", { name: "Empezar una sesión con Rosa" }).click();
    await expect
      .poll(() => h.store.threads.list().filter((t) => t.agent_ids[0] === h.lead && t.hat === hat?.id).length)
      .toBe(1);
    await expect(page).not.toHaveURL(new RegExp(id));
    await both("2-sesion");

    // Its own idea, in a chat with the agent that wears it.
    const own = await h.chat();
    await h.send(own, asCall("hat_write", { name: "Revisar", instructions: "Mirá todo dos veces.", shape: "beret" }));
    await page.goto(`${h.env.core.url}/#thread=${own}`);
    await expect(card.getByRole("heading", { name: "Revisar" })).toBeVisible();
    expect(await mine("Revisar")).toBeUndefined();
    await both("3-propuesto");
    await card.getByRole("button", { name: "Guardar" }).click();
    await card.getByRole("button", { name: "Qué hacer con Revisar" }).click();
    await page.getByRole("menuitem", { name: "Ponérselo a Rosa" }).click();
    await expect(card.getByText("Rosa lo tiene puesto")).toBeVisible();
    await expect(page.getByText("Un sombrero borrado")).toHaveCount(0);
    expect(h.store.threads.get(own)?.hat).toBe((await mine("Revisar"))?.id);
    await both("4-puesto");
    // One for two projects, and what a turn did to several others: one list.
    await h.register("Taller", { solo: "---\nname: Solo\n---\n\nWork.\n" });
    const tidy = (await h.call("threads.create", { kind: "loose", agent_id: SUPER_AGENT_ID })).id;
    await h.send(tidy, asCall("hat_write", { ready: ["qa", "sales", "ideas", "code"] }));
    const shared = { name: "Arquitectura técnica", instructions: "Dibujalo primero.", shape: "hardhat", asked: true };
    await h.send(tidy, `Un sombrero para los dos ${asCall("hat_write", { ...shared, projects: ["Acme", "Taller"] })}`);
    const gone = [(await mine("QA"))?.id, (await mine("Sales"))?.id];
    await h.send(tidy, asCall("hat_write", { remove: gone, off: [h.writer] }));
    await page.goto(`${h.env.core.url}/#thread=${tidy}`);
    await expect(chat.getByText("Acme, Taller", { exact: true })).toBeVisible();
    const list = page.getByRole("region", { name: "Cambios en tus sombreros" }).last();
    await expect(list.getByText("1 apagado · 2 borrados")).toBeVisible();
    await expect(list.getByText("Borrado", { exact: true })).toHaveCount(2);
    await list.scrollIntoViewIfNeeded();
    await both("6-lista");
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("[data-apx-mode]")) el.setAttribute("data-apx-mode", "dark");
    });
    await both("5-oscura");
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
