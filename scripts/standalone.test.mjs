import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_PORT,
  ensureEncryptionKey,
  findFreePort,
  isPortFree,
  loadConfig,
  openBrowserCommand,
  saveConfig,
  serverEnv,
} from './standalone/lib.mjs';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'freellmapi-standalone-'));
}

test('loadConfig falls back to defaults when config.json is missing', () => {
  assert.deepEqual(loadConfig(tmpDir()), { port: DEFAULT_PORT, lanAccess: false });
});

test('saveConfig/loadConfig round-trip', () => {
  const dir = tmpDir();
  saveConfig({ port: 32100, lanAccess: true }, dir);
  assert.deepEqual(loadConfig(dir), { port: 32100, lanAccess: true });
});

test('ensureEncryptionKey mints a 64-hex key once and persists it', () => {
  const dir = tmpDir();
  const first = ensureEncryptionKey(dir);
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(ensureEncryptionKey(dir), first, 'second call must reuse the stored key');
  assert.equal(fs.readFileSync(path.join(dir, 'key.txt'), 'utf8').trim(), first);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(dir, 'key.txt')).mode & 0o777, 0o600);
  }
});

test('ensureEncryptionKey replaces an invalid stored key', () => {
  const dir = tmpDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'key.txt'), 'not-a-key\n');
  assert.match(ensureEncryptionKey(dir), /^[0-9a-f]{64}$/);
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

test('serverEnv pins port, host, DB path, key, and dashboard build', () => {
  const env = serverEnv({
    port: 31415,
    host: '127.0.0.1',
    key: 'a'.repeat(64),
    dir: '/data/freellmapi',
    clientDist: '/repo/client/dist',
    base: {},
  });
  assert.equal(env.NODE_ENV, 'production');
  assert.equal(env.PORT, '31415');
  assert.equal(env.HOST, '127.0.0.1');
  assert.equal(env.FREEAPI_DB_PATH, path.join('/data/freellmapi', 'freeapi.db'));
  assert.equal(env.ENCRYPTION_KEY, 'a'.repeat(64));
  assert.equal(env.CLIENT_DIST, '/repo/client/dist');
});

test('serverEnv keeps an explicit NODE_ENV', () => {
  const env = serverEnv({
    port: 3001,
    host: '0.0.0.0',
    key: 'b'.repeat(64),
    dir: '/tmp/x',
    clientDist: '/tmp/y',
    base: { NODE_ENV: 'development' },
  });
  assert.equal(env.NODE_ENV, 'development');
});

test('openBrowserCommand picks the platform opener', () => {
  assert.deepEqual(openBrowserCommand('http://localhost:31415', 'darwin'), {
    command: 'open',
    args: ['http://localhost:31415'],
  });
  assert.equal(openBrowserCommand('http://localhost:31415', 'win32').command, 'cmd');
  assert.equal(openBrowserCommand('http://localhost:31415', 'linux').command, 'xdg-open');
});
