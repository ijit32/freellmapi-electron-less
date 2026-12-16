# Common issues

## Docker container cannot reach providers

**Symptom:** `ECONNREFUSED` or timeouts to `127.0.0.1:11434` (Ollama) or `localhost` from inside the container, but the host can reach them.

**Cause:** `127.0.0.1` inside the container is the container itself, not the host. See `deployment/01-docker.md` container-cannot-reach-providers gotcha.

**Fix:** Use `host.docker.internal` (Docker Desktop) or `172.17.0.1` / host's LAN IP (Linux), and ensure the proxy (Clash/v2rayN/sing-box) listens on `0.0.0.0` not `127.0.0.1`. Compose `host-gateway` mapping: `extra_hosts: ["host.docker.internal:host-gateway"]`.

**Diagnose:** the image has no `curl`, so use Node: `docker compose exec freellmapi node -e "fetch('http://host.docker.internal:11434/api/tags').then(r=>console.log('ok',r.status)).catch(e=>console.log('fail',e.cause?.code||e.message))"`.

## Empty chain `400`

**Symptom:** `POST /v1/chat/completions` returns `400` "The active fallback chain '<name>' has no enabled models." (or `Profile '<name>' has no enabled models.` for `auto:<name>`).

**Cause:** The active fallback chain exists but has no models enabled since `e852ff1`/`b3bf20f` — empty chains are now authoritative, not silently falling back to the catalog.

**Fix:** Open `Fallback` page → enable models in the active chain, or set `profiles.auto_include_new_models=1`, or switch active profile. See `fallback/01-named-chains.md`.

## Fetch-relay loopback guard

**Symptom:** Saving a Fetch Relay URL in the dashboard returns `400` "Fetch Relay URL must use https, or http only for a loopback relay."; with `PROXY_MODE=fetch-relay` from the environment the server logs the same text at boot.

**Cause:** `fetchRelayUrlError` accepts `https://` URLs, and `http://` only for a loopback host (`localhost`, `127.x.x.x`, `::1`; `isLoopbackRelayHostname`), because the provider key and relay token travel inside the relayed request. At boot, `enforceRelayUrlPolicy` only warns about a plain-http remote relay, and a non-http(s) URL such as `socks5://` falls back to a forward proxy with a warning.

**Fix:** Use a public `https://relay.example.workers.dev` URL, or `http://127.0.0.1:<port>` for a local relay. See `server/src/lib/proxy.ts` (`fetchRelayUrlError`, `enforceRelayUrlPolicy`) and `proxy/01-fetch-relay.md`.

## Idempotency `409` conflict

**Symptom:** `409` with error message `idempotency_key_conflict` on retry.

**Cause:** The same `Idempotency-Key` was sent with a different fingerprint (`model`/`messages`/`temperature`/`top_p`/`max_tokens`/`tools`/`tool_choice` or other generation options such as `stop` differ). See `api/02-idempotency.md`.

**Fix:** Use a fresh UUID per distinct request, or replay the identical body. In-flight window is NOT deduped (`95bc46f`) — a concurrent retry with the same key may still race.

## Quota panels show stale or ranking delay

**Symptom:** Quota panel slow to update or shows many rows.

**Fix:** `QUOTA_OBSERVATIONS_RETENTION_DAYS=30` / `QUOTA_OBSERVATIONS_MAX_ROWS=200000` prune daily in `5k`/`250ms` chunks (`4a8f095`); ensure the DB is on a fast volume. Check `server/src/services/request-retention.ts:68-137` and `provider-quota.ts:532-586` correlated `LIMIT 1` seek.

## Reverse proxy `TRUST_PROXY` not seeing real client IP

**Symptom:** Analytics / rate limiting shows `127.0.0.1` instead of real client.

**Cause:** `TRUST_PROXY` defaults `false` (no spoof).

**Fix:** `TRUST_PROXY=1` for single reverse proxy (Caddy/nginx/Traefik on same host), or CIDR list (`TRUST_PROXY=100.64.0.0/10,192.168.1.10`). See `env/01-variables.md` `TRUST_PROXY` + `server/src/lib/config.ts:117-135` `parseTrustProxy()`.

