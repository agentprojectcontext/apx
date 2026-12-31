// Hats outside any project (DECISIONS.md#d-365): every agent of the base project wears them, in Home and in a session
// of its own; the base project is a place to let one be used in, and cards show the hat that goes on. PC and phone.
import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { SUPER_AGENT_ID } from "../../packages/protocol/src/constants.ts";
import { expect, test } from "./kit.ts";

for (const width of [1280, 390]) {
  test(`agents with no project choose and wear hats anywhere they work (${width}px)`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const h = await hatsProject({ port: 0 });
    const shot = (name: string) =>
      page.screenshot({ path: info.outputPath(`${name}-${width}.png`), animations: "disabled" });
    try {
      await h.call("setup.finish", {});
      await h.call("panel.set_mode", { mode: "advanced" });
      await h.apply();
      const nora = await h.call("agents.create", { name: "Nora", slug: "nora" });
      const { hat } = await h.call("hats.save", {
        name: "Analista de vehículos",
        instructions: "Compará precios.",
        shape: "bowler",
      });
      const own = await h.call("threads.create", { kind: "loose", agent_id: nora.id });
      await page.addInitScript(() => {
        if (location.protocol === "http:") localStorage.setItem("apx.prefs", JSON.stringify({ language: "es" }));
      });
      await page.setViewportSize({ width, height: 844 });

      // Home and another agent's own session: the same picker, and it stays on.
      for (const [name, thread] of [
        ["1-home", "home"],
        ["2-otro-agente", own.id],
      ] as const) {
        await page.goto(`${h.env.core.url}/#thread=${thread}`);
        await page.getByRole("button", { name: "Sombrero de este chat: Sin sombrero" }).click();
        await expect(page.getByRole("menuitem", { name: /Analista de vehículos/ })).toBeVisible();
        await shot(name);
        await page.getByRole("menuitem", { name: /Analista de vehículos/ }).click();
        await expect(page.getByRole("button", { name: "Sombrero de este chat: Analista de vehículos" })).toBeVisible();
        await shot(`${name}-puesto`);
        expect(h.store.threads.context(thread).hat).toBe(hat.id);
        await h.call("threads.hat", { thread, hat: null });
      }

      // A card for each of them: the hat it goes with, with its drawing, before opening the options.
      for (const [title, agent] of [
        ["Revisar los autos", undefined],
        ["Comparar las camionetas", nora.id],
      ] as const) {
        h.llm.next = {
          name: "start_session",
          args: {
            owner: true,
            title,
            task: "Con el Analista de vehículos.",
            ...(agent ? { agent } : { agent: hat.id }),
          },
        };
        await h.send("home", title);
        await page.goto(`${h.env.core.url}/#thread=home`);
        const card = page.locator(".workoffer").filter({ hasText: title });
        const summary = card.locator(".taskoffer__summary");
        await summary.click();
        const picker = card.getByRole("combobox", { name: "Sombrero", exact: true });
        if (agent) {
          await picker.click();
          await page.getByRole("option", { name: /Analista de vehículos/ }).click();
        }
        await expect(picker).toContainText("Analista de vehículos");
        await expect(summary).toContainText(agent ? "Nora" : "Roby");
        await expect(summary.getByRole("img", { name: "Analista de vehículos" })).toBeVisible();
        await card.scrollIntoViewIfNeeded();
        expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await shot(agent ? "4-tarjeta-otro-agente" : "3-tarjeta-home");
        await card.getByRole("button", { name: "Nueva sesión", exact: true }).click();
        const started = () => h.store.threads.list({}).find((t) => t.title === title);
        await expect.poll(() => started() && h.store.threads.context(started()?.id ?? "").hat).toBe(hat.id);
        expect(started()?.agent_ids).toEqual([agent ?? SUPER_AGENT_ID]);
        expect(started()?.project_id).toBeUndefined();
      }

      // The base project is a place like the others: taken off it, its agents no longer have it.
      await page.goto(`${h.env.core.url}/#view=hats`);
      await page.getByRole("button", { name: /^Analista de vehículos/ }).click();
      const one = page.getByRole("article", { name: "Analista de vehículos" });
      await expect(one.locator(".hatview__place")).toContainText(["Default"]);
      await shot("5-donde-se-usa");
      await one.getByRole("button", { name: /Default/ }).click();
      await expect(one.locator(".hatview__place").filter({ hasText: "Default" })).toHaveCount(0);
      await one.locator(".hatview__places").getByRole("button").last().click();
      await expect(page.getByRole("menuitem", { name: "Default" })).toBeVisible();
      await shot("6-sumar-default");
      await page.getByRole("menuitem", { name: "Default" }).click();
      await expect(one.locator(".hatview__place").filter({ hasText: "Default" })).toBeVisible();

      // From the card of one just made: a session with it on, outside any project.
      h.llm.next = {
        name: "tool_run",
        args: { tool: "hat_write", args: { name: "Tasador", instructions: "Decí el precio.", asked: true } },
      };
      await h.send(own.id, "Haceme uno para tasar");
      await page.goto(`${h.env.core.url}/#thread=${own.id}`);
      await page.getByRole("button", { name: "Qué hacer con Tasador" }).click();
      await shot("7-sombrero-nuevo");
      await page.getByRole("menuitem", { name: /Empezar una sesión con Nora/ }).click();
      const made = (await h.call("hats.list", {})).hats.find((x) => x.name === "Tasador");
      await expect
        .poll(() =>
          h.store.threads.list({}).some((t) => t.id !== own.id && t.agent_ids[0] === nora.id && t.hat === made?.id),
        )
        .toBe(true);
    } finally {
      await page.goto("about:blank");
      await h.close();
    }
  });
}
