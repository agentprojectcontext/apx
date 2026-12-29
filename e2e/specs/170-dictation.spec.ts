import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

for (const reduced of [false, true]) {
  test(`dictation sends only the final words (${reduced ? "reduced motion" : "progressive preview"})`, async ({
    page,
  }, info) => {
    const en = reduced;
    const draft = en ? "Check the blue notebook tomorrow" : "Revisá el cuaderno rojo mañana";
    const fixed = en ? "Check the red notebook tomorrow" : "Revisá el cuaderno azul mañana";
    const final = `${fixed}.`;
    const prefix = en ? "Note:" : "Nota:";
    const env = await startCore({ port: 0, llm: scriptedLlm(() => say("OK")) });
    try {
      await env.client.call("setup.finish", {});
      await page.setViewportSize({ width: en ? 390 : 1280, height: 800 });
      await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
      await page.addInitScript(() => {
        if (!navigator.mediaDevices) return;
        // MediaRecorder and the audio tap receive the same controllable sound, without touching a real microphone.
        navigator.mediaDevices.getUserMedia = async () => {
          const context = new AudioContext();
          const tone = context.createOscillator();
          const gain = context.createGain();
          gain.gain.value = 0.2;
          const output = context.createMediaStreamDestination();
          tone.connect(gain).connect(output);
          tone.start();
          await context.resume();
          return output.stream;
        };
      });
      let listens = 0;
      const revise = Promise.withResolvers<void>();
      const late = Promise.withResolvers<void>();
      await page.route("**/rpc/media.listen", async (route) => {
        const n = ++listens;
        if (n === 2) await revise.promise;
        if (n > 2) await late.promise;
        await route.fulfill({ json: { ok: true, result: { live: true, text: n === 1 ? draft : fixed } } });
      });
      const finalWords = Promise.withResolvers<void>();
      let finishing = false;
      await page.route("**/rpc/media.transcribe", async (route) => {
        finishing = true;
        await finalWords.promise;
        await route.fulfill({ json: { ok: true, result: { text: final, service: "fixture" } } });
      });
      try {
        await page.goto(`${env.core.url}/?lang=${en ? "en" : "es"}#thread=home`);
        const field = page.locator(".apx-composer__input");
        await field.fill(prefix);
        await field.evaluate((input) => {
          const values: string[] = [];
          const desc = Object.getOwnPropertyDescriptor(input, "value");
          if (!desc?.set) throw new Error("Expected a mounted, controlled textarea");
          const set = desc.set;
          Object.defineProperty(input, "value", {
            ...desc,
            set(value: string) {
              values.push(value);
              input.dataset.values = JSON.stringify(values);
              set.call(input, value);
            },
          });
        });
        await page.getByRole("button", { name: en ? "Dictate" : "Dictar", exact: true }).click();
        const text = (value: string) => `${prefix} ${value}`;
        await expect(field).toHaveValue(text(draft));
        await page.screenshot({ path: info.outputPath("dictation-preview.png") });
        revise.resolve();
        await expect(field).toHaveValue(text(fixed));
        const frames = JSON.parse((await field.getAttribute("data-values")) ?? "[]") as string[];
        const first = frames.indexOf(text(draft));
        const revision = frames.slice(first + 1);
        if (reduced) {
          expect(frames.slice(0, first).filter((frame) => frame.startsWith(`${prefix} `))).toEqual([]);
          expect(revision).toEqual([text(fixed)]);
        } else {
          expect(
            frames.slice(0, first).some((frame) => frame.startsWith(`${prefix} `) && text(draft).startsWith(frame)),
          ).toBe(true);
          expect(
            revision.every((frame) => frame.startsWith(text("Revisá el cuaderno ")) && frame.endsWith(" mañana")),
          ).toBe(true);
        }
        await expect.poll(() => listens).toBe(3);
        await page.getByRole("button", { name: en ? "Send" : "Enviar", exact: true }).click();
        await expect.poll(() => finishing).toBe(true);
        expect(env.core.store.messages.list("home", 20).filter((m) => m.author.kind === "user")).toHaveLength(0);
        finalWords.resolve();
        await expect(page.locator(".transcript").getByText(text(final), { exact: true })).toBeVisible();
        late.resolve();
        await expect(field).toHaveValue("");
        const sent = env.core.store.messages.list("home", 20).filter((m) => m.author.kind === "user");
        expect(sent).toHaveLength(1);
      } finally {
        revise.resolve();
        late.resolve();
        finalWords.resolve();
      }
    } finally {
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
}

test("dictation corrects the first thought while the second is still live and reuses the confirmed words", async ({
  page,
}) => {
  const env = await startCore({ port: 0, llm: scriptedLlm(() => say("OK")) });
  const correct = Promise.withResolvers<void>();
  try {
    await env.client.call("setup.finish", {});
    await page.addInitScript(() => {
      if (!navigator.mediaDevices) return;
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = new AudioContext();
        const source = ctx.createOscillator();
        const gain = ctx.createGain();
        const out = ctx.createMediaStreamDestination();
        source.connect(gain).connect(out);
        gain.gain.setValueAtTime(0.2, 0);
        gain.gain.setValueAtTime(0, 4.2);
        gain.gain.setValueAtTime(0.2, 5.1);
        source.start();
        await ctx.resume();
        return out.stream;
      };
    });
    let pieces = 0;
    await page.route("**/rpc/media.listen", (route) =>
      route.fulfill({ json: { ok: true, result: { live: true, text: pieces ? "y el plano" : "Trae la tasa" } } }),
    );
    await page.route("**/rpc/media.transcribe", async (route) => {
      const part = ++pieces;
      if (part === 1) await correct.promise;
      await route.fulfill({
        json: { ok: true, result: { text: ["Traé la taza", "y el plato.", "Listo."][part - 1], service: "fixture" } },
      });
    });
    await page.setViewportSize({ width: 375, height: 760 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${env.core.url}/?lang=en#thread=home`);
    const field = page.locator(".apx-composer__input");
    const dictate = page.getByRole("button", { name: "Dictate", exact: true });
    const stop = page.getByRole("button", { name: "Stop dictating", exact: true });
    await dictate.click();
    await expect(field).toHaveValue("Trae la tasa");
    await expect(field).toHaveValue("Trae la tasa y el plano");
    correct.resolve();
    await expect(field).toHaveValue("Traé la taza y el plano");
    const mirror = page.locator(".apx-composer__mirror");
    const live = mirror.locator(".composer__live");
    await expect(mirror).toHaveText("Traé la taza y el plano");
    await expect(live).toHaveText("y el plano");
    const color = await mirror.evaluate((el) => getComputedStyle(el).color);
    expect(color).not.toBe("rgba(0, 0, 0, 0)");
    await expect(live).not.toHaveCSS("color", color);
    await expect(field).toHaveCSS("color", "rgba(0, 0, 0, 0)");
    await page.locator(".chat__composer").screenshot({ path: test.info().outputPath("dictation-confirmation.png") });
    await stop.click();
    await expect(field).toHaveValue("Traé la taza y el plato.");
    const geometry = () =>
      field.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, width: rect.width, font: getComputedStyle(el).font };
      });
    const original = await geometry();
    const ink = await field.evaluate((el) => getComputedStyle(el).color);
    await dictate.click();
    await expect(field).toHaveValue("Traé la taza y el plato. y el plano");
    expect(await geometry()).toEqual(original);
    await expect(mirror).toHaveCSS("color", ink);
    await expect(mirror).toHaveCSS("font-style", "normal");
    await expect(live).toHaveText("y el plano");
    await expect(live).not.toHaveCSS("color", ink);
    await expect(stop).toHaveCSS(
      "background-color",
      await stop.evaluate((el) => {
        const swatch = document.createElement("span");
        swatch.style.color = "var(--apx-danger)";
        el.appendChild(swatch);
        const red = getComputedStyle(swatch).color;
        swatch.remove();
        return red;
      }),
    );
    await page.locator(".apx-composer").screenshot({ path: test.info().outputPath("dictation-resumed.png") });
    await stop.click();
    await expect(field).toHaveValue("Traé la taza y el plato. Listo.");
    expect(await geometry()).toEqual(original);
    expect(pieces).toBe(3);
  } finally {
    correct.resolve();
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});