## Claude Code compacts near 105k tokens

**Symptom:** Claude Code through FreeLLMAPI shows a context of about 105k (`/context` shows `… / 104.9k`). On a large project it compacts on the first or second prompt. (#2122, #2087)

**Cause:** Connect and `setup-claude` set `CLAUDE_CODE_AUTO_COMPACT_WINDOW` to the `context_window` of `auto`. That value is the window that most of your models hold (the upper median, #1717), divided by the router's 1.25 safety margin. Many free models have 131,072 tokens, so the value is 131,072 / 1.25 = 104,857. Claude Code then keeps about 33k free for its answer and a buffer, so it compacts at about 72k. A few 1M models in the pool do not change the median.

**Why not always the largest window:** Above the median, only your large-window models can serve the request. When they are rate limited (for example a Gemini free tier with 20 requests a day), the request fails, and a compaction of that long conversation fails too. Compaction at the median keeps the session on models that you have many of.

**Fix:** If your large-window models have enough quota, size Claude Code to them:

```bash
npx freellmapi setup-claude --url http://localhost:3001 --context-window max
# or for one session:
npx freellmapi launch --context-window max
```

`max` uses `max_context_window` on the `auto` entry of `GET /v1/models`: the largest window among the active chain's enabled, tool-capable models that have a key, after the 1.25 margin and the model's per-minute token limit. It can be lower than the default when the large models have no tool support or a small per-minute token limit. `setup-claude` prints the window it wrote, and the larger one when there is one. You can also give a number (`--context-window 400k`). Claude Code does not accept values below 100k. Prompts above the median window then go only to the models that can hold them. Run the command again after you add or remove keys for large-window models.

## Claude: "Zip file contains path with invalid characters"

**Symptom:** Claude (claude.ai or Claude Desktop) shows this message after you upload a zip and try to install it. (#2178, #2176)

**Cause:** The message comes from Claude's skill or plugin upload screen, not from FreeLLMAPI. FreeLLMAPI is not a skill, plugin or extension, so none of its files is meant to be uploaded into Claude.

**Fix:** Do not upload FreeLLMAPI into Claude. Connect Claude Desktop to it with a URL and a key, as in [Claude Desktop (third-party gateway)](../clients/01-agent-clients.md#claude-desktop-third-party-gateway). That section also has tips for your own skill zips.

## Streaming requests time out waiting for headers (502 after ~15s)

**Symptom:** Requests to slow reasoning models fail with a 502 or timeout after 10 to 15 seconds, and server logs show `client disconnected` with `ttfb: null`. (#2217)

**Cause:** Some clients and local HTTP proxies enforce a short timeout waiting for the first HTTP response headers. Reasoning models can think for more than 15 seconds before producing their first visible token.

**Fix:** Streaming keep-alive is off by default (`0`). Set `STREAM_KEEPALIVE_MS=10000` (10 seconds, recommended) so FreeLLMAPI sends HTTP 200 streaming headers before a 15-second client timeout fires (plus `: keepalive` or `ping` frames on SSE routes; non-SSE Ollama and Gemini JSON-array routes flush headers only). Keep-alive stops at the first real content, and provider failover before content still works.

- If your client or proxy uses a response-header timeout shorter than 10 seconds, set `STREAM_KEEPALIVE_MS` below it (minimum `1000`, for example `STREAM_KEEPALIVE_MS=5000`).
- Trade-off when enabled for requests with no content before the first tick: if every provider fails after early HTTP 200 headers were flushed, the error arrives as HTTP 200 with an in-stream error, so the client loses the non-200 HTTP status code and `Retry-After` header (SDK auto-retry on 429/5xx does not fire, though `retryAtMs` stays in the error body where supported). Keep `STREAM_KEEPALIVE_MS=0` if you run a router in front of FreeLLMAPI that depends on HTTP status codes (such as LiteLLM).

## Related

- [Proxy transports](../proxy/OVERVIEW.md) — fetch-relay protocol.
- [Env vars](../env/01-variables.md) — all knobs.
