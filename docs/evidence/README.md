# Evidence

Recorded on 2026-11-30 on macOS with Node 24.22.3 and Bun 1.4.5, from the commit that adds this folder. Every recording is reproducible with the commands below.

**What the model is in these recordings.** There was no xAI key on the machine, so the model behind `draft`, `run`, compose and `voice derive` is `scripts/mock-xai.mjs`: a local server that speaks the xAI Responses API wire format (`POST /v1/responses`, `text.format` JSON schema, `output_text` items) and answers from string templates. It proves the plumbing end to end: request body, bearer auth, structured output parsing, the lint, judge, humanize and gate stages, the stores, the schedule and the deck. It does not prove Grok's writing. With a real key the same commands run against `https://api.x.ai/v1`; drop the two environment variables.

```sh
node scripts/mock-xai.mjs 4100 &
export XAI_API_KEY=mock XAI_BASE_URL=http://localhost:4100/v1
```

## Tests and checks

```
$ bun run test
 Test Files  12 passed (12)
      Tests  45 passed (45)
$ bun run check      # vibe format --check && vibe lint
$ bun run examples   # lowers examples/*.tweet and type-checks the output with vibe
```

The tests cover the lowering compiler (golden output, line alignment, syntax errors), the twitter-text weighting, the linter rules, the compose pipeline with a scripted model (gating, retry on all-slop, keeping the better rewrite, stage selection), the schedule store on disk, instant parsing across zones, the X archive and API parsers, the voice workspace, the Smithers flows on an in-memory engine, and the deck's HTTP API driven through `HttpRouter.toHttpEffect` with memory stores.

## CLI

![CLI recording](cli.gif)

`cli.gif` (vhs, `scripts/evidence/cli.tape`): the linter failing the canonical machine post and passing a specific one; `compile` lowering `examples/launch-thread.tweet` to VibeLang line for line; `draft` turning a shower thought into a scored post; `run --schedule` composing the thread in the example program and enqueueing its `schedule` declaration; `schedule list`; `schedule add` of a post already due followed by `publish-due`, which posts it through the dry-run poster and marks it posted.

## Deck

![Deck recording](deck.gif)

`deck.gif` and `deck.mp4` (Playwright driving Chrome Canary, `scripts/evidence/deck.mjs`), 21 seconds:

1. `01-empty-deck.png`: the empty deck.
2. `02-archive-imported.png`: `data/tweets.js` from a sample X archive imported through the file picker; the corpus column shows the posts by engagement with the replies and reposts labelled.
3. `03-voice-derived.png`: "Derive from my posts" fills the voice from the corpus; the two exemplary posts become the examples.
4. `04-draft-scored.png`: a thought added and composed; the draft shows the seven scores, the weighted length, the angle and that it passes the gate. The slop candidates the mock also produced were dropped by the linter and never reached the judge.
5. `05-regenerated-after-prompt-edit.png`: the draft prompt template edited in the agent panel, saved, and the thought regenerated.
6. `06-scheduled.png`: a thread composed, and the top draft scheduled for `2026-12-02 09:00 America/Los_Angeles` (stored as `2026-12-02T17:00:00.000Z`).
7. `07-published-dry-run.png`: a post whose instant has passed, published with "Publish due" through the dry-run poster and marked posted.

## Reproduce

```sh
bun install && bun run build
node scripts/mock-xai.mjs 4100 &
export XAI_API_KEY=mock XAI_BASE_URL=http://localhost:4100/v1
brew install vhs ffmpeg
vhs scripts/evidence/cli.tape                                   # writes docs/evidence/cli.gif
node bin/fucorytweetlang.mjs deck --port 4048 --store /tmp/deck/schedule.json &
cd scripts/evidence && npm i playwright-core && npx playwright-core install ffmpeg
node deck.mjs /tmp/deckrec path/to/data/tweets.js               # video + screenshots
ffmpeg -i /tmp/deckrec/*.webm -vf "fps=8,scale=1100:-1" ../../docs/evidence/deck.gif
```
