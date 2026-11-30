import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.argv[2];
if (!repo || !process.send || !process.env.APX_HOME) throw Error('QA sandbox and IPC required');
const module = file => import(pathToFileURL(path.join(repo, 'apps', 'core', 'src', file)).href);
const [{ loadConfig }, { createCore }] = await Promise.all([module('config.ts'), module('server.ts')]);
const core = await createCore(loadConfig());
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  try { await core.close(); }
  finally { if (process.connected) process.disconnect(); }
}
process.on('message', m => { if (m === 'close-qa-core') void close(); });
process.once('disconnect', () => void close());
