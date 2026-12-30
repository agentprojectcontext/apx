import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { say, scriptedLlm, startCore } from "../../apps/core/src/engine/testkit.ts";
import { expect, test } from "./kit.ts";

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

test("dictar deja solo el texto; un audio adjunto conserva audio y texto", async ({ page, context }) => {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ text: "Revisá publicaciones duplicadas" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const listener = net.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const env = await startCore({ port, llm: scriptedLlm(() => say("Duplicates checked")) });
  try {
    await env.client.call("setup.finish", {});
    await env.client.call("services.set", {
      id: "ears",
      service: {
        kind: "transcription",
        dialect: "whisper-local",
        label: "Transcription",
        enabled: true,
        needs_key: false,
        base_url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      },
    });
    await context.grantPermissions(["microphone"], { origin: env.core.url });
    // Live words need whisper.cpp on the machine running the test: the core's answer is stood in for.
    await page.route("**/rpc/media.listen", (route) =>
      route.fulfill({ json: { ok: true, result: { text: "Revisá publicaciones", live: true } } }),
    );
    // Dictation sends the recording to be read and keeps only its words: no upload.
    const dictated: { data?: string; mime?: string; media_id?: string }[] = [];
    const uploads: string[] = [];
    page.on("request", (req) => {
      if (req.url().endsWith("/rpc/media.transcribe")) dictated.push(req.postDataJSON());
      if (req.url().endsWith("/rpc/media.upload")) uploads.push(req.url());
    });
    await page.goto(env.core.url);
    const input = page.getByRole("textbox", { name: /^Escribile a/ });
    await expect(input).toBeVisible();
    await page.getByRole("button", { name: "Dictar", exact: true }).click();
    await expect(page.getByText("Grabando", { exact: true })).toBeVisible();
    await expect(input).toBeEditable();
    await expect(input).toBeFocused();
    await expect(page.getByRole("button", { name: "Enviar", exact: true })).toBeEnabled();
    await expect
      .poll(() =>
        page
          .locator(".composer__wave > span")
          .evaluateAll((bars) =>
            bars.some((bar) => Number((bar as HTMLElement).style.transform.match(/scaleY\(([^)]+)/)?.[1]) > 0.2),
          ),
      )
      .toBe(true);
    await expect(page.locator(".composer__time")).not.toHaveText("0:00");
    // The words show in the field as they are heard.
    await expect(input).toHaveValue("Revisá publicaciones");
    await page.screenshot({ path: "/tmp/apx-voice-recording.png" });
    await page.getByRole("button", { name: "Terminar de dictar", exact: true }).click();
    await expect(input).toHaveValue("Revisá publicaciones duplicadas");
    await expect(input).toBeEnabled();
    await expect(page.locator(".attchip")).toHaveCount(0);
    await expect(page.locator(".transcript__row")).toHaveCount(0);
    expect(uploads).toHaveLength(0);
    expect(dictated).toHaveLength(1);
    const recording = dictated[0];
    if (!recording?.data || !recording.mime || recording.media_id) throw new Error("Dictation did not send the audio");
    // Stopping, then dictating again, adds the new words after the ones already there.
    await page.getByRole("button", { name: "Dictar", exact: true }).click();
    await expect(page.getByText("Grabando", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Terminar de dictar", exact: true }).click();
    await expect(input).toHaveValue("Revisá publicaciones duplicadas Revisá publicaciones duplicadas");
    await expect(page.locator(".attchip")).toHaveCount(0);
    await input.fill("Revisá publicaciones duplicadas");
    await page.getByRole("button", { name: "Enviar", exact: true }).click();
    await expect(page.locator(".transcript").getByText("Duplicates checked", { exact: true })).toBeVisible();
    await expect(page.getByText("Revisá publicaciones duplicadas", { exact: true })).toBeVisible();
    await expect(page.locator(".transcript__files .audiopart")).toHaveCount(0);
    await page.screenshot({ path: "/tmp/apx-voice-message.png" });
    const thread = await env.client.call("threads.get", { thread: "home" });
    const sent = thread.messages.filter((m) => m.author.kind === "user");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.parts.some((p) => p.type === "audio")).toBe(false);
    expect(uploads).toHaveLength(0);
    // An audio file the owner attaches still goes as audio, with its words in the field.
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "Attached.webm",
        mimeType: recording.mime.split(";")[0] ?? recording.mime,
        buffer: Buffer.from(recording.data, "base64"),
      });
    await expect(input).toHaveValue("Revisá publicaciones duplicadas");
    await expect(page.locator(".attchip.is-audio")).toBeVisible();
    await page.getByRole("button", { name: "Enviar", exact: true }).click();
    await expect(page.locator(".transcript__files .audiopart")).toHaveCount(1);
    await expect(page.getByText("Revisá publicaciones duplicadas", { exact: true })).toHaveCount(2);
    const player = page.getByRole("button", { name: "Reproducir nota de voz", exact: true });
    await page.reload();
    await expect(page.locator(".transcript__files .audiopart")).toHaveCount(1);
    await expect(player).toBeEnabled();
  } finally {
    // Detach the browser before stopping its server; reconnect timers must not outlive the fixture.
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("un dictado que no se pudo pasar a texto queda adjunto como nota de voz", async ({ page, context }) => {
  const listener = net.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const env = await startCore({ port, llm: scriptedLlm(() => say("Heard it")) });
  try {
    await env.client.call("setup.finish", {});
    await context.grantPermissions(["microphone"], { origin: env.core.url });
    await page.route("**/rpc/media.listen", (route) =>
      route.fulfill({ json: { ok: true, result: { text: "", live: false } } }),
    );
    // The engine fails: the recording must not be lost with it.
    await page.route("**/rpc/media.transcribe", (route) =>
      route.fulfill({
        json: { ok: false, error: { code: "unavailable", message: "The transcription engine is off" } },
      }),
    );
    await page.goto(env.core.url);
    const input = page.getByRole("textbox", { name: /^Escribile a/ });
    await expect(input).toBeVisible();
    await page.getByRole("button", { name: "Dictar", exact: true }).click();
    await expect(page.getByText("Grabando", { exact: true })).toBeVisible();
    await expect(page.locator(".composer__time")).not.toHaveText("0:00");
    await page.getByRole("button", { name: "Terminar de dictar", exact: true }).click();
    await expect(page.locator(".attchip.is-audio")).toBeVisible();
    await expect(input).toHaveValue("");
    await page.getByRole("button", { name: "Enviar", exact: true }).click();
    await expect(page.locator(".transcript__files .audiopart")).toHaveCount(1);
  } finally {
    await page.goto("about:blank");
    await env.core.close();
    await env.cleanup();
  }
});

for (const [width, scheme] of [
  [1280, "dark"],
  [1280, "light"],
  [390, "dark"],
] as const)
  test(`while the agent answers, dictating puts stop on the mic and send on its stop (${width}px, ${scheme})`, async ({
    page,
    context,
  }, info) => {
    let answer = () => {};
    const waits = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const env = await startCore({
      port: 0,
      llm: scriptedLlm(async () => {
        await waits;
        return say("Done");
      }),
    });
    try {
      await env.client.call("setup.finish", {});
      await context.grantPermissions(["microphone"], { origin: env.core.url });
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: scheme });
      let live = "Contame";
      await page.route("**/rpc/media.listen", (route) =>
        route.fulfill({ json: { ok: true, result: { text: live, live: true } } }),
      );
      let heard = "Contame cómo viene";
      await page.route("**/rpc/media.transcribe", (route) =>
        route.fulfill({ json: { ok: true, result: { text: heard } } }),
      );
      await page.goto(`${env.core.url}/?lang=es`);
      const input = page.getByRole("textbox", { name: /^Escribile a/ });
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const at = async (name: string) => {
        const box = await button(name).boundingBox();
        if (!box) throw new Error(`${name} is not on screen`);
        return { right: Math.round(box.x + box.width), y: Math.round(box.y), size: Math.round(box.width) };
      };
      await input.fill("Armá la lista");
      await button("Enviar").click();
      await expect(button("Detener")).toBeVisible();
      await page.screenshot({ path: info.outputPath("0-answering.png") });
      const mic = await at("Dictar");
      const stop = await at("Detener");
      expect(mic.size).toBe(stop.size);

      await button("Dictar").click();
      await expect(input).toHaveValue("Contame");
      await expect(button("Detener")).toHaveCount(0);
      expect(await at("Terminar de dictar")).toEqual(mic);
      expect(await at("Enviar")).toEqual(stop);
      live = "Contame cómo viene la lista de marcas y qué falta para terminarla hoy mismo";
      await expect(input).toHaveValue(live);
      await page.screenshot({ path: info.outputPath("1-dictating.png") });

      // Stop leaves the words to review; send, once they are written, goes as always.
      await button("Terminar de dictar").click();
      await expect(input).toHaveValue(heard);
      await expect(input).toBeEnabled();
      await page.screenshot({ path: info.outputPath("2-review.png") });
      const sent = async () =>
        (await env.client.call("threads.get", { thread: "home" })).messages
          .filter((m) => m.author.kind === "user")
          .map((m) => m.parts.map((p) => (p.type === "text" ? p.text : p.type)).join(""));
      expect(await sent()).toEqual(["Armá la lista"]);

      // Send, asked while it records, sends what was written with what was said after it.
      heard = "y qué falta";
      live = "y qué";
      await button("Dictar").click();
      await expect(input).toHaveValue("Contame cómo viene y qué");
      await button("Enviar").click();
      await expect(input).toHaveValue("");
      await expect.poll(sent).toEqual(["Armá la lista", "Contame cómo viene y qué falta"]);

      // Nothing understood: nothing goes, and what was written stays.
      heard = "";
      await input.fill("Sin apuro");
      await button("Dictar").click();
      await expect(page.locator(".composer__time")).toBeVisible();
      await button("Enviar").click();
      await expect(input).toBeEnabled();
      await expect(input).toHaveValue("Sin apuro");
      expect(await sent()).toHaveLength(2);
    } finally {
      answer();
      await page.goto("about:blank");
      await env.core.close();
      await env.cleanup();
    }
  });
