# Docs — English

Index for FreeLLMAPI documentation.

## Domains

| Domain | Description |
| --- | --- |
| [api/](api/OVERVIEW.md) | API reference: chat completions, streaming, tool calling, vision, embeddings, response headers, Anthropic Messages surface. |
| [architecture/](architecture/OVERVIEW.md) | Architecture deep-dives: bandit routing & scoring, quota & cooldown engine, streaming, degraded mode & failover, catalog sync, observability. See also [00-high-level-index.md](architecture/00-high-level-index.md). |
| [cli/](cli/OVERVIEW.md) | Setup CLI: `setup-*` generators, config-file merge layer. |
| [clients/](clients/OVERVIEW.md) | Clients & coding agents: OpenAI-compatible clients, setup recipes, MCP, autocomplete. |
| [compression/](compression/OVERVIEW.md) | Prompt compression: modes, safeguards, per-request controls, filters, statistics. |
| [deployment/](deployment/OVERVIEW.md) | Docker operations: image, Compose, networking, upgrades, backups. |
| [env/](env/OVERVIEW.md) | Runtime configuration: `.env` variables, encryption keys, outbound proxies. |
| [fallback/](fallback/OVERVIEW.md) | Named fallback chains: lifecycle, `auto:<name>`, catalog-sync backfill. |
| [glossary/](glossary/OVERVIEW.md) | Glossary of recurring terms: headroom, RPD/TPD, pool key, `auto:<name>`, model-age gate. |
| [install/](install/OVERVIEW.md) | Installation: quick start, Docker Compose, local dev, terminal launcher, Termux. |
| [logs/](logs/OVERVIEW.md) | Server logs viewer: live panel, two-tier store, polling API. |
| [providers/](providers/OVERVIEW.md) | Provider integrations: supported-platform catalog, quota accounting, adding a provider. |
| [proxy/](proxy/OVERVIEW.md) | Outbound proxy transports: forward vs fetch-relay, system auto-detect. |
| [testing/](testing/OVERVIEW.md) | Testing: local matrix, server suite, e2e compatibility suite. |
| [troubleshooting/](troubleshooting/OVERVIEW.md) | Common issues: Docker, empty chain, fetch-relay, idempotency, quota, TRUST_PROXY. |

## Other entry points

- [README.md](README.md) — English docs index.
- [../README.md](../README.md) — Documentation index (global).

See also: [Translating the dashboard UI](../TRANSLATION.md)
