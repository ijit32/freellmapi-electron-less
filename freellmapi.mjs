#!/usr/bin/env node
// Electron-less launcher for FreeLLMAPI.
//
// Sets up the data directory (SQLite DB, encryption key, config.json, logs),
// picks a free port, then runs the standalone Express server
// (server/dist/index.js) as a child process. The server owns the whole boot
// sequence; this file only adds the conveniences the Electron app used to
// provide — a stable data location, a persistent encryption key, port
// scanning, and browser launch. No Electron, no desktop/ code involved.
//
// The data directory mirrors the upstream desktop app's Electron `userData`
// path, so a database the desktop binary created can be opened as-is.
//
//   node freellmapi.mjs [--port <n>] [--lan | --no-lan] [--open]
//
// Data lives in the platform app-data directory (see --help);
// FREELLMAPI_HOME overrides it. NODE_ENV=test or FREELLMAPI_TEST=1 switches to
// an isolated temp directory and an OS-assigned port.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PORT,
  dataDir,
  findFreePort,
  isTestMode,
  legacyDataDir,
  loadConfig,
  logFile,
  openBrowserCommand,
  prepareLogFile,
  reserveEphemeralPort,
  resolveEncryptionKey,
  saveConfig,
  serverEnv,
} from './scripts/standalone/lib.mjs';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

const HELP = `
FreeLLMAPI — electron-less launcher

Usage: node freellmapi.mjs [options]

Options:
  --port <n>    Preferred port (default ${DEFAULT_PORT}; scans up when taken)
  --lan         Bind 0.0.0.0 so other devices can reach the API (persisted)
  --no-lan      Bind 127.0.0.1 only again (persisted)
  --open        Open the dashboard in the default browser once the server is up
  -h, --help    Show this help

Data (same layout as the desktop app):
  Linux    $XDG_CONFIG_HOME/FreeLLMAPI  (else ~/.config/FreeLLMAPI)
  macOS    ~/Library/Application Support/FreeLLMAPI
  Windows  %APPDATA%\\FreeLLMAPI

  FREELLMAPI_HOME overrides the directory.
  NODE_ENV=test or FREELLMAPI_TEST=1 uses a temp directory and a free port.
`.trim();

