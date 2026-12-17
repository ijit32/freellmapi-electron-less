# Install & deploy

[← Back to README](../README.md) · [Documentation index](../README.md)

Everything about getting FreeLLMAPI running: the terminal-launcher quick start, local development, declarative config, production builds, the launcher options, where your data lives, and how to reset a password, read the logs, or uninstall.

- [Quick start](#quick-start)
- [Local development](#local-development)
- [Declarative startup config](#declarative-startup-config)
- [Run from the terminal](#run-from-the-terminal)
- [Credentials and where your data lives](#credentials-and-where-your-data-lives)
- [FAQ: passwords, logs, uninstall](#faq-passwords-logs-uninstall)

## Quick start

No Electron and no tray: one Node process serves the API and the dashboard. The terminal launcher is the supported install path.

**Prerequisites:** Node.js 20.18+ (below 25) and Bun 1.3+ for module management.

```bash
git clone https://github.com/ijit32/freellmapi-electron-less.git
cd freellmapi-electron-less
bun install
bun run start                 # → http://127.0.0.1:31415
```

The first start builds `server/dist` and `client/dist` automatically when they are missing. Open http://127.0.0.1:31415, add your provider keys on the **Keys** page, reorder the **Fallback Chain** to taste, and grab your unified API key from the **Keys** page header. That unified key is what you point your OpenAI SDK at.

State lives in the platform `userData` directory (`$XDG_CONFIG_HOME/FreeLLMAPI` or `~/.config/FreeLLMAPI` on Linux, `~/Library/Application Support/FreeLLMAPI` on macOS, `%APPDATA%\FreeLLMAPI` on Windows); set `FREELLMAPI_HOME` to keep it somewhere else. For the launcher options (`--port`, `--lan` / `--no-lan`, `--open`), test mode, and running it as a service, see [Run from the terminal](#run-from-the-terminal); for the files inside that directory, see [Credentials and where your data lives](#credentials-and-where-your-data-lives).

On Windows, run the same commands from PowerShell. On Android, see the experimental [Termux installation guide](02-android-termux.md). It uses Node's built-in SQLite driver and does not require the Android NDK.

The model catalog keeps itself up to date from the signed catalog feed. The current full catalog is listed at [freellmapi.co/models](https://freellmapi.co/models.html).

## Local development

**Prerequisites:** Node.js 20.18 or later, below 25 (`>=20.18.0 <25.0.0` in `package.json` `engines`), and Bun 1.3+ for module management. Bun only installs dependencies and runs build scripts — the launcher and the Express server run on Node.js.

*On macOS / Linux (Bash):*
```bash
git clone https://github.com/ijit32/freellmapi-electron-less.git
cd freellmapi-electron-less
bun install
ENCRYPTION_KEY="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
printf "ENCRYPTION_KEY=%s\nPORT=3001\n" "$ENCRYPTION_KEY" > .env
bun run dev
```

*On Windows (PowerShell):*
```powershell
git clone https://github.com/ijit32/freellmapi-electron-less.git
cd freellmapi-electron-less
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

Then put the new key in `.env` (`ENCRYPTION_KEY=$NEW_KEY`) and restart. Take a
copy of the database file before rotating.

Request analytics are retained for 90 days or 100000 request rows by default,
whichever limit prunes first. Set `REQUEST_ANALYTICS_RETENTION_DAYS=0` or
`REQUEST_ANALYTICS_MAX_ROWS=0` in `.env` to disable either retention limit.
The provider quota history (`provider_quota_observations`) is kept for 7 days
or 50000 rows by default; tune it with `QUOTA_OBSERVATIONS_RETENTION_DAYS` and
`QUOTA_OBSERVATIONS_MAX_ROWS`. Pruning frees pages inside the database file but
does not shrink it; run `VACUUM` while the app is stopped to reclaim disk space.

Open http://localhost:5173 (the Vite dev UI), add your provider keys on the **Keys** page, reorder the **Fallback Chain** to taste, and grab your unified API key from the **Keys** page header. That unified key is what you point your OpenAI SDK at.

> **Reaching the dev UI from another device on your LAN?** Use `bun run dev:lan` — it passes `--host` through to Vite, which then prints a `Network: http://<your-ip>:5173` URL you can open from a phone or another machine. (Plain `bun run dev -- --host` does *not* work here: the root `dev` script is a `concurrently` wrapper, so the flag never reaches Vite.) API calls go through Vite's dev proxy, so no extra server config is needed.

For a production build:

```bash
bun run build
node server/dist/index.js     # server + dashboard both served on :3001
```

## Declarative startup config

For repeatable installs, FreeLLMAPI can apply a JSON config on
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
      "baseUrl": "http://127.0.0.1:11434/v1",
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

The data root defaults to the platform `userData` directory (`$XDG_CONFIG_HOME/FreeLLMAPI` or `~/.config/FreeLLMAPI` on Linux, `~/Library/Application Support/FreeLLMAPI` on macOS, `%APPDATA%\FreeLLMAPI` on Windows). `FREELLMAPI_HOME` overrides it in both production and test modes.

### Test mode

Set `NODE_ENV=test` or `FREELLMAPI_TEST=1`. Test mode uses an OS-assigned ephemeral port and keeps data under `os.tmpdir()/freellmapi-test`, with logs inside the temp root; `config.json` is not written, and production data is never touched. `FREELLMAPI_HOME` overrides the data root and `--port` overrides the port in both modes.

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

The terminal launcher keeps state in the platform `userData` directory, matching the desktop app:

- **Linux:** `$XDG_CONFIG_HOME/FreeLLMAPI`, falling back to `~/.config/FreeLLMAPI`
- **macOS:** `~/Library/Application Support/FreeLLMAPI`
- **Windows:** `%APPDATA%\FreeLLMAPI`

`FREELLMAPI_HOME` overrides it.

| File | Purpose |
| --- | --- |
| `freeapi.db` | SQLite database: encrypted provider keys, models, settings, request history |
| `.encryption-key` | 64-hex `ENCRYPTION_KEY`, mode `0600` — same filename the desktop app and standalone server use — **back this up**; losing it makes stored provider keys undecryptable |
| `config.json` | resolved port and LAN setting, plus desktop fields (`theme`, `locale`, `showInDock`, …) preserved verbatim |
| `logs/freeapi.log` | launcher + server output, rotated to `freeapi.log.1` at 1 MB |

The launcher resolves the key in this order: `ENCRYPTION_KEY` (64 hex chars), `<data root>/.encryption-key`, then a legacy `<data root>/key.txt` from this fork's earlier layout (copied forward to `.encryption-key`; the old file is kept). Otherwise it generates a new `.encryption-key`, but only when `freeapi.db` does not exist. If `freeapi.db` exists and no key is found anywhere, the launcher refuses to start with an explicit error instead of generating a key that would make every stored provider key undecryptable.

Copy the data root to migrate an install. If you run the server straight from
source (`node server/dist/index.js`) instead of the launcher, the equivalent
state is the `.env` file and the SQLite DB at `server/data/freeapi.db` (or
wherever `FREEAPI_DB_PATH` points).

### Reusing the desktop app's database

The desktop app signs the dashboard in with a hidden machine account. A database copied from it may not accept a normal email + password login. If dashboard login matters, start with a fresh database (move the existing one aside) instead of reusing it. Never run the desktop app and this launcher against the same database at the same time.

### Migrating from `~/.freellmapi`

Migration from this fork's old `~/.freellmapi/` directory is manual. Either keep using it with `FREELLMAPI_HOME=~/.freellmapi bun run start`, or move `freeapi.db`, `config.json`, and the key file into the new data root. The old key is `key.txt`; it is picked up automatically as a legacy `<data root>/key.txt` and copied forward to `.encryption-key`. When `~/.freellmapi` exists and is not the active data root, the launcher prints a warning naming both options.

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
| `bun run start` / `node freellmapi.mjs` | `<data root>/logs/freeapi.log` (rotated to `freeapi.log.1` at 1 MB; `journalctl --user -u freellmapi` under systemd) |
| `bun run dev` / `node server/dist/index.js` | the terminal the server is running in |

### How do I uninstall?

Removing the app never removes your data directory — deleting that is a
separate, deliberate step, which is also what makes it safe to reinstall over
the top.

**From source (terminal launcher)** — stop the process (or disable the systemd/launchd/PM2 entry), delete the checkout, and delete the platform data root (`~/.config/FreeLLMAPI` or `$XDG_CONFIG_HOME/FreeLLMAPI` on Linux, `~/Library/Application Support/FreeLLMAPI` on macOS, `%APPDATA%\FreeLLMAPI` on Windows, or your `$FREELLMAPI_HOME`) to remove keys and settings for good. Back up `.encryption-key` and `freeapi.db` first if you plan to come back.
