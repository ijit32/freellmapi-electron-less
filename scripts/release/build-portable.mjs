#!/usr/bin/env node
// Build a portable FreeLLMAPI release bundle for the current platform.
//
// The bundle contains the compiled server, built dashboard, production
// dependencies, the terminal launcher, and a copy of the Node.js binary that
// ran this script. It needs no system Node.js/Bun installation at runtime.
//
// Fork-owned packaging only: nothing in server/, client/, shared/, or cli/ is
// modified.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const SUPPORTED_TARGETS = [
  'linux-x64',
  'linux-arm64',
  'macos-x64',
  'macos-arm64',
  'windows-x64',
];

const HELP = `
Build a portable FreeLLMAPI release bundle for the current OS/arch.

Usage:
  node scripts/release/build-portable.mjs [options]

Options:
  --target <target>   Build target (must match the current machine)
  --version <version> Release version (default: RELEASE_VERSION or version.json)
  --out <dir>         Output directory (default: release)
  -h, --help          Show this help

Targets: ${SUPPORTED_TARGETS.join(', ')}

The bundle contains a copy of the Node.js runtime running this script. Native
modules (better-sqlite3, sharp) are installed for the current platform, so
each target must be built on a matching runner.
`.trim();

function parseArgs(argv) {
  const opts = { target: undefined, version: undefined, out: 'release', help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`missing value for ${arg}`);
      return next;
    };
    if (arg === '--target') opts.target = value();
    else if (arg.startsWith('--target=')) opts.target = arg.slice('--target='.length);
    else if (arg === '--version') opts.version = value();
    else if (arg.startsWith('--version=')) opts.version = arg.slice('--version='.length);
    else if (arg === '--out') opts.out = value();
    else if (arg.startsWith('--out=')) opts.out = arg.slice('--out='.length);
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`unknown argument: ${arg} (try --help)`);
  }
  return opts;
}

function platformName(platform = process.platform) {
  if (platform === 'darwin') return 'macos';
  if (platform === 'win32') return 'windows';
  return platform;
}