function parseArgs(argv) {
  const opts = { port: undefined, lan: undefined, open: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port') {
      opts.port = Number(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      opts.port = Number(arg.slice('--port='.length));
    } else if (arg === '--lan') {
      opts.lan = true;
    } else if (arg === '--no-lan') {
      opts.lan = false;
    } else if (arg === '--open') {
      opts.open = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else {
      throw new Error(`unknown argument: ${arg} (try --help)`);
    }
  }
  if (opts.port !== undefined && (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535)) {
    throw new Error(`invalid --port: ${argv[argv.indexOf('--port') + 1] ?? '(missing)'}`);
  }
  return opts;
}

/**
 * The launcher runs the compiled server and the built dashboard. Build both on
 * first run so `bun run start` works from a fresh clone without a separate step.
 */
function ensureBuilt() {
  const serverEntry = path.join(repoRoot, 'server', 'dist', 'index.js');
  const clientIndex = path.join(repoRoot, 'client', 'dist', 'index.html');
  if (fs.existsSync(serverEntry) && fs.existsSync(clientIndex)) return;
  if (!fs.existsSync(path.join(repoRoot, 'node_modules'))) {
    console.error('[launcher] dependencies are missing — run `bun install` first.');
    process.exit(1);
  }
  console.log('[launcher] server/dashboard build missing — running `bun run build`…');
  const built = spawnSync('bun', ['run', 'build'], {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (built.status !== 0) {
    console.error('[launcher] build failed — fix the errors above, then retry.');
    process.exit(built.status ?? 1);
  }
}

/** Poll the server's health endpoint before handing a URL to the browser. */
async function waitForServer(base, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/ping`);
      if (res.ok) return true;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

/**
 * Point out data this fork left in ~/.freellmapi before it adopted the desktop
 * layout. Not automatic: copying a live SQLite database is riskier than asking
 * the user to move three files.
 */
function warnOnLegacyData(dir, testMode) {
  if (testMode) return;
  const legacy = legacyDataDir();
  if (path.resolve(legacy) === path.resolve(dir)) return;
  if (!fs.existsSync(legacy)) return;
  console.warn(`[launcher] found legacy data in ${legacy}`);
  console.warn(`[launcher]   reuse it with:  FREELLMAPI_HOME=${legacy}`);
  console.warn(`[launcher]   or move freeapi.db, config.json and the key file into ${dir}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }

  ensureBuilt();

  const testMode = isTestMode(process.env);
  const dir = dataDir(process.env);
  const cfg = loadConfig(dir);
  const lanAccess = opts.lan ?? cfg.lanAccess === true;
  const host = lanAccess ? '0.0.0.0' : '127.0.0.1';

  // Test mode has no stable port to keep: let the OS hand out a free one so
  // overlapping runs never collide. An explicit --port still wins.
  const port = opts.port !== undefined
    ? await findFreePort(opts.port, host)
    : testMode
      ? await reserveEphemeralPort(host)
      : await findFreePort(cfg.port ?? DEFAULT_PORT, host);

  const { key, source: keySource, file: keyFile } = resolveEncryptionKey(dir, process.env);

  // Persist the resolved port (like the desktop app) so clients keep a stable
  // base URL across restarts even when the preferred port was taken. Test mode
  // writes nothing: its directory is disposable and its port is ephemeral.
  if (!testMode) saveConfig({ ...cfg, port, lanAccess }, dir);

  warnOnLegacyData(dir, testMode);

  const base = `http://127.0.0.1:${port}`;
  const env = serverEnv({
    port,
    host,
    key,
    dir,
    clientDist: path.join(repoRoot, 'client', 'dist'),
  });

  const logPath = prepareLogFile(dir);
  const logStream = fs.createWriteStream(logPath, { flags: 'a' });

  const child = spawn(process.execPath, [path.join(repoRoot, 'server', 'dist', 'index.js')], {
    cwd: repoRoot,
    env,
    // stdout/stderr are piped so the same bytes can go to the terminal and the
    // log file. stdin stays attached for Ctrl-C.
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    logStream.write(chunk);
  });
  child.stderr.on('data', (chunk) => {
    process.stderr.write(chunk);
    logStream.write(chunk);
  });

  console.log('');
  console.log(`FreeLLMAPI (electron-less) — ${base}${testMode ? '  [test mode]' : ''}`);
  console.log(`  dashboard  ${base}`);
  console.log(`  API base   ${base}/v1`);
  console.log(`  data dir   ${dir}`);
  console.log(`  key        ${keySource}${keySource === 'env' ? ' (ENCRYPTION_KEY)' : ` (${keyFile})`}`);
  console.log(`  log        ${logPath}`);
  if (lanAccess) {
    console.log(`  LAN        http://<this-machine-ip>:${port}  (unified API key still required)`);
  }
  console.log('  stop       Ctrl-C');
  console.log('');

  if (opts.open) {
    void waitForServer(base).then((up) => {
      if (!up) {
        console.warn(`[launcher] server did not answer /api/ping in time — open ${base} manually.`);
        return;
      }
      const { command, args } = openBrowserCommand(base);
      const opener = spawn(command, args, { stdio: 'ignore', detached: true });
      opener.on('error', () => console.warn(`[launcher] could not open a browser — visit ${base}`));
      opener.unref();
    });
  }

  // Forward termination signals so a service manager (systemd, pm2, launchd)
  // stopping the launcher also stops the server with its graceful shutdown.
  const forward = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.on('SIGINT', () => forward('SIGINT'));
  process.on('SIGTERM', () => forward('SIGTERM'));

  child.on('exit', (code, signal) => {
    logStream.end();
    process.exit(code ?? (signal ? 1 : 0));
  });
  child.on('error', (err) => {
    logStream.end();
    console.error(`[launcher] failed to start the server: ${err.message}`);
    process.exit(1);
  });
}

main().catch((err) => {
  console.error(`[launcher] ${err?.message ?? err}`);
  process.exit(1);
});
