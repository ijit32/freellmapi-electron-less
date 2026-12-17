#!/usr/bin/env node
// Smoke-test a portable FreeLLMAPI bundle: --help, boot, /api/ping, dashboard.
//
// Run with any Node.js on the build machine. The bundle itself must use only
// its bundled runtime.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isAlive(child) {
  return child.exitCode === null && child.signalCode === null;
}

function spawnWrapper(wrapper, args, opts = {}) {
  if (process.platform === 'win32') {
    const line = `"${wrapper}" ${args.map(arg => `"${String(arg).replace(/"/g, '""')}"`).join(' ')}`;
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
      ...opts,
      windowsVerbatimArguments: true,
    });
  }
  return spawn(wrapper, args, opts);
}

function waitForExit(child, timeoutMs) {
  if (!isAlive(child)) return Promise.resolve(true);
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    function onExit() {
      clearTimeout(timer);
      resolve(true);
    }
    child.once('exit', onExit);
  });
}

async function stopChild(child) {
  if (!isAlive(child)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
  if (await waitForExit(child, 10_000)) return;
  if (isAlive(child)) {
    if (process.platform !== 'win32') child.kill('SIGKILL');
    await waitForExit(child, 3_000);
  }
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : null;
      server.close(() => {
        if (port) resolve(port);
        else reject(new Error('could not reserve a free port'));
      });
    });
  });
}

function runHelp(wrapper, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawnWrapper(wrapper, ['--help'], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      void stopChild(child);
      reject(new Error('bundle --help timed out'));
    }, 30_000);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: node scripts/release/smoke-portable.mjs <bundle-dir>');
    return;
  }
  const bundleArg = args[0];
  if (!bundleArg) throw new Error('missing bundle directory argument');
  const bundleDir = path.resolve(repoRoot, bundleArg);
  const windows = process.platform === 'win32';
  const wrapper = path.join(bundleDir, windows ? 'freellmapi.cmd' : 'freellmapi');
  const runtime = path.join(bundleDir, 'runtime', windows ? 'node.exe' : 'node');
  for (const file of [wrapper, runtime, path.join(bundleDir, 'freellmapi.mjs')]) {
    if (!fs.existsSync(file)) throw new Error(`bundle is missing ${file}`);
  }

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'freellmapi-smoke-'));
  let child;
  try {
    console.log('[smoke] checking --help');
    const help = await runHelp(wrapper, home);
    if (help.code !== 0) {
      throw new Error(`--help exited ${help.code}\n${help.stderr || help.stdout}`);
    }
    if (!help.stdout.includes('Usage:') || !help.stdout.includes('--port')) {
      throw new Error(`--help output did not look like the launcher help:\n${help.stdout}`);
    }

    const port = await freePort();
    const env = {
      ...process.env,
      FREELLMAPI_HOME: home,
      NODE_ENV: 'production',
    };
    delete env.FREELLMAPI_TEST;
    delete env.ENCRYPTION_KEY;
    delete env.FREEAPI_VERSION;

    console.log('[smoke] starting bundle');
    child = spawnWrapper(wrapper, ['--port', String(port)], {
      cwd: home,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let base = null;
    const basePromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`launcher did not print a URL in time:\n${output}`));
      }, 90_000);
      const scan = () => {
        const match = output.match(/FreeLLMAPI \(electron-less\).*?(http:\/\/127\.0\.0\.1:\d+)/);
        if (match) {
          base = match[1];
          clearTimeout(timer);
          resolve(base);
        }
      };
      child.stdout.on('data', chunk => {
        output += chunk;
        scan();
      });
      child.stderr.on('data', chunk => { output += chunk; });
      child.once('error', err => {
        clearTimeout(timer);
        reject(err);
      });
      child.once('exit', (code, signal) => {
        if (!base) {
          clearTimeout(timer);
          reject(new Error(`bundle exited before startup (code=${code}, signal=${signal}):\n${output}`));
        }
      });
    });
    const url = await basePromise;

    let pingOk = false;
    let lastPingError = null;
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (!isAlive(child)) {
        throw new Error(`bundle exited before answering /api/ping:\n${output}`);
      }
      try {
        const response = await fetch(`${url}/api/ping`);
        if (response.ok) {
          pingOk = true;
          break;
        }
        lastPingError = new Error(`/api/ping returned ${response.status}`);
      } catch (err) {
        lastPingError = err;
      }
      await sleep(250);
    }
    if (!pingOk) {
      throw new Error(`/api/ping never became ready (${lastPingError?.message ?? 'timeout'}):\n${output}`);
    }

    const dashboard = await fetch(`${url}/`);
    if (!dashboard.ok) throw new Error(`dashboard returned ${dashboard.status}`);
    const html = await dashboard.text();
    if (!html.includes('id="root"')) {
      throw new Error('dashboard response did not look like the built client index.html');
    }

    console.log(`[smoke] ok: ${url}`);
  } finally {
    if (child) await stopChild(child);
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((err) => {
  console.error(`[smoke] ${err?.message ?? err}`);
  process.exit(1);
});
