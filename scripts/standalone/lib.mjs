// Pure helpers for the electron-less launcher (freellmapi.mjs).
//
// No Electron and no server imports: everything here is filesystem/network
// plumbing the standalone Express server cannot do for itself — a data
// directory, a persistent encryption key, config.json, and a free-port probe.
// Keep every function side-effect free at import time so the tests can load
// this module directly.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/** Same default port the desktop app used, so existing clients keep working. */
export const DEFAULT_PORT = 31415;
/** How many ports to scan upward when the preferred one is taken. */
export const PORT_SCAN_ATTEMPTS = 50;
export const DEFAULT_CONFIG = Object.freeze({ port: DEFAULT_PORT, lanAccess: false });

/**
 * Directory holding the DB, key, and config. FREELLMAPI_HOME overrides it
 * (used by the tests and by anyone who wants the data somewhere else).
 */
export function dataDir() {
  const override = process.env.FREELLMAPI_HOME?.trim();
  return override || path.join(os.homedir(), '.freellmapi');
}

export function loadConfig(dir = dataDir()) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    return { ...DEFAULT_CONFIG, ...raw };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(cfg, dir = dataDir()) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), `${JSON.stringify(cfg, null, 2)}\n`);
}

/**
 * The server encrypts provider keys with ENCRYPTION_KEY (AES-256-GCM) and in
 * production refuses to boot without one. Generate a 32-byte hex key once,
 * keep it next to the DB (0o600), and reuse it on every later boot — losing it
 * would make every stored provider key undecryptable.
 */
export function ensureEncryptionKey(dir = dataDir()) {
  const keyFile = path.join(dir, 'key.txt');
  try {
    const existing = fs.readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(existing)) return existing.toLowerCase();
  } catch {
    // Missing or unreadable: fall through and mint a fresh one.
  }
  const key = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${keyFile}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  // Restricted BEFORE the rename so the key is never briefly world-readable
  // under its final name.
  fs.writeFileSync(tmp, `${key}\n`, { mode: 0o600 });
  fs.renameSync(tmp, keyFile);
  return key;
}

export function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

/** First free port at or above `preferred` — same scan-up behaviour as desktop. */
export async function findFreePort(preferred, host, attempts = PORT_SCAN_ATTEMPTS) {
  for (let port = preferred; port < preferred + attempts; port++) {
    if (await isPortFree(port, host)) return port;
  }
  throw new Error(`no free port in ${preferred}-${preferred + attempts - 1}`);
}

/**
 * Environment for the standalone server child process. Every value the
 * launcher owns (port, bind host, DB path, encryption key, dashboard build)
 * is set explicitly so a stray root `.env` cannot point the install somewhere
 * else. dotenv never overrides variables that are already set.
 */
export function serverEnv({ port, host, key, dir = dataDir(), clientDist, base = process.env }) {
  return {
    ...base,
    NODE_ENV: base.NODE_ENV || 'production',
    PORT: String(port),
    HOST: host,
    FREEAPI_DB_PATH: path.join(dir, 'freeapi.db'),
    ENCRYPTION_KEY: key,
    CLIENT_DIST: clientDist,
  };
}

/** Platform command that hands a URL to the default browser. */
export function openBrowserCommand(url, platform = process.platform) {
  if (platform === 'darwin') return { command: 'open', args: [url] };
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '', url] };
  return { command: 'xdg-open', args: [url] };
}
