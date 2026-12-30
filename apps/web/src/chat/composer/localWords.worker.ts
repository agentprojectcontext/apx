// One worker per recording. Termination frees the model and all of its session memory, even on cancel.
type Decoder = {
  memory: WebAssembly.Memory;
  tinyasr_alloc(size: number): number;
  tinyasr_dealloc(address: number, size: number): void;
  tinyasr_load(a: number, n: number, b: number, m: number, err: number, cap: number): number;
  tinyasr_session_new(
    model: number,
    lang: number,
    clock: number,
    beam: number,
    flags: number,
    err: number,
    cap: number,
  ): number;
  tinyasr_session_push(session: number, pcm: number, count: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
};
type Word = { text: string; join?: boolean };
type Result = { type: "commit"; words: Word[] } | { type: "partial"; open: Word[]; tail: Word[] };
type Input = { index: number; audio: Blob; end: boolean };

async function decoder(root: string, language: string) {
  const get = async (name: string) => {
    const response = await fetch(`${root}/${name}`, { cache: "force-cache" });
    if (!response.ok) throw Error("No local speech pack");
    return new Uint8Array(await response.arrayBuffer());
  };
  const [binary, model, vad] = await Promise.all([get("decoder.wasm"), get("model.bin"), get("vad.bin")]);
  const { instance } = await WebAssembly.instantiate(binary, { env: { now: () => performance.now() } });
  const api = instance.exports as unknown as Decoder;
  const put = (bytes: Uint8Array) => {
    const p = api.tinyasr_alloc(bytes.length);
    new Uint8Array(api.memory.buffer).set(bytes, p);
    return p;
  };
  const a = put(model);
  const b = put(vad);
  const models = api.tinyasr_load(a, model.length, b, vad.length, 0, 0);
  if (!models) throw Error("Invalid speech pack");
  api.tinyasr_dealloc(a, model.length);
  api.tinyasr_dealloc(b, vad.length);
  const lang = put(new TextEncoder().encode(`${language}\0`));
  const pcm = api.tinyasr_alloc(4096 * 4);
  let session = 0;
  let index = -1;
  let offset = 44;
  let stable = "";
  let text = "";
  const append = (base: string, words: Word[]) => words.reduce((s, w) => s + (s && !w.join ? " " : "") + w.text, base);
  const read = (p: number) => {
    if (!p) throw Error("Speech session failed");
    const bytes = new Uint8Array(api.memory.buffer);
    const events: Result[] = JSON.parse(new TextDecoder().decode(bytes.subarray(p, bytes.indexOf(0, p))));
    for (const event of events) {
      if (event.type === "commit") {
        stable = append(stable, event.words);
        text = stable;
      } else if (event.type === "partial") text = append(append(stable, event.open), event.tail);
    }
  };
  postMessage({ ready: true });
  return async (input: Input) => {
    if (index !== input.index) {
      if (session) api.tinyasr_session_free(session);
      session = api.tinyasr_session_new(models, lang, 0, 4, 0, 0, 0);
      if (!session) throw Error("Speech session unavailable");
      index = input.index;
      offset = 44;
      stable = text = "";
    }
    // The tap supplies mono PCM16 WAV. Only decode the suffix since the previous sample.
    const samples = new Int16Array(await input.audio.slice(offset).arrayBuffer());
    offset = input.audio.size;
    for (let i = 0; i < samples.length; i += 4096) {
      const floats = new Float32Array(api.memory.buffer, pcm, 4096);
      const n = Math.min(4096, samples.length - i);
      for (let j = 0; j < n; j++) floats[j] = (samples[i + j] ?? 0) / 32768;
      read(api.tinyasr_session_push(session, pcm, n));
    }
    if (input.end) read(api.tinyasr_session_finish(session));
    postMessage({ index, text, end: input.end });
  };
}

let queue: ReturnType<typeof decoder> | undefined;
self.onmessage = ({ data }: MessageEvent<Input | { root: string; language: string }>) => {
  if ("root" in data) queue = decoder(data.root, data.language);
  else
    queue = queue?.then(async (run) => {
      await run(data);
      return run;
    });
  void queue?.catch(() => postMessage({ failed: true }));
};
