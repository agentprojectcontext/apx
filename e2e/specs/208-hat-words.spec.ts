import { sentencesOf } from "../../apps/core/src/domain/hat-words.ts";
import { hatsProject } from "../../apps/core/src/engine/hats.test-support.ts";
import { expect, test } from "./kit.ts";

test("what was left out of a hat's instructions is shown crossed out, and the owner uses the original again", async ({
  page,
}, info) => {
  const h = await hatsProject({ port: 0 });
  try {
    const text =
      "Sos Vera, la revisora de Acme. Respondés a Nilo. Probá cada cosa como lo haría alguien que no la conoce. Decí qué anda y cómo lo viste. Cuando termines, pasale el trabajo a Bruno. Nunca publiques nada sin preguntar.";
    const { project } = await h.register("Shop", {
      lead: "---\nname: Nilo\norchestrator: true\n---\n\nSos Nilo. Repartí el trabajo entre Vera y Bruno. Cuidá la página.\n",
      vera: `---\nname: Vera\nrole: Revisión\n---\n\n${text}\n`,
      bruno: "---\nname: Bruno\nrole: Envíos\n---\n\nOrganizá las entregas.\n",
    });
    await h.apply(project);
    await h.call("setup.finish", {});
    const all = [...h.store.agents.list(), ...h.store.agents.hats([project])].filter((a) => a.project_id === project);
    const of = (slug: string) => {
      const found = all.find((a) => a.slug === slug);
      if (!found) throw new Error(slug);
      return found;
    };
    const names = ["Vera", "Bruno"];
    for (const [slug, known] of [
      ["vera", [...names, "Nilo"]],
      ["lead", names],
    ] as const) {
      const { id, prompt } = of(slug);
      h.store.hatWords.keep(
        id,
        prompt,
        sentencesOf(prompt, known).filter((s) => s.n),
      );
    }
    const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${h.env.core.url}/#project=${project}&tab=team`);
    await expect(page.getByRole("button", { name: "Ver qué se sacó" })).toBeVisible();
    await shot("page-1280");

    await page.getByRole("button", { name: "Ver cómo trabaja Revisión" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Probá cada cosa")).toBeVisible();
    await expect(dialog.getByText("Respondés a Nilo.")).toHaveCount(0);
    await shot("now-1280");
    await dialog.getByRole("radio", { name: "Original" }).click();
    await expect(dialog.locator("del")).toContainText(["Respondés a Nilo.", "pasale el trabajo a Bruno."]);
    await shot("original-1280");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("original-390");
    await dialog.getByRole("button", { name: "Usar el original" }).click();
    await expect(dialog.getByRole("button", { name: "Volver a sacarlo" })).toBeVisible();
    await expect(dialog.getByText("Respondés a Nilo.")).toBeVisible();
    expect(h.store.hatWords.text(of("vera").id, of("vera").prompt)).toBe(text);
    await dialog.getByRole("button", { name: "Volver a sacarlo" }).click();
    await expect(dialog.getByRole("button", { name: "Usar el original" })).toBeVisible();
    expect(h.store.hatWords.text(of("vera").id, of("vera").prompt)).not.toContain("Nilo");
  } finally {
    await page.goto("about:blank");
    await h.close();
  }
});
