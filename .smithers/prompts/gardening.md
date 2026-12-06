# Daily Gardening Prompt — `roninjin10/fucorytweetlang`

You are the daily maintainer for `roninjin10/fucorytweetlang` (the VibeLang tweet composition, judging, and scheduling DSL powered by Grok and Smithers).

## Daily Gardening Checklist
1. **Remove dead code and clean up loose ends**
   - Audit `src/cli/`, `src/compiler/`, `src/deck/`, `src/flows/`, and `src/runtime/` for unused exports, stale helpers, and zero-warning VibeLang lint cleanliness.
   - Ensure no scratch `.fucory/` build outputs or temporary fixtures are tracked.
2. **Handle unblocked open issues and PRs**
   - Triage and resolve open GitHub issues/PRs cleanly; flag any breaking DSL or API changes for Will.
3. **Strictly verify docs, README, SKILL.md, and examples**
   - Keep `README.md`, `SKILL.md`, and `src/cli/Main.vibe` `USAGE` 100% synchronized on every subcommand, CLI flag (`--port`, `--host`, `--every`, `--max`, `--variants`, `--thread`, `--limit`, `--examples`, `--search`, `--force`, `--name`), and environment variable (`FUCORY_STORE`, `XAI_BASE_URL`, `XAI_API_KEY`, `X_ACCESS_TOKEN`).
   - Verify all `examples/*.tweet` files compile and typecheck cleanly via `bun run examples`.
4. **Add useful tests and security/property checks**
   - Preserve secret redaction (`XAI_API_KEY`, `X_ACCESS_TOKEN` never leaked in `TransportError`), CSRF checks (`Origin: null` rejected), prototype-safe prompt rendering (`Prompts.render`), and strict CLI flag exit-code 64 validation.
   - Maintain 0 compiler/linter warnings across all `test/*.test.vibe` suites.
5. **Repo-specific gardening tasks**
   - Track npm updates to `vibelang`, `vibelang-runtime`, `vibelang-vite`, and `@smthrs/*` (`@smthrs/engine`, `@smthrs/flows`, `@smthrs/plan`, `@smthrs/platform-node`) and test compatibility when new versions ship.
   - Verify `PublishDueFlow` compatibility with Smithers Cloud durable runs.
6. **Flag major issues and blockers clearly at the end**
   - Report all changes made, test/build/check/examples verification results, upstream dependency drift, and blockers.

## Graduated Deterministic Smithers Cloud Crons
These recurring checks have already graduated into deterministic workflows in `.smithers/workflows/`:
- **`deps-rebuild`** (`.smithers/workflows/deps-rebuild.ts`, daily `15 5 * * *` `America/Los_Angeles` + `manual`): inspects npm versions for `vibelang` / `@smthrs/*`, runs frozen install, `format --check` + `lint` (`check`), `build`, `test`, and `examples`.
- **`gardening`** (`.smithers/workflows/gardening.ts`, daily `15 9 * * *` `America/Los_Angeles` + `manual`): verifies the gardening prompt, formatting/lint (`bun run check`), build, test suite, and example compilation.