export function hostTarget(platform = process.platform, arch = process.arch) {
  return `${platformName(platform)}-${arch}`;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function normalizeVersion(raw) {
  const version = String(raw ?? '').trim().replace(/^v/, '');
  if (!version) throw new Error('release version is empty');
  if (!/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(version)) {
    throw new Error(`invalid release version: ${version}`);
  }
  return version;
}

function resolveVersion(argVersion) {
  const raw = argVersion?.trim()
    || process.env.RELEASE_VERSION?.trim()
    || readJson(path.join(repoRoot, 'version.json')).version;
  return normalizeVersion(raw);
}

function run(command, args, opts = {}) {
  const result = spawnSync(command, args, {
    cwd: opts.cwd ?? repoRoot,
    env: opts.env ?? process.env,
    stdio: 'inherit',
    shell: opts.shell ?? false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status}`);
  }
}

function copyDir(src, dest) {
  fs.cpSync(src, dest, { recursive: true, verbatimSymlinks: true });
}

function findNodeLicense(execPath) {
  const dir = path.dirname(execPath);
  const candidates = [
    path.join(dir, 'LICENSE'),
    path.resolve(dir, '..', 'LICENSE'),
    path.resolve(dir, '..', '..', 'LICENSE'),
  ];
  return candidates.find(file => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

function writeLaunchers(bundleDir, target) {
  const windows = target.startsWith('windows-');
  if (windows) {
    const cmd = [
      '@echo off',
      '"%~dp0runtime\\node.exe" "%~dp0freellmapi.mjs" %*',
      'exit /b %ERRORLEVEL%',
      '',
    ].join('\r\n');
    fs.writeFileSync(path.join(bundleDir, 'freellmapi.cmd'), cmd, 'utf8');
    return;
  }

  const sh = [
    '#!/bin/sh',
    'set -eu',
    'DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
    'exec "$DIR/runtime/node" "$DIR/freellmapi.mjs" "$@"',
    '',
  ].join('\n');
  const launcher = path.join(bundleDir, 'freellmapi');
  fs.writeFileSync(launcher, sh, { encoding: 'utf8', mode: 0o755 });
  fs.chmodSync(launcher, 0o755);
}

function installProductionDependencies(tmpInstall) {
  const rootPkg = readJson(path.join(repoRoot, 'package.json'));
  fs.mkdirSync(tmpInstall, { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'package.json'), path.join(tmpInstall, 'package.json'));
  fs.copyFileSync(path.join(repoRoot, 'bun.lock'), path.join(tmpInstall, 'bun.lock'));
  const bunfig = path.join(repoRoot, 'bunfig.toml');
  if (fs.existsSync(bunfig)) fs.copyFileSync(bunfig, path.join(tmpInstall, 'bunfig.toml'));

  for (const workspace of rootPkg.workspaces ?? []) {
    const dest = path.join(tmpInstall, workspace);
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(
      path.join(repoRoot, workspace, 'package.json'),
      path.join(dest, 'package.json'),
    );
  }

  run('bun', ['install', '--production', '--frozen-lockfile', '--filter', '@freellmapi/server'], {
    cwd: tmpInstall,
    shell: process.platform === 'win32',
  });
}

async function sha256File(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function createArchive(target, outRoot, bundleName, archivePath) {
  if (target.startsWith('windows-')) {
    run('tar.exe', ['-a', '-c', '-f', archivePath, '-C', outRoot, bundleName]);
  } else {
    run('tar', ['-czf', archivePath, '-C', outRoot, bundleName]);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }

  const target = opts.target?.trim() || hostTarget();
  if (!SUPPORTED_TARGETS.includes(target)) {
    throw new Error(`unsupported target: ${target} (supported: ${SUPPORTED_TARGETS.join(', ')})`);
  }
  if (target !== hostTarget()) {
    throw new Error(
      `cannot build ${target} on ${hostTarget()}: native modules and the bundled Node runtime must match the runner`,
    );
  }

  const version = resolveVersion(opts.version);
  const outRoot = path.resolve(repoRoot, opts.out);
  const bundleName = `freellmapi-${version}-${target}`;
  const bundleDir = path.join(outRoot, bundleName);
  const tmpInstall = path.join(outRoot, `.prod-install-${target}`);
  const archiveExt = target.startsWith('windows-') ? 'zip' : 'tar.gz';
  const archivePath = path.join(outRoot, `${bundleName}.${archiveExt}`);
  const checksumPath = `${archivePath}.sha256`;
  const infoPath = path.join(outRoot, `build-${target}.json`);

  fs.mkdirSync(outRoot, { recursive: true });
  fs.rmSync(bundleDir, { recursive: true, force: true });
  fs.rmSync(tmpInstall, { recursive: true, force: true });
  fs.rmSync(archivePath, { force: true });
  fs.rmSync(checksumPath, { force: true });

  console.log(`[release] building FreeLLMAPI ${version} for ${target}`);
  run('bun', ['install', '--frozen-lockfile'], { shell: process.platform === 'win32' });
  run('bun', ['run', 'build'], { shell: process.platform === 'win32' });

  console.log('[release] installing production server dependencies');
  installProductionDependencies(tmpInstall);

  try {
    fs.mkdirSync(bundleDir, { recursive: true });

    fs.copyFileSync(path.join(repoRoot, 'freellmapi.mjs'), path.join(bundleDir, 'freellmapi.mjs'));
    fs.mkdirSync(path.join(bundleDir, 'scripts', 'standalone'), { recursive: true });
    fs.copyFileSync(
      path.join(repoRoot, 'scripts', 'standalone', 'lib.mjs'),
      path.join(bundleDir, 'scripts', 'standalone', 'lib.mjs'),
    );

    fs.mkdirSync(path.join(bundleDir, 'server'), { recursive: true });
    fs.copyFileSync(
      path.join(repoRoot, 'server', 'package.json'),
      path.join(bundleDir, 'server', 'package.json'),
    );
    copyDir(path.join(repoRoot, 'server', 'dist'), path.join(bundleDir, 'server', 'dist'));
    if (!fs.existsSync(path.join(tmpInstall, 'server', 'node_modules'))) {
      throw new Error('production install did not create server/node_modules');
    }
    copyDir(
      path.join(tmpInstall, 'server', 'node_modules'),
      path.join(bundleDir, 'server', 'node_modules'),
    );
    copyDir(path.join(tmpInstall, 'node_modules'), path.join(bundleDir, 'node_modules'));

    copyDir(path.join(repoRoot, 'shared'), path.join(bundleDir, 'shared'));
    copyDir(path.join(repoRoot, 'client', 'dist'), path.join(bundleDir, 'client', 'dist'));

    fs.writeFileSync(
      path.join(bundleDir, 'version.json'),
      `${JSON.stringify({ version }, null, 2)}\n`,
      'utf8',
    );
    fs.copyFileSync(path.join(repoRoot, 'LICENSE'), path.join(bundleDir, 'LICENSE'));

    const runtimeDir = path.join(bundleDir, 'runtime');
    fs.mkdirSync(runtimeDir, { recursive: true });
    const runtimeName = target.startsWith('windows-') ? 'node.exe' : 'node';
    const runtimePath = path.join(runtimeDir, runtimeName);
    fs.copyFileSync(process.execPath, runtimePath);
    if (!target.startsWith('windows-')) fs.chmodSync(runtimePath, 0o755);

    const nodeLicense = findNodeLicense(process.execPath);
    if (nodeLicense) {
      fs.mkdirSync(path.join(bundleDir, 'licenses'), { recursive: true });
      fs.copyFileSync(nodeLicense, path.join(bundleDir, 'licenses', 'NODE-LICENSE.txt'));
    } else {
      console.warn('[release] warning: Node.js LICENSE file not found next to the running runtime');
    }

    writeLaunchers(bundleDir, target);
    const runCommand = target.startsWith('windows-') ? 'freellmapi.cmd' : './freellmapi';
    fs.writeFileSync(
      path.join(bundleDir, 'README.txt'),
      [
        `FreeLLMAPI ${version} — ${target}`,
        '',
        'Run from this folder:',
        `  ${runCommand} --open`,
        '',
        'Useful flags:',
        '  --port <n>   Preferred port (default 31415; scans up when taken)',
        '  --lan        Bind 0.0.0.0 (persisted)',
        '  --no-lan     Bind 127.0.0.1 only (persisted)',
        '  --open       Open the dashboard in the default browser',
        '  --help       Show all launcher options',
        '',
        'Data lives in the same platform directory as the desktop app:',
        '  Linux    $XDG_CONFIG_HOME/FreeLLMAPI (else ~/.config/FreeLLMAPI)',
        '  macOS    ~/Library/Application Support/FreeLLMAPI',
        '  Windows  %APPDATA%\\FreeLLMAPI',
        'Override with FREELLMAPI_HOME.',
        '',
      ].join('\n'),
      'utf8',
    );

    console.log('[release] creating archive');
    createArchive(target, outRoot, bundleName, archivePath);
    const sha256 = await sha256File(archivePath);
    fs.writeFileSync(checksumPath, `${sha256}  ${path.basename(archivePath)}\n`, 'utf8');
    fs.writeFileSync(
      infoPath,
      `${JSON.stringify({
        target,
        version,
        bundle: path.relative(repoRoot, bundleDir).split(path.sep).join('/'),
        archive: path.relative(repoRoot, archivePath).split(path.sep).join('/'),
        checksum: path.relative(repoRoot, checksumPath).split(path.sep).join('/'),
        archiveFile: path.basename(archivePath),
        sha256,
      }, null, 2)}\n`,
      'utf8',
    );

    console.log(`[release] bundle:   ${bundleDir}`);
    console.log(`[release] archive:  ${archivePath}`);
    console.log(`[release] sha256:   ${sha256}`);
  } finally {
    fs.rmSync(tmpInstall, { recursive: true, force: true });
  }
}

const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main().catch((err) => {
    console.error(`[release] ${err?.message ?? err}`);
    process.exit(1);
  });
}
