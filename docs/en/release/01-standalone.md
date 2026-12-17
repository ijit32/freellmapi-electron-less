# Standalone bundle

[← Back to README](../README.md) · [Documentation index](../README.md)

The supported binary distribution is a **portable bundle**: a self-contained folder holding the Node.js runtime, the compiled server, the dashboard build, production dependencies, and a terminal launcher. The target machine needs nothing installed — no Node.js, no Bun, no build step. Each bundle is built on a runner matching its platform, so the native modules (`better-sqlite3`, `sharp`) carry the right binaries.

- [Where to download](#where-to-download)
- [Platforms](#platforms)
- [Run](#run)
- [Verify the archive](#verify-the-archive)
- [Windows: unsigned release](#windows-unsigned-release)
- [Data and uninstall](#data-and-uninstall)

## Where to download

Releases live at <https://github.com/ijit32/freellmapi-electron-less/releases>. Every tagged release publishes one archive per platform, plus a sidecar checksum file (`*.sha256`) and a combined `SHA256SUMS.txt` covering all archives.

## Platforms

| Target | Archive | Notes |
| --- | --- | --- |
| `linux-x64` | `freellmapi-<version>-linux-x64.tar.gz` | x86-64 Linux |
| `linux-arm64` | `freellmapi-<version>-linux-arm64.tar.gz` | 64-bit ARM (Apple Silicon Linux, most SBCs) |
| `macos-x64` | `freellmapi-<version>-macos-x64.tar.gz` | Intel Macs |
| `macos-arm64` | `freellmapi-<version>-macos-arm64.tar.gz` | Apple Silicon |
| `windows-x64` | `freellmapi-<version>-windows-x64.zip` | 64-bit Windows |

A bundle only runs on its own platform and architecture — the bundled runtime and native binaries are not cross-compatible.

## Run

```bash
# Linux / macOS
tar -xzf freellmapi-<version>-<target>.tar.gz
cd freellmapi-<version>-<target>
./freellmapi --open          # dashboard at http://127.0.0.1:31415

# Windows
# extract the zip, then:
freellmapi.cmd --open
```

The bundled `README.txt` inside the archive lists the flags; the useful ones:

| Flag | Effect |
| --- | --- |
| `--port <n>` | Preferred port (default `31415`; scans up when taken) |
| `--lan` | Bind `0.0.0.0` (persisted to config) |
| `--no-lan` | Bind `127.0.0.1` only (persisted) |
| `--open` | Open the dashboard in the default browser |
| `--help` | All launcher options |

Everything after the port lands in the browser: add provider keys on the **Keys** page, shape the **Fallback Chain**, and point your OpenAI-compatible clients at the unified key.

## Verify the archive

Always check the checksum before running. The release includes `SHA256SUMS.txt` and one `<archive>.sha256` file per archive.

```bash
# Linux / macOS
sha256sum -c freellmapi-<version>-<target>.tar.gz.sha256
# or against the combined file:
sha256sum -c SHA256SUMS.txt

# Windows (PowerShell)
certutil -hashfile freellmapi-<version>-windows-x64.zip SHA256
# compare against the .sha256 sidecar
```

If the hash does not match, do not run the bundle; re-download it.

## Windows: unsigned release

The bundles are **not code-signed**. On first run, Windows Defender SmartScreen will show an "Unknown publisher" warning for `freellmapi.cmd` / `node.exe`. This is expected: dismiss it with **More info → Run anyway**. Treat this as part of the trust decision you make by downloading any binary — verify the checksum first (above), and only run releases you obtained from the repository's release page.

## Data and uninstall

State never lives in the bundle folder. Data — SQLite database, encryption key, `config.json`, logs — goes to the platform directory, the same location the terminal-launcher install uses:

| OS | Data directory |
| --- | --- |
| Linux | `$XDG_CONFIG_HOME/FreeLLMAPI` (else `~/.config/FreeLLMAPI`) |
| macOS | `~/Library/Application Support/FreeLLMAPI` |
| Windows | `%APPDATA%\FreeLLMAPI` |

Override with `FREELLMAPI_HOME`. To keep multiple versions side by side, give each one its own `FREELLMAPI_HOME`.

**Uninstall:** stop the running process, delete the bundle folder, and delete the data directory if you no longer need the database. There is no OS-level registration to remove.
