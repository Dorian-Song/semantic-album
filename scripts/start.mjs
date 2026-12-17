#!/usr/bin/env node
// Starts Semantic Album and keeps it in the foreground; Ctrl+C stops everything. Run it with `pnpm start`.
//
//   pnpm start          the app on http://127.0.0.1:3200 (builds the web app when its sources changed)
//   pnpm dev            for development: the backend restarts on changes and Vite serves the web app on :5173
//
// Needs only Node.js. With VLLM_ENABLED=true in .env it also starts the local model for Meaning and image search.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dev = process.argv.includes('--dev');
process.chdir(root);

if (!fs.existsSync('.env')) {
  fs.copyFileSync('.env.example', '.env');
  console.log('[album] created .env; add a DeepSeek API key there or on the Settings page to describe new photos');
}
process.loadEnvFile('.env');
const port = process.env.PORT || '3200';

/** Runs a package's command-line program with this Node.js, so nothing depends on the shell or the platform. */
const bin = (dir, pkg, file) => [process.execPath, [path.join(root, dir, 'node_modules', pkg, file)]];
const tsx = [process.execPath, [path.join(root, 'node_modules/tsx/dist/cli.mjs')]];
const vite = bin('web', 'vite', 'bin/vite.js');

function newest(dir) {
  let time = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) time = Math.max(time, fs.statSync(path.join(e.parentPath, e.name)).mtimeMs);
  }
  return time;
}

if (!dev) {
  const built = 'web/dist/index.html';
  if (!fs.existsSync(built) || fs.statSync(built).mtimeMs < Math.max(newest('web/src'), fs.statSync('web/index.html').mtimeMs)) {
    console.log('[album] building the web app…');
    const r = spawnSync(vite[0], [...vite[1], 'build', '--logLevel', 'warn'], { cwd: 'web', stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}

const children = [];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  // A stuck process must not keep the terminal.
  setTimeout(() => process.exit(code), 15_000).unref();
}
function run(name, [cmd, args], options = {}, required = true) {
  const child = spawn(cmd, args, { stdio: 'inherit', ...options });
  child.on('error', (err) => console.error(`[${name}] could not start: ${err.message}`));
  child.on('exit', (code) => {
    if (stopping) return;
    console.error(`[${name}] stopped${code ? ` with code ${code}` : ''}`);
    if (required) stop(code ?? 1);
  });
  children.push(child);
}

if (process.env.VLLM_ENABLED === 'true') {
  const model = process.env.VLLM_MODEL || '';
  if (fs.existsSync(model)) {
    const args = ['serve', model, '--runner', 'pooling', '--served-model-name', 'qwen3-vl-embedding-2b', '--host', '127.0.0.1'];
    args.push('--port', process.env.VLLM_PORT || '8000', '--gpu-memory-utilization', process.env.VLLM_GPU_MEMORY_UTILIZATION || '0.8');
    args.push('--max-model-len', process.env.VLLM_MAX_MODEL_LEN || '4096', '--limit-mm-per-prompt', '{"image":1,"video":0}');
    const log = fs.openSync('vllm.log', 'w');
    run('vllm', [process.env.VLLM_BIN || 'vllm', args], { stdio: ['ignore', log, log] }, false);
    console.log('[vllm] the local model is starting; Meaning search works after about a minute and a half (log: vllm.log)');
  } else {
    console.log(`[vllm] no model at "${model}"; Meaning search falls back to Words`);
  }
}

run('album', [tsx[0], [...tsx[1], ...(dev ? ['watch'] : []), 'server/bootstrap/main.ts']]);
if (dev) run('web', [vite[0], vite[1]], { cwd: 'web' });

console.log(`\nSemantic Album: http://127.0.0.1:${dev ? 5173 : port}   (Ctrl+C to stop)\n`);
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
