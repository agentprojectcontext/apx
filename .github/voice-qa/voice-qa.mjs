import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// Run from an immutable candidate snapshot with workspace dependencies installed. Node 24.
// Usage: node /path/voice-qa.mjs <exact-sha> <probe|manual|auto|auto-stt|retry|configured> [known-English.wav] [cpu|mlx] [candidate-dir]
const [expected, mode, wav, backend, source = '.'] = process.argv.slice(2);
assert.match(expected ?? '', /^[0-9a-f]{40}$/);
assert(['probe', 'manual', 'auto', 'auto-stt', 'retry', 'configured', 'ears-restart', 'activate-mouth', 'explicit-mouth'].includes(mode));
const repo = path.resolve(source);
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
async function assertSource() {
  try {
    await stat(path.join(repo, 'build.json'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    assert.equal(git('rev-parse', 'HEAD'), expected);
    assert.equal(git('status', '--porcelain', '--untracked-files=normal'), '', 'snapshot must be clean');
    return;
  }
  assert.equal(JSON.parse(await readFile(path.join(repo, 'build.json'), 'utf8')).sha, expected);
}
await assertSource();
const evidence = await mkdtemp(path.join(os.tmpdir(), 'apx-voice-qa-'));
const home = path.join(evidence, 'apx');
const fixture = wav && await readFile(wav);
if (mode.startsWith('auto') || ['manual', 'configured'].includes(mode)) assert(fixture?.length > 44, 'known speech WAV required');
if (fixture) console.log(JSON.stringify({ fixtureSha256: createHash('sha256').update(fixture).digest('hex') }));
const port = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});
const isolated = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(APX_|HF_|HUGGING_FACE_|UV_|PIP_)/i.test(k)));
const env = {
  ...isolated,
  APX_HOME: home, APX_HOST: '127.0.0.1', APX_PORT: String(port), APX_HOOKS_PORT: '0',
  APX_SECRETS: 'file', APX_RUNTIME_SKILLS: 'off', APX_IMESSAGE: 'off', APX_HEADLESS: 'off',
  APX_MARKETPLACE_INDEX: 'off', APX_TELEMETRY: 'off', DO_NOT_TRACK: '1',
  APX_VOICE_AUTO: mode.startsWith('auto') ? 'on' : 'off',
  APX_UPDATES: 'off', APX_RELEASES: 'off', APX_NEWS: 'off', APX_CHROME_HOST: 'off',
  APX_V1_URL: 'http://127.0.0.1:1', APX_OLLAMA_URL: 'http://127.0.0.1:1',
  APX_V1_HOME: path.join(evidence, 'v1'), APX_APPS_HOME: path.join(evidence, 'apps'),
  HERMES_HOME: path.join(evidence, 'hermes'), CODEX_HOME: path.join(evidence, 'codex'),
  CLAUDE_CONFIG_DIR: path.join(evidence, 'claude'), HF_HOME: path.join(evidence, 'hf'),
  UV_CACHE_DIR: path.join(evidence, 'uv-cache'), UV_PYTHON_INSTALL_DIR: path.join(evidence, 'uv-python'),
  XDG_CACHE_HOME: path.join(evidence, 'cache'), XDG_CONFIG_HOME: path.join(evidence, 'config'), XDG_DATA_HOME: path.join(evidence, 'data'),
};
console.log(JSON.stringify({ expected, mode, os: process.platform, arch: process.arch, node: process.version, evidence, port }));
let child;
async function start(run, overrides = {}) {
  const log = await open(path.join(evidence, `${run}.log`), 'ax');
  const entry = fileURLToPath(new URL('./voice-qa-core-ipc.mjs', import.meta.url));
  child = spawn(process.execPath, [entry, repo], { cwd: repo, env: { ...env, ...overrides }, stdio: ['ignore', log.fd, log.fd, 'ipc'], windowsHide: true });
  await log.close();
  child.on('error', error => console.error(error));
  const health = await until('core health', 20_000, () => rpc('system.health').catch(() => undefined));
  assert(expected.startsWith(health.code_sha) && health.code_sha.length >= 12, 'unexpected running daemon SHA');
  console.log(JSON.stringify({ coreSha: health.code_sha, coreVersion: health.version }));
}
function coreWorkers(pid) {
  if (process.platform === 'win32') {
    const query = 'Get-CimInstance -ClassName Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress';
    const all = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', timeout: 10_000 }));
    const rows = [].concat(all);
    const descendants = new Set([pid]);
    for (let prior = -1; prior !== descendants.size;) {
      prior = descendants.size;
      for (const p of rows) if (descendants.has(p.ParentProcessId)) descendants.add(p.ProcessId);
    }
    return rows.filter(p => p.ProcessId !== pid && descendants.has(p.ProcessId) && /[\\/](?:portable(?:_mouth|_ears)?|engine)\.py(?=["\s]|$)/i.test(p.CommandLine ?? '') && /--port\s+\d+/.test(p.CommandLine ?? '')).map(p => p.ProcessId).sort();
  }
  const all = execFileSync('ps', ['-ww', '-eo', 'pid=,ppid=,args='], { encoding: 'utf8', timeout: 10_000 });
  return all.split('\n').flatMap(line => {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+.+\/(?:portable(?:_mouth|_ears)?|engine)\.py\s+--port\s+\d+/);
    return m && Number(m[2]) === pid ? [Number(m[1])] : [];
  }).sort();
}
function live(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code !== 'ESRCH') throw error; return false; }
}
async function stop({ crash = false, requireWorkers = false } = {}) {
  const running = child;
  if (!running || running.exitCode !== null || running.signalCode !== null || !running.pid) return;
  const workers = coreWorkers(running.pid);
  if (requireWorkers) assert(workers.length > 0, 'must see real voice subprocesses before testing teardown');
  console.log(JSON.stringify({ corePid: running.pid, workers, stop: crash ? 'kill-no-cleanup' : 'core.close' }));
  if (crash) running.kill('SIGKILL');
  else running.send('close-qa-core');
  try {
    await until('core shutdown', 15_000, () => running.exitCode !== null || running.signalCode !== null);
    if (!crash) assert.equal(running.exitCode, 0, 'core did not close cleanly');
    await until(`voice workers ${workers.join(',')} stopped`, 20_000, () => workers.every(pid => !live(pid)));
  } catch (error) {
    if (running.exitCode === null && running.signalCode === null) running.kill('SIGKILL');
    throw error;
  }
}
async function rpc(method, data = {}, timeout = 15_000) {
  const response = await fetch(`http://127.0.0.1:${port}/rpc/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    signal: AbortSignal.timeout(timeout), body: JSON.stringify(data),
  });
  const json = await response.json();
  if (!json.ok) throw new Error(`${method} ${response.status}: ${JSON.stringify(json.error)}`);
  return json.result;
}
async function until(label, ms, f) {
  const start = performance.now();
  do {
    const value = await f();
    if (value) return value;
    await sleep(750);
  } while (performance.now() - start < ms);
  throw new Error(`Timed out waiting for ${label}`);
}
const status = () => rpc('voice.status');
const ears = s => s.hears_installed;
const mouth = s => s.speaks_installed ?? s.mouth_installed ?? s.installed;
async function ready(part, failed = false) {
  let prior;
  return until(`${part} ${failed ? 'failed' : 'installed'}`, 20 * 60_000, async () => {
    const s = await status();
    const snapshot = JSON.stringify({ install: s.install, speaks: mouth(s), hears: ears(s), all: s.installed });
    if (snapshot !== prior) console.log(snapshot);
    prior = snapshot;
    if (failed) return s.install?.state === 'failed' && s;
    if (s.install?.state === 'failed') throw new Error(`Installation failed: ${JSON.stringify(s.install)}`);
    return (part === 'ears' ? ears(s) : part === 'mouth' ? mouth(s) : s.installed) && s;
  });
}
async function awaitService(kind, id) {
  return until(`${id} registered`, 10_000, async () => (await rpc('services.list', { kind })).services.some(s => s.enabled && s.id === id));
}
async function say(service) {
  const phrase = 'The quick brown fox jumps over the lazy dog.';
  const spoken = await rpc('media.speak', { text: phrase, voice: 'en-US-female', ...(service ? { service } : {}) }, 150_000);
  assert.equal(spoken.service, 'APX');
  assert.equal(spoken.skipped.length, 0);
  assert((await rpc('services.list', { kind: 'speech' })).services.some(s => s.enabled && s.id === 'apx-voice'));
  const sound = await rpc('media.get', { id: spoken.media.id });
  const audio = Buffer.from(sound.data, 'base64');
  assert.match(sound.mime, /^audio\//);
  assert(audio.length > 4096, 'voice produced short/empty audio');
  await writeFile(path.join(evidence, 'synthesis.audio'), audio);
  console.log(JSON.stringify({ speechService: spoken.service, mime: sound.mime, bytes: audio.length }));
}
async function transcribe() {
  const result = await rpc('media.transcribe', { data: fixture.toString('base64'), mime: 'audio/wav' }, 190_000);
  // Older media.transcribe answers with the attachment's producer, not the transcription service.
  const { services } = await rpc('services.list', { kind: 'transcription' });
  assert.deepEqual(services.filter(s => s.enabled).map(s => s.id), ['apx-voice-ears']);
  assert.match(result.text, /quick brown fox/i);
  console.log(JSON.stringify({ transcript: result.text, reportedService: result.service, enabledServices: services.filter(s => s.enabled).map(s => s.id) }));
}
async function configured() {
  const requests = [];
  const mock = createServer(async (req, res) => {
    for await (const _ of req) { /* drain audio/form */ }
    requests.push(req.url);
    if (req.url === '/v1/audio/speech') {
      res.writeHead(200, { 'content-type': 'audio/wav' });
      res.end(fixture);
    } else if (req.url === '/v1/audio/transcriptions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ text: 'Remote fixture transcript' }));
    } else if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'fixture-model' }] }));
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  try {
    const base_url = `http://127.0.0.1:${mock.address().port}`;
    for (const [id, kind, dialect] of [['qa-speech', 'speech', 'openai-speech'], ['qa-ears', 'transcription', 'openai-transcribe']]) {
      await rpc('services.set', { id, service: { kind, dialect, label: id, base_url, enabled: true, needs_key: false, model: 'fixture-model' } });
    }
    await rpc('voice.set', { call_engine: 'services', call_speech: 'qa-speech', call_transcription: 'qa-ears' });
    const verify = async () => {
      const current = await status();
      assert.equal(current.call_engine, 'services');
      assert.equal(current.call_speech, 'qa-speech');
      assert.equal(current.call_transcription, 'qa-ears');
      assert.equal((await rpc('media.speak', { text: 'Remote test' })).service, 'qa-speech');
      assert.equal((await rpc('media.transcribe', { data: fixture.toString('base64'), mime: 'audio/wav' })).text, 'Remote fixture transcript');
      assert(!current.install && !current.installed, 'configured services triggered unused local runtime');
    };
    await verify();
    await stop();
    await start('configured-restart');
    await verify();
    assert.deepEqual(requests.filter(url => url !== '/v1/models'), ['/v1/audio/speech', '/v1/audio/transcriptions', '/v1/audio/speech', '/v1/audio/transcriptions']);
  } finally {
    await new Promise(resolve => mock.close(resolve));
  }
}
async function markers(dir) {
  const items = await readdir(dir, { withFileTypes: true }).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error));
  const values = [];
  for (const item of items) {
    const name = path.join(dir, item.name);
    if (item.isDirectory()) values.push(...await markers(name));
    else if (item.isFile() && /(?:\.ready|^installed-.*\.json|^apx-env\.json)$/.test(item.name)) values.push([name, (await stat(name)).mtimeMs]);
  }
  return values.sort();
}
try {
  await start('core', mode === 'retry' ? { UV_OFFLINE: '1', HF_HUB_OFFLINE: '1' } : {});
  const clean = await status();
  console.log(JSON.stringify({ clean, calls: await rpc('calls.status') }));
  assert(!clean.install && !clean.installed && !ears(clean) && !mouth(clean), 'clean idle core must not download on boot');
  if (backend) assert.equal(clean.backend, backend);
  if (mode === 'configured') {
    await configured();
  } else if (mode === 'manual' || mode === 'auto') {
    if (mode === 'manual') {
      await rpc('voice.install', { part: 'mouth' });
      await ready('mouth');
    } else {
      await say();
      await ready('mouth');
    }
    let s = await status();
    assert(!ears(s), 'synthesis alone installed transcription');
    assert(!(await rpc('calls.status')).ready, 'synthesis alone prepared calls');
    let firstFailure;
    if (mode === 'manual') {
      await awaitService('speech', 'apx-voice');
      await say();
      await rpc('voice.install', { part: 'ears' });
      assert(!(await status()).hears_installed, 'expected first installation from a clean home');
      await ready('ears');
    }
    try { await transcribe(); }
    catch (error) {
      if (mode !== 'manual' || !String(error).includes('media.transcribe 503:')) throw error;
      firstFailure = error;
      console.error(`FIRST AFTER INSTALLED: ${error.message}`);
      await awaitService('transcription', 'apx-voice-ears');
      await transcribe(); // Continue collecting, but the run still fails at the end.
    }
    await ready('ears');
    const before = await markers(home);
    assert(before.length, 'expected local installation marker');
    await stop({ requireWorkers: true });
    await start('restart');
    const restarted = await status();
    assert(ears(restarted) && mouth(restarted));
    await rpc('voice.install', { part: 'ears' });
    await rpc('voice.install', { part: 'mouth' });
    await say();
    await transcribe();
    assert.deepEqual(await markers(home), before, 'reprovisioned an installed runtime');
    await stop({ crash: true, requireWorkers: true });
    if (firstFailure) throw firstFailure;
  } else if (mode === 'explicit-mouth') {
    await assert.rejects(rpc('media.speak', { text: 'Do not install' }), /media.speak 503:/);
    assert(!(await status()).install, 'generic speech installed local voice');
    await say('apx-voice');
    const first = await status();
    assert(mouth(first) && !ears(first) && !first.calls_installed);
    const before = await markers(home);
    assert(before.length, 'expected local installation marker');
    await stop({ requireWorkers: true });
    await start('restart');
    const restarted = await status();
    assert(mouth(restarted) && !ears(restarted) && !restarted.install);
    await say('apx-voice');
    assert.deepEqual(await markers(home), before, 'reprovisioned an installed runtime');
    await stop({ crash: true, requireWorkers: true });
  } else if (mode === 'activate-mouth') {
    await rpc('voice.set', { enabled: false });
    assert(!(await status()).install, 'disabling voice started a download');
    await rpc('voice.set', { enabled: true });
    const activated = await ready('mouth');
    assert(!ears(activated) && !activated.calls_installed, 'activating speech prepared transcription or calls');
    await say();
  } else if (mode === 'auto-stt') {
    await transcribe();
    const s = await ready('ears');
    assert(!mouth(s) && !s.installed, 'transcription alone installed synthesis or calls');
  } else if (mode === 'ears-restart') {
    assert(fixture?.length > 44);
    await rpc('voice.install', { part: 'ears' });
    const installed = await ready('ears');
    assert(!mouth(installed), 'Whisper installed speech');
    await transcribe();
    const before = await markers(home);
    assert(before.length, 'expected an installation marker');
    await stop({ requireWorkers: true });
    await start('restart');
    const restarted = await status();
    assert(ears(restarted) && !mouth(restarted) && !restarted.install);
    await rpc('voice.install', { part: 'ears' });
    await transcribe();
    assert.deepEqual(await markers(home), before, 'reprovisioned an installed runtime');
    await stop({ crash: true, requireWorkers: true });
  } else if (mode === 'retry') {
    await rpc('voice.install', { part: 'ears' });
    await ready('ears', true);
    assert(!ears(await status()), 'failed install reported installed');
    await stop();
    await start('after-failed-offline');
    await rpc('voice.install', { part: 'ears' });
    await ready('ears');
    if (fixture) await transcribe();
  }
  await assertSource();
  console.log(`PASS ${mode} ${expected}`);
} finally {
  await stop();
}
