<div align="center">

# FreeLLMAPI — Electron-less

**One OpenAI-compatible endpoint in front of dozens of free LLM providers. No Electron, no tray, no desktop shell.**

A terminal-first fork of [tashfeenahmed/freellmapi](https://github.com/tashfeenahmed/freellmapi). One Node process serves the Express API and the React dashboard, with Bun used only for dependency management and build scripts.

[![CI](https://github.com/ijit32/freellmapi-electron-less/actions/workflows/ci.yml/badge.svg)](https://github.com/ijit32/freellmapi-electron-less/actions/workflows/ci.yml)
[![Upstream sync](https://github.com/ijit32/freellmapi-electron-less/actions/workflows/sync-upstream.yml/badge.svg)](https://github.com/ijit32/freellmapi-electron-less/actions/workflows/sync-upstream.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

![FreeLLMAPI dashboard](repo-assets/github-hero.png)

</div>

## What this fork changes

- **No Electron app.** The `desktop/` workspace, tray, updater, installers, and Microsoft Store workflows are gone.
- **No Docker packaging.** The container image, Compose files, entrypoint, container workflow, and Docker docs are gone; run locally with the terminal launcher.
- **Terminal launcher.** `freellmapi.mjs` prepares the data directory, generates the encryption key, picks a free port, and spawns the standalone Express server.
- **Bun for modules, Node for runtime.** Use `bun install` and `bun run …`; the launcher and server execute on Node.js.
- **Stable local data.** State lives in the platform `userData` directory (`$XDG_CONFIG_HOME/FreeLLMAPI`, falling back to `~/.config/FreeLLMAPI`, on Linux; `~/Library/Application Support/FreeLLMAPI` on macOS; `%APPDATA%\FreeLLMAPI` on Windows), matching the upstream desktop app's layout. Override it with `FREELLMAPI_HOME`.
- **English-only docs.** The translated README files and `docs/zh-cn/` tree were removed.
- **Upstream core sync.** A scheduled workflow merges `server/`, `client/`, `shared/`, and `cli/` from upstream while keeping this fork's launcher, docs, and Electron removal intact.

Everything else is inherited from upstream: provider adapters, routing and fallback, encrypted key storage, the dashboard, OpenAI/Anthropic-compatible endpoints, and the setup CLI.

## Requirements

- **Node.js** `>=20.18.0 <25.0.0`
- **Bun** `1.3+` for installing dependencies and running repository scripts

## Quick start

```bash
git clone https://github.com/ijit32/freellmapi-electron-less.git
cd freellmapi-electron-less
bun install
bun run start
```

Open **http://127.0.0.1:31415**.

The first launch builds `server/dist` and `client/dist` automatically when they are missing. For a service or a machine without a build toolchain, build first:

```bash
bun install
bun run build
node freellmapi.mjs
```

### Launcher options

| Option | Meaning |
| --- | --- |
| `--port <n>` | Preferred port. Default `31415`; scans upward when it is taken. |
| `--lan` | Bind `0.0.0.0` so other devices can reach the API. Persisted. |
| `--no-lan` | Return to `127.0.0.1`. Persisted. |
| `--open` | Open the dashboard in the default browser once the server is ready. |
| `-h`, `--help` | Show usage. |

`bun run start` is equivalent to `node freellmapi.mjs`.

## Standalone releases

Build a portable bundle for the current OS and architecture:

```bash
bun run release:portable
```

The output is `release/freellmapi-<version>-<os>-<arch>.tar.gz` (`.zip` on Windows), containing the launcher, compiled server, dashboard, production dependencies, and a bundled Node.js runtime. No system Node.js or Bun installation is needed to run it. Extract the archive and run `./freellmapi --open` (`freellmapi.cmd --open` on Windows).

Native modules (`better-sqlite3`, `sharp`) match the build machine, so each target must be built on a matching runner. The **Standalone release** workflow builds Linux x64/arm64, macOS x64/arm64, and Windows x64; pushing a `v*` tag publishes the archives and checksums to GitHub Releases. The bundle version defaults to `version.json`; override with `--version <version>` or `RELEASE_VERSION`.

## Data and credentials

The launcher keeps everything in the platform `userData` directory, matching the upstream desktop app:

- **Linux:** `$XDG_CONFIG_HOME/FreeLLMAPI`, falling back to `~/.config/FreeLLMAPI`
- **macOS:** `~/Library/Application Support/FreeLLMAPI`
- **Windows:** `%APPDATA%\FreeLLMAPI`

`FREELLMAPI_HOME` overrides it.

| File | Purpose |
| --- | --- |
| `freeapi.db` | SQLite database: encrypted provider keys, models, settings, request history. |
| `.encryption-key` | 64-character hex encryption key, mode `0600`. Same filename the desktop app and standalone server use. **Back this up.** Losing it makes stored provider keys undecryptable. |
| `config.json` | Resolved port and LAN setting, plus any desktop fields (`theme`, `locale`, `showInDock`, …) preserved verbatim. |
| `logs/freeapi.log` | Launcher and server output, rotated to `freeapi.log.1` at 1 MB. |

The launcher resolves the key in this order: `ENCRYPTION_KEY` (64 hex chars), `<data root>/.encryption-key`, then a legacy `<data root>/key.txt` from this fork's earlier layout (copied forward to `.encryption-key`; the old file is kept). Otherwise it generates a new `.encryption-key`, but only when `freeapi.db` does not exist. If `freeapi.db` exists and no key is found anywhere, the launcher refuses to start with an explicit error instead of generating a key that would make every stored provider key undecryptable.

The dashboard is protected by an email + password account created on first visit. On loopback (`http://127.0.0.1:31415`) no setup code is required. When LAN access is enabled, a first visit from another device asks for the one-time code printed in the server log.

Your clients only need the **unified API key** from the **Keys** page header: the `freellmapi-…` token.

### Reusing a desktop-app database

The desktop app signs the dashboard in with a hidden machine account. A database copied from it may not accept a normal email + password login. If dashboard login matters, start with a fresh database (move the existing one aside) instead of reusing it. Never run the desktop app and this launcher against the same database at the same time.

### Migrating from the old fork layout

Migration from this fork's old `~/.freellmapi/` directory is manual. Either keep using it with `FREELLMAPI_HOME=~/.freellmapi bun run start`, or move `freeapi.db`, `config.json`, and the key file into the new data root. The old key is `key.txt`; it is picked up automatically as a legacy `<data root>/key.txt` and copied forward to `.encryption-key`. When `~/.freellmapi` exists and is not the active data root, the launcher prints a warning naming both options.

### Test mode

Set `NODE_ENV=test` or `FREELLMAPI_TEST=1` to run in test mode. The launcher uses an OS-assigned ephemeral port and keeps data under `os.tmpdir()/freellmapi-test`, with logs inside the temp root; `config.json` is not written, and production data is never touched. `FREELLMAPI_HOME` overrides the data root and `--port` overrides the port in both modes.

## Use the API

Point any OpenAI-compatible client at:

```text
http://127.0.0.1:31415/v1
```

Example:

```bash
export FREELLMAPI_KEY="freellmapi-..."

curl http://127.0.0.1:31415/v1/chat/completions \
  -H "Authorization: Bearer $FREELLMAPI_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "auto",
    "messages": [{ "role": "user", "content": "Hello" }]
  }'
```

The same server also exposes `/v1/models`, `/v1/responses`, `/v1/embeddings`, media endpoints, and an Anthropic-compatible `/v1/messages` surface. See the [API reference](docs/en/api/01-rest-api.md).

## Development

```bash
bun install
bun run dev        # API on :3001, Vite dashboard on :5173
bun run build      # build server, CLI, and client
bun run test       # bootstrap, hooks, launcher, workspaces
bun run lint
```

Useful focused commands:

```bash
bun run test:standalone
bun run test:migrations
bun run --filter @freellmapi/server test
bun run --filter freellmapi test
```

### Repository layout

| Path | Contents |
| --- | --- |
| `freellmapi.mjs` | Electron-less launcher. |
| `scripts/standalone/` | Launcher helpers and tests. |
| `server/` | Express API, routing, providers, database. |
| `client/` | React dashboard. |
| `shared/` | Shared types and utilities. |
| `cli/` | `freellmapi` setup CLI. |
| `docs/en/` | English documentation. |
| `.github/workflows/sync-upstream.yml` | Daily upstream core sync. |

## Upstream sync

The workflow at `.github/workflows/sync-upstream.yml` runs daily and can be started manually.

- Default upstream: `tashfeenahmed/freellmapi@main`
- Default core paths: `server client shared cli`
- Upstream changes outside those paths are discarded, so this fork's launcher, docs, root scripts, and Electron removal stay intact.
- Clean merges are tested, linted, built, then pushed to `main`.
- Core conflicts abort the merge and open or update a tracking issue.

Override with repository variables `UPSTREAM_REPO`, `UPSTREAM_BRANCH`, and `UPSTREAM_SYNC_PATHS`, or with the workflow's manual inputs.

## Documentation

- [Install & deploy](docs/en/install/01-install.md)
- [API reference](docs/en/api/01-rest-api.md)
- [Clients & coding agents](docs/en/clients/01-agent-clients.md)
- [Architecture & internals](docs/en/architecture/00-high-level-index.md)
- [Environment variables](docs/en/env/01-variables.md)
- [Troubleshooting](docs/en/troubleshooting/01-common-issues.md)
- [Documentation index](docs/en/README.md)

## Scope and limitations

This fork is for local, single-user experimentation. Provider keys are encrypted at rest, but the gateway is not designed as a multi-tenant production service. Free-tier availability and quotas change without notice, and your use of each provider remains governed by that provider's terms.

The fork does not publish desktop installers or container images; the supported install path is the terminal launcher.

## Credits and license

Built on [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) by Tashfeen Ahmed and its contributors. Fork-specific changes are maintained in [ijit32/freellmapi-electron-less](https://github.com/ijit32/freellmapi-electron-less).

[MIT](./LICENSE)
