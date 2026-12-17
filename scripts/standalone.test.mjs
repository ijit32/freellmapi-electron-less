import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  DB_FILE_NAME,
  DEFAULT_CONFIG,
  DEFAULT_PORT,
  KEY_FILE_NAME,
  LEGACY_KEY_FILE_NAME,
  LOG_DIR_NAME,
  LOG_FILE_NAME,
  LOG_MAX_BYTES,
  dataDir,
  findFreePort,
  isPortFree,
  isTestMode,
  legacyDataDir,
  loadConfig,
  logFile,
  openBrowserCommand,
  platformDataDir,
  prepareLogFile,
  reserveEphemeralPort,
  resolveEncryptionKey,
  saveConfig,
  serverEnv,
  testDataDir,
} from './standalone/lib.mjs';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freellmapi-standalone-'));
  if (t) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('loadConfig falls back to defaults when config.json is missing', (t) => {
  assert.deepEqual(loadConfig(tmpDir(t)), DEFAULT_CONFIG);
});

test('saveConfig/loadConfig round-trip', (t) => {
  const dir = tmpDir(t);
  saveConfig({ port: 32100, lanAccess: true }, dir);
  assert.deepEqual(loadConfig(dir), { port: 32100, lanAccess: true });
});

test('saveConfig/loadConfig preserve unknown fields', (t) => {
  const dir = tmpDir(t);
  saveConfig({ port: 32100, lanAccess: true, extra: 'kept' }, dir);
  assert.deepEqual(loadConfig(dir), { port: 32100, lanAccess: true, extra: 'kept' });
});

test('platformDataDir resolves each platform branch', () => {
  assert.equal(
    platformDataDir('linux', {}, '/home/alice'),
    path.posix.join('/home/alice', '.config', 'FreeLLMAPI'),
  );
  assert.equal(
    platformDataDir('linux', { XDG_CONFIG_HOME: '/custom/cfg' }, '/home/alice'),
    path.posix.join('/custom/cfg', 'FreeLLMAPI'),
  );
  assert.equal(
    platformDataDir('darwin', {}, '/Users/alice'),
    path.posix.join('/Users/alice', 'Library', 'Application Support', 'FreeLLMAPI'),
  );
  assert.equal(
    platformDataDir('win32', { APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' }, 'C:\\Users\\alice'),
    path.win32.join('C:\\Users\\alice\\AppData\\Roaming', 'FreeLLMAPI'),
  );
  assert.equal(
    platformDataDir('win32', {}, 'C:\\Users\\alice'),
    path.win32.join('C:\\Users\\alice', 'AppData', 'Roaming', 'FreeLLMAPI'),
  );
});

test('isTestMode truth table', () => {
  assert.equal(isTestMode({ NODE_ENV: 'test' }), true);
  assert.equal(isTestMode({ FREELLMAPI_TEST: '1' }), true);
  assert.equal(isTestMode({ NODE_ENV: 'test', FREELLMAPI_TEST: '1' }), true);
  assert.equal(isTestMode({}), false);
  assert.equal(isTestMode({ NODE_ENV: 'production' }), false);
});

test('dataDir precedence: FREELLMAPI_HOME beats test mode, test mode beats platform default', (t) => {
  const dir = tmpDir(t);
  assert.equal(dataDir({ FREELLMAPI_HOME: dir, NODE_ENV: 'test' }), dir);
  assert.equal(dataDir({ FREELLMAPI_HOME: dir, FREELLMAPI_TEST: '1' }), dir);
  assert.equal(dataDir({ NODE_ENV: 'test' }), testDataDir());
  assert.equal(dataDir({ FREELLMAPI_TEST: '1' }), testDataDir());
  assert.equal(dataDir({}), platformDataDir(process.platform, {}));
});

test('legacyDataDir and testDataDir', () => {
  assert.equal(legacyDataDir('/home/alice'), path.join('/home/alice', '.freellmapi'));
  assert.equal(testDataDir(), path.join(os.tmpdir(), 'freellmapi-test'));
});

test('resolveEncryptionKey generates, persists, and reuses a 64-hex key', (t) => {
  const dir = tmpDir(t);
  const first = resolveEncryptionKey(dir, {});
  assert.match(first.key, /^[0-9a-f]{64}$/);
  assert.equal(first.source, 'generated');
  assert.equal(first.file, path.join(dir, KEY_FILE_NAME));
  assert.equal(fs.readFileSync(first.file, 'utf8').trim(), first.key);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(first.file).mode & 0o777, 0o600);
  }

  const second = resolveEncryptionKey(dir, {});
  assert.deepEqual(second, { key: first.key, source: 'file', file: first.file });
});

test('resolveEncryptionKey regenerates when a stored key is invalid and no DB exists', (t) => {
  const dir = tmpDir(t);
  fs.writeFileSync(path.join(dir, KEY_FILE_NAME), 'not-a-key\n');
  const result = resolveEncryptionKey(dir, {});
  assert.match(result.key, /^[0-9a-f]{64}$/);
  assert.equal(result.source, 'generated');
});

test('resolveEncryptionKey lets ENCRYPTION_KEY win', (t) => {
  const dir = tmpDir(t);
  fs.writeFileSync(path.join(dir, KEY_FILE_NAME), 'c'.repeat(64) + '\n');
  const key = 'A'.repeat(64);
  const result = resolveEncryptionKey(dir, { ENCRYPTION_KEY: key });
  assert.deepEqual(result, { key: key.toLowerCase(), source: 'env', file: null });
});

test('resolveEncryptionKey rejects an invalid ENCRYPTION_KEY', (t) => {
  const dir = tmpDir(t);
  assert.throws(
    () => resolveEncryptionKey(dir, { ENCRYPTION_KEY: 'short' }),
    /64 hex/,
  );
  assert.equal(fs.existsSync(path.join(dir, KEY_FILE_NAME)), false);
});

