# Architecture — fucorytweetlang

`fucorytweetlang` is a [VibeLang](https://vibelang.sh) superset and Effect-based runtime for compiling, drafting, anti-slop linting, rubric judging, scheduling, and publishing posts on X.

## 1. Compiler Pipeline (`src/compiler/Lower.vibe`)

A `.tweet` source file is valid VibeLang plus six top-level domain declarations:

| Form | Lowered Type (`Model.vibe`) | Purpose |
| --- | --- | --- |
| `voice Name { ... }` | `Voice` | Author bio, handle, register, banned phrases, exemplar posts |
| `thought Name "..." { ... }` | `Thought` | Raw shower thought + optional context |
| `rubric Name { ... }` | `Rubric` | Dimension threshold gates (`>=` / `<=` on 1..5 scores) |
| `tweet Name from T { ... }` | `TweetSpec` | Single or long post pipeline configuration |
| `thread Name from T { ... }` | `TweetSpec` | Multi-post thread pipeline configuration |
| `schedule Name { ... }` | `Scheduled` | Associates a `TweetSpec` with a target instant |

### Line-Preserving Lowering

1. **Brace- & comment-aware scanner**: Scans top-level lines (`depth === 0`), skipping line comments (`//`), block comments (`/* ... */`), and string/template literals (`"`, `'`, `` ` ``).
2. **Exact-line emission**: Each declaration is lowered to a single-line typed `export const Name: Type = { ... }` starting on its original line, padded with trailing newlines equal to the original declaration's newline count (`blankLines(countLines(span))`). Consequently, downstream `vibe` type diagnostics on line `N` point directly at line `N` of the `.tweet` source.
3. **Minimal imports**: Only the referenced runtime types (`Voice`, `Thought`, `Rubric`, `TweetSpec`, `Scheduled`) and defaults (`DEFAULT_VOICE`, `DEFAULT_RUBRIC`, `DEFAULT_MODEL`) are appended as deterministic sorted `import type` / `import` statements.
4. **Typed syntax errors**: Malformed tokens, missing braces, unknown keys, or invalid dimensions fail cleanly with `TweetSyntaxError { line, message }`.

## 2. Composition, Linting & Judging Pipeline

```text
Thought + Voice + Rubric + PromptSet
  │
  ▼
[1. draft]   Grok.complete (xAI Responses API, JSON schema DRAFT_SCHEMA, optional x/web search)
  │          └─ retries once with deduplicated lint errors if all candidates fail lint
  ▼
[2. lint]    Lint.lint + Length.weightedLength (twitter-text v3 weighting + 25 deterministic rules)
  │          └─ drops error-bearing candidates; falls back to lowest-error candidate if none pass
  ▼
[3. judge]   for concurrent(3): Grok.complete (JUDGE_SCHEMA, 7 dimensions 1..5 + strongestLine + fix)
  │          └─ Compose.rank orders by (lint errors asc, overall desc, slop asc, specificity desc)
  ▼
[4. humanize] Grok.complete (HUMANIZE_SCHEMA) rewrites winner in voice, re-lints & re-judges
  │          └─ kept strictly iff lint.ok AND gate failures / overall / slop do not regress
  ▼
[5. gate]    Model.gateFailures evaluates every rubric gate (passed iff lint.ok && failures == 0)
```

- **Weighted Length (`src/runtime/Length.vibe`)**: Normalizes text to NFC, replaces URLs with fixed `URL_WEIGHT = 23` (t.co), counts each emoji grapheme sequence (ZWJ, skin tones, flags, keycaps) as 2, and weights BMP Latin/Cyrillic/Greek ranges as 1 and everything else as 2.
- **Anti-Slop Linter (`src/runtime/Lint.vibe`)**: Deterministic rules with citations in `docs/craft.md` (stock phrases, model vocabulary, engagement bait, em dashes, "it's not X, it's Y" contrast clichés, markdown, hashtags, thread markers, corporate announcement voice, voice-specific `never` phrases, etc.).
- **Corpus & Voice Derivation (`Corpus.vibe`, `Pull.vibe`, `Derive.vibe`)**: Parses X archive `data/tweets.js` or X API v2 pages, expands t.co URLs, decodes HTML entities, scores engagement (`likes + 3 * reposts + 2 * replies`), filters `exemplary()` originals (40..280 weighted chars, no URLs, no leading `@`, lint-ok), and feeds `deriveVoice()`.

## 3. Scheduling, Persistence & Smithers Flows

- **Time parsing (`src/runtime/Schedule.vibe`)**: Accepts ISO-8601 instants with explicit offset (`Z` or `±HH:MM`) or wall-clock time plus IANA time zone (`YYYY-MM-DD HH:MM America/Los_Angeles`) via Effect `DateTime`.
- **Queue partitioning**: `due(posts, now)` selects `status === "pending" && Date.parse(at) <= now` oldest-first; `upcoming(posts, now)` selects strictly future pending posts oldest-first. `due` and `upcoming` form a disjoint partition of all valid pending posts.
- **Atomic JSON storage (`src/runtime/Store.vibe`)**: `fileStore` persists `.fucory/schedule.json` by writing a random-suffixed temporary sibling file and atomically renaming it into place; `memoryStore` provides an Effect `Ref`-backed layer for deterministic tests.
- **Publishing (`src/runtime/Publish.vibe`)**: `publishDue()` publishes every due post sequentially via `Poster` (chaining threads via `in_reply_to_tweet_id`), transitioning each post from `pending` to `posted` (recording `postedIds`) or `failed` (recording `error`).
- **Queue ownership**. Each file store serializes its own operations with a semaphore. Writers using the same local path acquire `<path>.lock` by exclusive creation around each read/modify/write. Only contention on lock creation is retried, up to 100 times at 20 ms intervals. No poster runs under this lock. The schedule keeps its JSON array format. `<path>.claims.json` holds a separate JSON array of claimed IDs, written by atomic rename before returning a claim. A blank or invalid claims file blocks new claims.
- **Delivery limits**. Only the layer that acquired a claim can release it. Previews and cancellations release normally. A caller performing a real delivery must pass `"delivery"` as the second argument to `tryClaim`. Store wrappers must forward both arguments. The CLI, deck and Smithers flow do this for queued live deliveries. When the stored status cannot be confirmed as settled, the claim remains to prevent automatic replay. A failed thread can have partial `postedIds`. The memory store keeps its process-local behavior.
- **Durable Workflows (`src/flows/Flows.ts`)**: `ComposeFlow`, `ScheduleFlow`, and `PublishDueFlow` wrap runtime operations as versioned, payload-cached Smithers `Action`s over `FlowEngine`.

### Recovering a scheduled post

Use one canonical path on a local filesystem supporting exclusive creation and atomic rename. All writers must use the same protocol. Keep the schedule, claims and lock paths reserved for this queue. Separate copies, mixed versions, manual edits during operation and direct posts outside the queue bypass coordination. The lock does not protect a caller replacing the entire queue with a stale snapshot via `save`. Use `modify` for shared updates. Process recovery assumes completed filesystem writes survive. Power loss and remote delivery are outside the transaction.

1. Stop all writers, including the deck, cron, daemon and flow workers. Confirm none remain active. Back up the queue and its companion files together. Never clear a lock because of its age.
2. Inspect the schedule and `<path>.claims.json`. An ID can remain after a crash during a preview, delivery or cancellation. Compare each affected item with the account's posts, including all thread replies. Leave uncertain IDs claimed. If the file is damaged, restore or reconstruct it from verified information before restarting.
3. For confirmed complete delivery, record `posted` and the actual `postedIds` in the queue. For a partial thread record `failed`, the confirmed IDs and an explanation. Keep a pending item eligible for retry only if you confirmed nothing was delivered and want it sent. Otherwise use `cancelled` for a confirmed unsent item you no longer want.
4. Remove only reconciled IDs from the claims array, preserving the others. Keep an empty array as `[]`. After confirming all writers are still stopped, remove any abandoned `<path>.lock` file. Check the queue with `schedule list` and preview without `--live` before resuming.

## 4. Security Boundaries

1. **Dry-run by default**: Nothing posts to X unless `--live` is explicitly passed. Tests and default invocations wire `DryRunPoster` or `recording()` rather than `XLive`.
2. **Deck CSRF & loopback binding (`src/deck/Deck.vibe`)**: The local dashboard binds to `127.0.0.1:4040` by default. `checkOrigin()` enforces that every non-`GET`/`HEAD` request carrying an `Origin` header matches `^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$`, rejecting cross-origin requests with HTTP `403`.
3. **Secret isolation & redaction (`Grok.vibe`, `X.vibe`, `Pull.vibe`)**: API keys (`XAI_API_KEY`, `X_ACCESS_TOKEN`) are read through `Config.Redacted` and scrubbed via `redactSecret` before any error string surfaces to CLI output, HTTP responses, or persisted `ScheduledPost.error` fields.
4. **Prompt template safety (`src/runtime/Prompts.vibe`)**: `render()` checks `Object.prototype.hasOwnProperty.call(variables, key)` so prototype properties (`__proto__`, `constructor`, `toString`) cannot be exfiltrated, and performs single-pass non-recursive substitution so user/thought text containing `{{...}}` cannot inject secondary expansions.
5. **Untrusted model & HTTP input decoding**: All xAI Responses API JSON, X API payloads, archive files, schedule JSON, and Deck HTTP bodies pass through Effect `Schema` validation before reaching business logic.
6. **Effect host boundary**: `.vibe` modules access I/O, HTTP, clock, randomness, and filesystem strictly through Effect services. Host operations without an Effect service live exclusively in `src/cli/Host.ts` with explicit `@throws` contracts.

## 5. Verification & Performance

| Pillar | Command | Scope |
| --- | --- | --- |
| Format & lint | `bun run check` | `vibe format --check` and `vibe lint -p tsconfig.test.json` |
| Build | `bun run build` | Compiles `src/**/*.vibe` and `.ts` into `dist/` with declarations |
| Unit & integration | `bun run test` | `@effect/vitest` suites across compiler, runtime, Deck API, CLI, and Smithers flows |
| Fuzz & invariants | `bun run test:fuzz` | 3,000+ randomized property/fuzz checks (`test/fuzz.test.ts`): compiler crash-freedom & line preservation, prompt prototype-pollution & injection resistance, handle/archive safety, weighted length/linter invariants, ranking invariants, and scheduler state-machine invariants |
| Benchmarks | `bun run bench` | `bench/run.ts` — warmup + p50/p95/p99/ops-per-sec for `.tweet` lowering, prompt rendering, anti-slop linting, 1k-post engagement ranking, and candidate ranking |
| Examples | `bun run examples` | Lowers and type-checks `examples/*.tweet` |
