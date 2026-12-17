# AGENTS.md

## Project

FreeLLMAPI Electron-less: terminal-first fork of FreeLLMAPI.
Node.js runs the app; Bun manages dependencies and repository scripts.
No Electron app, desktop shell, or Docker packaging.

- `server/`, `client/`, `shared/`, and `cli/` are synced from upstream. Keep fork-specific changes outside these directories unless required; avoid unrelated edits there.
- Use `bun install` and `bun run <script>`. Do not switch scripts or lockfiles to npm/pnpm/yarn.
- Keep user-facing docs in English.

## graphify-fast (required for codebase questions)

A code-only knowledge graph is stored in `graphify-out/`. Use it before raw file search for architecture, symbol, and relationship questions.

1. Check `graphify-out/graph.json` exists.
2. Query the graph first:
   - Broad question: `graphify-fast query "<question>"`
   - Symbol/neighbourhood: `graphify-fast explain "<symbol>"`
   - Relationship: `graphify-fast path "<A>" "<B>"`
   - Terse `file:line` lookups: `graphify-fast def|callers|callees|chain|importers|tests|outline ...`
   - Or use the `/graphify` skill.
3. Use `grep`/file reads only when the graph lacks the answer, appears stale, or you need exact source for editing. Say when you fall back.

Rules:

- Prefer `graphify-fast` over rebuilding or re-scanning the repository from scratch.
- The graph is code-only (`--code-only`): AST extraction of code files; docs and images are not semantically indexed. Do not require LLM API keys for code questions.
- After code changes, refresh incrementally with:
  ```bash
  graphify-fast update .
  ```
- For a full code-only rebuild:
  ```bash
  graphify-fast . --code-only
  graphify-fast cluster-only .
  ```
- Re-cluster or regenerate the report:
  ```bash
  graphify-fast cluster-only .
  ```
- Never edit `graphify-out/` manually. Never commit it; it is gitignored.