test('resolveEncryptionKey migrates legacy key.txt and keeps it', (t) => {
  const dir = tmpDir(t);
  const key = 'd'.repeat(64);
  fs.writeFileSync(path.join(dir, LEGACY_KEY_FILE_NAME), `${key}\n`);

  const result = resolveEncryptionKey(dir, {});
  assert.equal(result.key, key);
  assert.equal(result.source, 'legacy');
  assert.equal(result.file, path.join(dir, KEY_FILE_NAME));
  assert.equal(fs.readFileSync(path.join(dir, KEY_FILE_NAME), 'utf8').trim(), key);
  assert.equal(fs.readFileSync(path.join(dir, LEGACY_KEY_FILE_NAME), 'utf8').trim(), key);
});

test('resolveEncryptionKey refuses to mint a key beside an orphan freeapi.db', (t) => {
  const dir = tmpDir(t);
  fs.writeFileSync(path.join(dir, DB_FILE_NAME), 'sqlite');
  assert.throws(() => resolveEncryptionKey(dir, {}), /freeapi\.db exists/);
  assert.equal(fs.existsSync(path.join(dir, KEY_FILE_NAME)), false);
});

test('isPortFree is false while a port is bound and true after release', async () => {
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const busy = blocker.address().port;
  assert.equal(await isPortFree(busy, '127.0.0.1'), false);
  await new Promise((resolve) => blocker.close(resolve));
  assert.equal(await isPortFree(busy, '127.0.0.1'), true);
});

test('findFreePort scans up past a busy port', async () => {
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const busy = blocker.address().port;
  try {
    const free = await findFreePort(busy, '127.0.0.1');
    assert.notEqual(free, busy);
    assert.ok(free > busy);
    assert.equal(await isPortFree(free, '127.0.0.1'), true);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test('findFreePort throws when the whole window is taken', async () => {
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const busy = blocker.address().port;
  try {
    await assert.rejects(findFreePort(busy, '127.0.0.1', 1), /no free port/);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test('reserveEphemeralPort returns a bindable port', async () => {
  const port = await reserveEphemeralPort('127.0.0.1');
  assert.equal(Number.isInteger(port), true);
  assert.ok(port >= 1 && port <= 65535);
  assert.equal(await isPortFree(port, '127.0.0.1'), true);
});

test('logFile and prepareLogFile create the log directory without creating the log', (t) => {
  const dir = tmpDir(t);
  const file = logFile(dir);
  assert.equal(file, path.join(dir, LOG_DIR_NAME, LOG_FILE_NAME));

  assert.equal(prepareLogFile(dir), file);
  assert.equal(fs.existsSync(path.join(dir, LOG_DIR_NAME)), true);
  assert.equal(fs.existsSync(file), false);
});

test('prepareLogFile rotates at the size threshold and not below it', (t) => {
  const dir = tmpDir(t);
  const file = prepareLogFile(dir, 10);

  fs.writeFileSync(file, '123456789');
  assert.equal(prepareLogFile(dir, 10), file);
  assert.equal(fs.existsSync(`${file}.1`), false, 'below threshold must not rotate');
  assert.equal(fs.readFileSync(file, 'utf8'), '123456789');

  fs.writeFileSync(file, '1234567890');
  assert.equal(prepareLogFile(dir, 10), file);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(`${file}.1`, 'utf8'), '1234567890');
});

test('prepareLogFile uses LOG_MAX_BYTES by default', (t) => {
  const dir = tmpDir(t);
  const file = prepareLogFile(dir);
  fs.writeFileSync(file, Buffer.alloc(LOG_MAX_BYTES, 'x'));
  prepareLogFile(dir);
  assert.equal(fs.existsSync(`${file}.1`), true);
});

test('serverEnv pins port, host, DB path, key, and dashboard build without mutating base', (t) => {
  const dir = tmpDir(t);
  const base = { EXISTING: 'yes' };
  const before = { ...base };
  const env = serverEnv({
    port: DEFAULT_PORT,
    host: '127.0.0.1',
    key: 'a'.repeat(64),
    dir,
    clientDist: '/repo/client/dist',
    base,
  });
  assert.equal(env.NODE_ENV, 'production');
  assert.equal(env.PORT, String(DEFAULT_PORT));
  assert.equal(env.HOST, '127.0.0.1');
  assert.equal(env.FREEAPI_DB_PATH, path.join(dir, DB_FILE_NAME));
  assert.equal(env.ENCRYPTION_KEY, 'a'.repeat(64));
  assert.equal(env.CLIENT_DIST, '/repo/client/dist');
  assert.equal(env.EXISTING, 'yes');
  assert.deepEqual(base, before, 'base object must not be mutated');
});

test('serverEnv keeps an explicit NODE_ENV', (t) => {
  const dir = tmpDir(t);
  const base = { NODE_ENV: 'development' };
  const env = serverEnv({
    port: 3001,
    host: '0.0.0.0',
    key: 'b'.repeat(64),
    dir,
    clientDist: '/tmp/y',
    base,
  });
  assert.equal(env.NODE_ENV, 'development');
  assert.deepEqual(base, { NODE_ENV: 'development' });
});

test('openBrowserCommand picks the platform opener', () => {
  assert.deepEqual(openBrowserCommand('http://localhost:31415', 'darwin'), {
    command: 'open',
    args: ['http://localhost:31415'],
  });
  assert.equal(openBrowserCommand('http://localhost:31415', 'win32').command, 'cmd');
  assert.equal(openBrowserCommand('http://localhost:31415', 'linux').command, 'xdg-open');
});
