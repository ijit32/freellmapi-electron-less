# Install & deploy

[← Back to README](../README.md) · [Documentation index](../README.md)

Everything about getting FreeLLMAPI running: the one-liner, Docker Compose, local development, declarative config, production builds, running from the terminal, where your data lives, and how to reset a password, read the logs, or uninstall.

- [Quick start (one-liner)](#quick-start-one-liner)
- [Docker Compose](#docker-compose)
- [Local development](#local-development)
- [Declarative startup config](#declarative-startup-config)
- [Docker image & operations](#docker-image--operations)
- [Run from the terminal](#run-from-the-terminal)
- [Credentials and where your data lives](#credentials-and-where-your-data-lives)
- [FAQ: passwords, logs, uninstall](#faq-passwords-logs-uninstall)

## Quick start (one-liner)

Docker required — sets up `~/freellmapi`, generates an encryption key, pulls the image, and starts the container:

```bash
curl -fsSL https://freellmapi.co/install.sh | bash
```

Prefer to read before you pipe to bash? [The script is here](https://freellmapi.co/install.sh). Re-running it is safe: your `.env` (and encryption key) is preserved and the container updates to `:latest`. Override the defaults with `FREELLMAPI_DIR`, `PORT`, or `HOST_BIND` env vars.

On Windows, the Docker steps work in WSL or any bash shell, or use the Node terminal launcher ([below](#run-from-the-terminal)) from PowerShell.

On Android, see the experimental [Termux installation guide](02-android-termux.md). It uses Node's built-in SQLite driver and does not require the Android NDK.

Open http://localhost:3001, add your provider keys on the **Keys** page, reorder the **Fallback Chain** to taste, and grab your unified API key from the **Keys** page header. That unified key is what you point your OpenAI SDK at.

Your install keeps itself updated from the signed catalog feed. The current full catalog is listed at [freellmapi.co/models](https://freellmapi.co/models.html).

## Docker Compose

Runs the API and dashboard together on port 3001 and persists SQLite in a named volume.

**Prerequisites:** Docker, Docker Compose, OpenSSL.

*On macOS / Linux (Bash):*
```bash
git clone https://github.com/tashfeenahmed/freellmapi.git
cd freellmapi

# Generate an encryption key for at-rest key storage
ENCRYPTION_KEY="$(openssl rand -hex 32)"
printf "ENCRYPTION_KEY=%s\nPORT=3001\n" "$ENCRYPTION_KEY" > .env

docker compose up -d
```

*On Windows (PowerShell):*
```powershell
git clone https://github.com/tashfeenahmed/freellmapi.git
cd freellmapi

$Bytes = New-Object Byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($Bytes)
$ENCRYPTION_KEY = -join ($Bytes | ForEach-Object { "{0:x2}" -f $_ })
"ENCRYPTION_KEY=$ENCRYPTION_KEY`nPORT=3001" | Out-File -Encoding utf8 .env
docker compose up -d
```

> **Creating the first account under Docker.** With this compose file the port is published only on `127.0.0.1`, so a browser on this machine creates the first account with no code. With `HOST_BIND=0.0.0.0`, plain `docker run`, or a reverse proxy in front, you need a setup code: while no dashboard account exists, the server prints a one-time code in its log at each start (`docker compose logs freellmapi`): `First-run setup code: <code>`. Enter it in the **Setup code** field that the sign-up form shows after the first try. A `docker-compose.yml` from an earlier install asks for the code until you update it. An `admin` entry in the [declarative startup config](#declarative-startup-config) creates the account instead, and then no code is made.

> **Reaching it from another machine?** By default the container is published only on `127.0.0.1`, so `http://<server-ip>:3001` won't load from another device (the page just hangs). To expose it on your LAN — e.g. a Raspberry Pi at `http://192.168.1.x:3001` — start it with `HOST_BIND=0.0.0.0`:
>
> ```bash
> HOST_BIND=0.0.0.0 docker compose up -d
> ```
>
> Only do this on a trusted network: the proxy is single-user and guarded only by the unified API key.

> **Providers unreachable from the container, but fine from the host?** A container has its own network stack, so two things that work on your machine do not carry over:
>
> - **A proxy on `127.0.0.1` is not your machine.** Inside the container, loopback is the container itself. If you reach providers through a proxy client on the host (Clash, v2rayN, sing-box, a corporate proxy), point FreeLLMAPI at the host instead: `PROXY_URL=socks5h://host.docker.internal:7890`. The bundled `docker-compose.yml` maps `host.docker.internal` to the host gateway, so this works on plain Linux Docker as well as Docker Desktop. The proxy also has to accept connections from outside loopback (in Clash, `allow-lan: true`).
> - **An IPv6-only host needs IPv6 enabled in Docker.** The default bridge network is IPv4-only, so on a host with no IPv4 route the container cannot reach anything, DNS included. Enable it in `/etc/docker/daemon.json` with `"ipv6": true`, `"ip6tables": true` and a `"fixed-cidr-v6"` range, then restart Docker.
>
> To see which of these you are hitting, ask the container directly:
>
> ```bash
> docker compose exec freellmapi node -e "fetch('https://generativelanguage.googleapis.com/').then(r=>console.log('ok',r.status)).catch(e=>console.log('fail',e.cause?.code||e.message))"
> ```

## Local development

**Prerequisites:** Node.js 20.18 or later, below 25 (`>=20.18.0 <25.0.0` in `package.json` `engines`), and Bun 1.3+ for module management. Bun only installs dependencies and runs build scripts — the launcher and the Express server run on Node.js.

*On macOS / Linux (Bash):*
```bash
git clone https://github.com/tashfeenahmed/freellmapi.git
cd freellmapi
bun install
ENCRYPTION_KEY="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
printf "ENCRYPTION_KEY=%s\nPORT=3001\n" "$ENCRYPTION_KEY" > .env
bun run dev
```

*On Windows (PowerShell):*
```powershell
git clone https://github.com/tashfeenahmed/freellmapi.git
cd freellmapi
bun install
$ENCRYPTION_KEY = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
"ENCRYPTION_KEY=$ENCRYPTION_KEY`nPORT=3001" | Out-File -Encoding utf8 .env
bun run dev
```

`ENCRYPTION_KEY` is required for startup. When `NODE_ENV` is not `production`
and it is unset, the server auto-generates a development key and saves it to a
`.encryption-key` file (0600) next to the SQLite database, not inside it. Older
installs that kept the key in the database are migrated to this file on first
boot. Do not rely on that fallback with real provider keys; set `ENCRYPTION_KEY`.

### Rotating the encryption key

Stored secrets are AES-256-GCM, so simply changing `ENCRYPTION_KEY` does not
re-encrypt anything — it makes every provider key, per-key proxy override,
client-profile credential and saved Fetch Relay token fail to decrypt at once.
Re-encrypt them first, with the server stopped:

```bash
# 1. Generate the new key
NEW_KEY="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"

# 2. Preview (reads only, writes nothing)
cd server
ENCRYPTION_KEY=<old key> bun run rotate-encryption-key -- \
  --new-key "$NEW_KEY" --dry-run

# 3. Rotate for real
ENCRYPTION_KEY=<old key> bun run rotate-encryption-key -- --new-key "$NEW_KEY"
```

`--old-key <hex>` overrides the key read from `ENCRYPTION_KEY`, and
`--db <path>` points at a database somewhere other than `server/data`. Nothing
is written unless every value decrypts, so a wrong old key aborts with a
non-zero exit and an untouched database.

Then put the new key in `.env` (`ENCRYPTION_KEY=$NEW_KEY`) and restart. The
Docker image has no `tsx` and no TypeScript sources, so `bun run
rotate-encryption-key` does not work there. Stop the container
(`docker compose stop freellmapi`) and run the compiled script in a one-off
container, which reads the old key from `.env` and uses the mounted database:
`docker compose run --rm freellmapi node server/dist/scripts/rotate-encryption-key.js --new-key "$NEW_KEY"`.
Then restart the container with the updated `.env`. Take a copy of the
database file before rotating.

Request analytics are retained for 90 days or 100000 request rows by default,
whichever limit prunes first. Set `REQUEST_ANALYTICS_RETENTION_DAYS=0` or
`REQUEST_ANALYTICS_MAX_ROWS=0` in `.env` to disable either retention limit.
The provider quota history (`provider_quota_observations`) is kept for 7 days
or 50000 rows by default; tune it with `QUOTA_OBSERVATIONS_RETENTION_DAYS` and
`QUOTA_OBSERVATIONS_MAX_ROWS`. Pruning frees pages inside the database file but
does not shrink it; run `VACUUM` while the app is stopped to reclaim disk space.

Open http://localhost:5173 (the Vite dev UI), add your provider keys on the **Keys** page, reorder the **Fallback Chain** to taste, and grab your unified API key from the **Keys** page header. That unified key is what you point your OpenAI SDK at.

> **Reaching the dev UI from another device on your LAN?** Use `bun run dev:lan` — it passes `--host` through to Vite, which then prints a `Network: http://<your-ip>:5173` URL you can open from a phone or another machine. (Plain `bun run dev -- --host` does *not* work here: the root `dev` script is a `concurrently` wrapper, so the flag never reaches Vite.) API calls go through Vite's dev proxy, so no extra server config is needed.

For a production build without Docker:

```bash
bun run build
node server/dist/index.js     # server + dashboard both served on :3001
```

## Declarative startup config

For repeatable Docker/server installs, FreeLLMAPI can apply a JSON config on
every boot. Set `FREEAPI_CONFIG_PATH=/path/to/freellmapi.config.json` or put the
same JSON in `FREEAPI_CONFIG_JSON`. The config is idempotent: existing keys,
custom providers, model edits, fallback rows, and routing settings are updated
instead of duplicated.

```json
{
  "admin": { "email": "ops@example.com", "password": "change-me-min-8-chars" },
  "license": "premium license key from freellmapi.co",
  "keys": [
    { "platform": "groq", "key": "gsk_...", "label": "main" },
    { "platform": "google", "key": "AIza...", "enabled": true }
  ],
  "customProviders": [
    {
      "baseUrl": "http://host.docker.internal:11434/v1",
      "label": "Ollama",
      "models": [
        { "model": "llama3.1:8b", "displayName": "Local Llama", "supportsTools": true }
      ]
    }
  ],
  "models": [
    {
      "platform": "groq",
      "modelId": "llama-3.3-70b-versatile",
      "displayName": "Llama 3.3 70B",
      "supportsTools": true,
      "fallbackEnabled": true
    }
  ],
  "routing": { "strategy": "balanced" }
}
```

A custom provider with no `apiKey`, like the Ollama entry above, is stored as a
keyless endpoint, the same as leaving the key empty on the **Keys** page. A
later config that adds an `apiKey` replaces that placeholder in place. If the
endpoint already has a key, for example one added in the dashboard, a config
entry with no `apiKey` keeps it.

Two optional top-level fields cover first-run provisioning:

- **`admin`** creates the first dashboard account, but only while no account
  exists — a claimed install ignores the entry with a warning, so the config
  can never take it over. Because the config is applied before the HTTP
  listener starts, an `admin` entry also closes the unauthenticated
  first-run setup window entirely: no setup code is minted and
  `POST /api/auth/setup` answers 409 from the first request on.
- **`license`** is a Premium key from freellmapi.co. It is validated against
  the license service before being stored — the same contract as the
  dashboard's Premium page — then a live-tier catalog sync starts right away.
  Activation runs in the background so an unreachable license service never
  delays boot; a stored key identical to the configured one short-circuits
  before any network call, and a changed key re-activates (rotation).

The config carries plaintext secrets (provider keys, the admin password, the
license key), so protect the file or env value exactly like `ENCRYPTION_KEY`.

If two custom endpoints serve the same model id, add `"endpoint"` to a `models`
or `fallback` entry to say which one you mean — the endpoint's URL, or the short
handle the dashboard shows next to it. Without it, an entry that matches more
than one endpoint is skipped rather than applied to an arbitrary one:

```json
{
  "models": [
    { "platform": "custom", "modelId": "deepseek-v3.1", "endpoint": "https://relay-b.example.com/v1", "enabled": false }
  ]
}
```

A config file that is not valid JSON, or that does not match the format (an
unknown field, a wrong type, a `custom` key with no `baseUrl`), stops the
server at startup with the reason, and nothing from it is applied. An entry
that is valid but cannot be applied to what the server has now is skipped, and
the rest of the config still applies: a platform this version does not know, a
`models` or `fallback` entry that now matches more than one endpoint or no
endpoint, or a key entry for a platform that needs a key but has none. Each
skipped entry writes a `[config]` warning to the server log, so check the log
after you change the config.

## Docker image & operations

FreeLLMAPI publishes a single production image that contains the Express server and the built React dashboard:

```bash
docker pull ghcr.io/tashfeenahmed/freellmapi:latest   # or pin a release, e.g. :v1.2.3
```

The image is multi-arch (`linux/amd64` + `linux/arm64`, so it runs on a Raspberry Pi). Published tags: `latest` (the newest release), `main` (the default branch), `v*.*.*` (git release tags), and `sha-<commit>`.

The included `docker-compose.yml` is the recommended install path:

```bash
docker compose up -d
docker compose logs -f freellmapi
```

**Updating:** `docker compose pull && docker compose up -d` (your volume and `.env` carry over). To update from the dashboard instead, set `WATCHTOWER_TOKEN` in `.env` (e.g. `openssl rand -hex 32`) and start with the opt-in profile:

```bash
docker compose --profile autoupdate up -d
```

**⋯ → Check for updates** then shows **Update now** when a newer release exists: a [Watchtower](https://github.com/nicholas-fedor/watchtower) sidecar pulls the image and recreates the `freellmapi` container, and the dashboard reloads when it is back. Watchtower runs with only its token-protected update endpoint, never updates on a schedule, publishes no port and only touches the `freellmapi` container — but it mounts the Docker socket, which is root-equivalent on the host, so the profile stays off unless you start it.

By default the container's port is bound to `127.0.0.1` (localhost only). To reach the dashboard/API from another machine on your network, publish it on all interfaces with `HOST_BIND=0.0.0.0 docker compose up -d` — only on a trusted LAN, since the proxy is single-user.

Plain HTTP over a LAN address works as-is: the security headers that only apply to HTTPS (`upgrade-insecure-requests`, `Cross-Origin-Opener-Policy`, `Origin-Agent-Cluster`) are emitted only when the request actually arrived over TLS — or over loopback, which browsers already treat as a secure context. Behind an HTTPS reverse proxy they come back on automatically, as long as the proxy forwards `X-Forwarded-Proto`. `CSP_UPGRADE_INSECURE_REQUESTS=true|false` overrides the upgrade directive if your setup needs it.

SQLite data is stored in the `freellmapi-data` volume at `/app/server/data`.
Keep the same `.env` `ENCRYPTION_KEY` and volume when upgrading, because
provider keys are encrypted at rest. If your host only persists a specific
directory, set `FREEAPI_DB_PATH=/that/path/freellmapi.db`.

On hosts with ephemeral disks, configure an encrypted backup target:

```env
FREEAPI_DB_BACKUP_PATH=/app/server/data/freellmapi.db.backup
# or:
FREEAPI_DB_BACKUP_URL=https://example.com/freellmapi.db.backup
FREEAPI_DB_BACKUP_TOKEN=optional-bearer-token
FREEAPI_DB_BACKUP_KEY=64-char-hex-backup-key
FREEAPI_DB_BACKUP_INTERVAL_MS=300000
```

When the database file is missing at startup, FreeLLMAPI restores the backup
before migrations run. While the server is running it uploads a fresh encrypted
backup periodically. If `FREEAPI_DB_BACKUP_KEY` is omitted, the app uses
`ENCRYPTION_KEY` for the backup envelope too.

More Docker operations and examples live in [docker/README.md](../../../docker/README.md).

## Run from the terminal

No Electron and no tray — a single Node process serves the API and the
dashboard. `node freellmapi.mjs` (wrapped by `bun run start`) sets up a data
directory, mints the encryption key on first run, picks a free port, and runs
the standalone Express server (`server/dist/index.js`).

**Prerequisites:** Node.js 20.18+ (below 25) and Bun 1.3+ for module management.

```bash
bun install
bun run start                 # → http://127.0.0.1:31415
```

The first start builds `server/dist` and `client/dist` automatically when they
are missing (equivalent to `bun run build`). Prebuild first if you run it as a
service so the service never needs the build toolchain:

```bash
bun install && bun run build
```

| Option | Meaning |
| --- | --- |
| `--port <n>` | Preferred port (default `31415`; scans up to the next free port when taken) |
| `--lan` / `--no-lan` | Bind `0.0.0.0` so other devices can reach the API, or back to `127.0.0.1` (persisted in `config.json`) |
| `--open` | Open the dashboard in your default browser once the server answers |
| `-h`, `--help` | Usage |

`FREELLMAPI_HOME` overrides the data directory (default `~/.freellmapi/`).

### Run it as a service

**systemd** (`~/.config/systemd/user/freellmapi.service`, then
`systemctl --user enable --now freellmapi`):

```ini
[Unit]
Description=FreeLLMAPI
After=network-online.target

[Service]
WorkingDirectory=/path/to/freellmapi-electron-less
ExecStart=/usr/bin/node freellmapi.mjs
Restart=on-failure

[Install]
WantedBy=default.target
```

**launchd** (`~/Library/LaunchAgents/co.freellmapi.gateway.plist`, then
`launchctl load ~/Library/LaunchAgents/co.freellmapi.gateway.plist`):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>co.freellmapi.gateway</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/path/to/freellmapi-electron-less/freellmapi.mjs</string>
  </array>
  <key>WorkingDirectory</key><string>/path/to/freellmapi-electron-less</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
```

**PM2:**

```bash
pm2 start freellmapi.mjs --name freellmapi
pm2 save
```

The launcher forwards `SIGINT`/`SIGTERM` to the server so its graceful shutdown
still runs under any of these supervisors.

## Credentials and where your data lives

The dashboard is gated by an **email + password account** you create on the
first visit. On a loopback browser (`http://127.0.0.1:31415`) no setup code is
needed; a first visit from another device (LAN access on) asks for the one-time
code the server prints at startup.

The only credential your OpenAI/Anthropic clients need is your **unified API
key** — the `freellmapi-…` token in the **Keys** page header.

For the terminal launcher, all state lives in `~/.freellmapi/` (or
`$FREELLMAPI_HOME`):

| File | Purpose |
| --- | --- |
| `freeapi.db` | SQLite database: provider keys (encrypted), models, settings |
| `key.txt` | 64-hex `ENCRYPTION_KEY` — **back this up**; losing it makes stored provider keys undecryptable |
| `config.json` | resolved port and LAN-access flag |

Copy that folder to migrate an install. For a Docker or manual server install,
the equivalent state is the `.env` file and the SQLite DB at
`server/data/freeapi.db` (or wherever `FREEAPI_DB_PATH` points).

## FAQ: passwords, logs, uninstall

### I forgot my dashboard password

The dashboard uses an email + password account you create on first visit, and
there is no email delivery to send a reset link to. The flow is a one-time code
printed to the server log:

1. On the login page, click **Forgot password?**, then **Send reset code**.
2. Read the code from the server log (see below). It looks like this:

   ```
     Password-reset code: HWNHPU5QGZ
     Enter this code on the reset form to set a new password.
   ```

3. Type it into the reset form together with your new password.

The code is valid for **15 minutes**, and requesting a new one invalidates the
previous code. Requests are rate-limited, so ask for one code and wait for it
rather than clicking repeatedly.

### Where are the logs?

| Install method | Where the log goes |
|----------------|--------------------|
| Docker Compose | `docker compose logs -f freellmapi` |
| Plain Docker | `docker logs -f <container>` (`docker ps` lists the name) |
| One-liner install | `cd ~/freellmapi && docker compose logs -f freellmapi` |
| `bun run start` / `node freellmapi.mjs` | the terminal the launcher runs in (or `journalctl --user -u freellmapi` under systemd) |
| `bun run dev` / `node server/dist/index.js` | the terminal the server is running in |

### How do I uninstall?

Removing the app never removes your data directory — deleting that is a
separate, deliberate step, which is also what makes it safe to reinstall over
the top.

**Docker**

```bash
docker compose down -v            # -v also drops the freellmapi-data volume
docker image rm ghcr.io/tashfeenahmed/freellmapi:latest
rm -rf ~/freellmapi               # the one-liner's directory: .env + compose file
```

Leave off `-v` if you want to keep the database for a later reinstall.

**From source (terminal launcher)** — stop the process (or disable the systemd/launchd/PM2 entry), delete the checkout, and delete `~/.freellmapi/` (or `$FREELLMAPI_HOME`) to remove keys and settings for good. Back up `key.txt` and `freeapi.db` first if you plan to come back.
