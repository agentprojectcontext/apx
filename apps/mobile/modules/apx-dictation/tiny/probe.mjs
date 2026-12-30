// Isolated core + temporary loopback provider. Accept only the exact test recording, never a caller's path.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { say, scriptedLlm, startCore } from "../../../../core/src/engine/testkit.ts";
import { toPcm16k } from "../../../../core/src/services/audio.ts";

const [wav, language = "es"] = process.argv.slice(2);
const cwd = process.env.APX_TINY_DIR;
assert(cwd && wav, "Set APX_TINY_DIR and pass a short WAV");
const bytes = readFileSync(wav);
assert(bytes.length <= 3_000_000);
const pcm = await toPcm16k(bytes);
const env = await startCore({ llm: scriptedLlm(() => say("Test")) });
let calls = 0;
const provider = http.createServer(async (req, res) => {
  try {
    assert.equal(req.method, "POST");
    assert.equal(req.url, "/v1/audio/transcriptions");
    assert(Number(req.headers["content-length"]) <= bytes.length + 4096);
    const form = await new Response(req, { headers: req.headers }).formData();
    assert(bytes.equals(Buffer.from(await form.get("file").arrayBuffer())));
    const result = spawnSync("./recognize", [language], { cwd, input: pcm, timeout: 15000, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const words = result.stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => JSON.parse(line));
    const text = words.map((word) => word.text).join(" ");
    calls++;
    res.end(JSON.stringify({ text }));
  } catch {
    res.writeHead(400).end("{}");
  }
});
try {
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  await env.client.call("services.set", {
    id: "tiny-lab",
    service: {
      kind: "transcription",
      dialect: "openai-transcribe",
      label: "Tiny local",
      model: "tiny",
      enabled: true,
      needs_key: false,
      base_url: `http://127.0.0.1:${provider.address().port}`,
    },
  });
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    const { text } = await env.client.call("media.transcribe", { mime: "audio/wav", data: bytes.toString("base64") });
    assert.equal(calls, i + 1);
    assert(text.trim());
    process.stdout.write(`${Math.round(performance.now() - start)} ms ${text}\n`);
  }
} finally {
  provider.close();
  await env.core.close();
  await env.cleanup();
}
