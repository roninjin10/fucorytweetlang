# fucorytweetlang

A VibeLang superset for composing, judging and scheduling posts on X.

Use **Jujutsu (`jj`)** rather than invoking `git` directly. Default branch: `main`.

## Commands

```sh
bun run check       # vibe format --check && vibe lint -p tsconfig.test.json
bun run build       # compile src/ to dist/
bun run test        # unit, integration, and fuzz/invariant suites
bun run test:fuzz   # randomized property/fuzz & state-machine invariants (test/fuzz.test.ts)
bun run bench       # throughput and p50/p95/p99 latency benchmarks (bench/run.ts)
bun run examples    # lower and type-check examples/*.tweet
```

Read `node_modules/vibelang/skills/vibelang/SKILL.md` before editing a `.vibe` file, and `SKILL.md` here before editing the language or the CLI; the latter is the prompt end users hand their agents, so it must stay true.

## Layout

- `src/compiler/Lower.vibe`: `.tweet` to `.vibe`. Six forms, each lowered to a typed constant on its source line.
- `src/runtime/`: `Model` (schemas), `Length` (twitter-text weighting), `Lint` (anti-slop rules), `Prompts`, `Grok` (xAI Responses API over `HttpClient`), `Compose` (draft, lint, judge, humanize, gate), `Schedule`, `Store`, `X` (posting), `Program` (runs lowered modules), `Live` (production wiring).
- `src/runtime/Corpus.vibe`, `Pull.vibe`, `Derive.vibe`: your own posts (archive or API) and the voice derived from them. `Workspace.vibe`: the deck's persisted state. `Publish.vibe`: posting what is due.
- `src/deck/Deck.vibe` + `deck.html`: the dashboard's JSON API and page. The page is plain HTML and JS, read from disk at start.
- `src/flows/Flows.ts`: Smithers actions and flows over the runtime.
- `src/cli/`: the `fucorytweetlang` command. Host calls that no Effect service covers live in `Host.ts`.
- `test/fuzz.test.ts`: deterministic PRNG fuzz & formal invariant suite (compiler, prompt template security, handle/archive safety, weighted length/linter, ranking, scheduler state machine).
- `bench/run.ts`: reproducible benchmarks reporting warmup + p50/p95/p99/mean/ops-per-sec (`--smoke` for fast CI runs).
- `examples/*.tweet`: programs the `examples` script compiles and type-checks.
- `docs/`: `architecture.md` (compiler, pipeline, scheduling, security boundaries), `language.md` (grammar and lowering), `craft.md` (the research behind the rules).

## Rules

- Effect is pinned to 4.1.1 because the Smithers packages require it exactly.
- `.vibe` files reach the host only through Effect services. Put anything else in a `.ts` adapter with a `@throws` contract.
- Every lint rule says why it exists and cites `docs/craft.md`.
- Nothing posts without `--live`. Keep it that way.
- Add a test beside anything you change. Tests use `@effect/vitest` with scripted model replies; no test calls xAI or X.
- Keep `bun run check`, `bun run build`, `bun run test`, `bun run test:fuzz`, `bun run bench -- --smoke`, and `bun run examples` passing 100% before pushing.
