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
      const late = Promise.withResolvers<void>();
      await page.route("**/rpc/media.listen", async (route) => {
        const n = ++listens;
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
