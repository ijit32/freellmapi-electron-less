// Pure helpers for the electron-less launcher (freellmapi.mjs).
//
// No Electron and no server imports: everything here is filesystem/network
// plumbing the standalone Express server cannot do for itself — a data
// directory, a persistent encryption key, config.json, and a free-port probe.
// Keep every function side-effect free at import time so the tests can load
// this module directly.
//
// The data layout deliberately mirrors the upstream FreeLLMAPI desktop app's
// Electron `userData` directory, so this launcher can open a database that the
// desktop binary already created instead of starting from an empty one.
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

/** Key file the desktop app and the standalone server both use. */
export const KEY_FILE_NAME = '.encryption-key';
/** Key file this fork wrote before it adopted the desktop layout. */
export const LEGACY_KEY_FILE_NAME = 'key.txt';
export const DB_FILE_NAME = 'freeapi.db';
export const TEST_DIR_NAME = 'freellmapi-test';
/** Where this fork kept its data before it adopted the desktop layout. */
export const LEGACY_DATA_DIR_NAME = '.freellmapi';

export const LOG_DIR_NAME = 'logs';
export const LOG_FILE_NAME = 'freeapi.log';
/** Rotate to freeapi.log.1 once the current log crosses this size. */
export const LOG_MAX_BYTES = 1024 * 1024;

const HEX_KEY_RE = /^[0-9a-f]{64}$/i;

/**
 * Tests must never touch real data. Both signals are accepted because a runner
 * may set NODE_ENV=production explicitly, and because some tooling clears it.
 */
export function isTestMode(env = process.env) {
  return env.NODE_ENV === 'test' || env.FREELLMAPI_TEST === '1';
}

/**
 * Electron's `app.getPath('userData')` for an app named FreeLLMAPI. Kept
 * platform-explicit (rather than derived from the running OS) so the tests can
 * assert every branch on every machine.
 */
export function platformDataDir(platform = process.platform, env = process.env, home = os.homedir()) {
  // Explicit flavour so simulating Windows on Linux (tests) yields the same
  // backslash-separated path a real Windows host would produce.
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'FreeLLMAPI');
  }
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim() || join(home, 'AppData', 'Roaming');
    return join(appData, 'FreeLLMAPI');
  }
  const xdg = env.XDG_CONFIG_HOME?.trim();
  return join(xdg || join(home, '.config'), 'FreeLLMAPI');
}

/** Throwaway root used by test mode; FREELLMAPI_HOME still overrides it. */
export function testDataDir() {
  return path.join(os.tmpdir(), TEST_DIR_NAME);
}

/** Where this fork's pre-migration data lives, if it was ever used. */
export function legacyDataDir(home = os.homedir()) {
  return path.join(home, LEGACY_DATA_DIR_NAME);
}

/**
 * Directory holding the DB, key, config, and logs. Precedence:
 * FREELLMAPI_HOME > test mode > platform userData directory.
 */
export function dataDir(env = process.env) {
  const override = env.FREELLMAPI_HOME?.trim();
  if (override) return override;
  if (isTestMode(env)) return testDataDir();
  return platformDataDir(process.platform, env);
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

function readHexKey(file) {
  try {
    const value = fs.readFileSync(file, 'utf8').trim();
    return HEX_KEY_RE.test(value) ? value.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Write the hex key with a temp-file-and-rename so a crash never leaves a
 * half-written key. Restricted BEFORE the rename so the key is never briefly
 * world-readable under its final name.
 */
function writeKeyFile(keyFile, hex) {
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  const tmp = `${keyFile}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  fs.writeFileSync(tmp, `${hex}\n`, { mode: 0o600 });
  fs.renameSync(tmp, keyFile);
}

/**
 * Resolve the AES-256-GCM key the server encrypts provider keys with.
 *
 * Precedence: ENCRYPTION_KEY env > .encryption-key > legacy key.txt > generate.
 *
 * The "generate" branch is deliberately unreachable when a database already
 * exists. Minting a fresh key next to an existing DB would hand the server a
 * key that decrypts nothing, and every stored provider key would be lost
 * silently — the one failure mode here that cannot be undone.
 *
 * @returns {{ key: string, source: 'env' | 'file' | 'legacy' | 'generated', file: string | null }}
 */
export function resolveEncryptionKey(dir = dataDir(), env = process.env) {
  const envKey = env.ENCRYPTION_KEY?.trim();
  if (envKey) {
    if (!HEX_KEY_RE.test(envKey)) {
      throw new Error(
        `ENCRYPTION_KEY must be 64 hex chars (32 bytes), got ${envKey.length} chars. ` +
        `Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`,
      );
    }
    return { key: envKey.toLowerCase(), source: 'env', file: null };
  }

  const keyFile = path.join(dir, KEY_FILE_NAME);
  const stored = readHexKey(keyFile);
  if (stored) return { key: stored, source: 'file', file: keyFile };

  const legacyFile = path.join(dir, LEGACY_KEY_FILE_NAME);
  const legacy = readHexKey(legacyFile);
  if (legacy) {
    // Copy forward so the next boot finds the canonical file, but keep the old
    // one: it costs nothing and an interrupted migration stays recoverable.
    writeKeyFile(keyFile, legacy);
    return { key: legacy, source: 'legacy', file: keyFile };
  }

  if (fs.existsSync(path.join(dir, DB_FILE_NAME))) {
    throw new Error(
      `${DB_FILE_NAME} exists in ${dir} but ${KEY_FILE_NAME} is missing. Refusing to generate a new key: ` +
      `the provider keys in that database are encrypted with the original one. Restore ${KEY_FILE_NAME}, ` +
      `set ENCRYPTION_KEY, or move the database aside to start fresh.`,
    );
  }

  const key = crypto.randomBytes(32).toString('hex');
  writeKeyFile(keyFile, key);
  return { key, source: 'generated', file: keyFile };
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
 * Ask the OS for a free port. Test mode uses this instead of scanning: a fixed
 * test port collides as soon as two runs overlap, and the scan can wander into
 * ports another suite is about to bind.
 */
export function reserveEphemeralPort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen({ port: 0, host, exclusive: true }, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => {
        if (port) resolve(port);
        else reject(new Error('could not reserve an ephemeral port'));
      });
    });
  });
}

/** Full path of the launcher/server log inside the data directory. */
export function logFile(dir = dataDir()) {
  return path.join(dir, LOG_DIR_NAME, LOG_FILE_NAME);
}

/**
 * Create the log directory and roll the previous log to `<name>.1` when it has
 * grown past `maxBytes`. Returns the path to append to.
 */
export function prepareLogFile(dir = dataDir(), maxBytes = LOG_MAX_BYTES) {
  const file = logFile(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    if (fs.statSync(file).size >= maxBytes) {
      const rotated = `${file}.1`;
      fs.rmSync(rotated, { force: true });
      fs.renameSync(file, rotated);
    }
  } catch {
    // No log yet (or it vanished between stat and rename): nothing to rotate.
  }
  return file;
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
    FREEAPI_DB_PATH: path.join(dir, DB_FILE_NAME),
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
