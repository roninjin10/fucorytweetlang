# The fucorytweetlang language

fucorytweetlang is a superset of [VibeLang](https://vibelang.sh). A `.tweet` file is a VibeLang module plus six declaration forms. The compiler (`src/compiler/Lower.vibe`) lowers each form to one typed constant from the runtime's `Model` and leaves every other line alone, the same way VibeLang lowers each of its forms to the Effect TypeScript it replaces. Then `vibe` type-checks and emits the result.

## Grammar

```
program      := (declaration | vibelang-line)*
declaration  := "export"? kind Name header? "{" statement* "}"
              | "export"? "thought" Name string
kind         := "voice" | "thought" | "rubric" | "tweet" | "thread" | "schedule"
header       := "from" Name              -- tweet, thread: the thought to compose from
              | string                   -- tweet, thread, thought: an inline thought
statement    := key argument* ("\n" | ";")
argument     := string | number | Name | ">=" | "<=" | "," | ":" | "="
```

A declaration is recognised at top level whenever a line starts (after optional indentation and optional `export`) with one of the six keywords followed by whitespace and an identifier name. It takes `{ ... }` (with an optional `from Name` or inline string header), or for `thought` an inline string alone without braces. `thought.text`, `schedule(…)` and `const tweet = …` are ordinary VibeLang.

Comments (`//`, `/* */`) are allowed inside bodies. Strings are double, single or backtick quoted with the usual escapes.

## Forms

### voice

```tweet
voice Will {
  handle "@fucory"                       // optional
  about "Builds compilers and developer tools."
  sounds like "a senior engineer talking to peers"   // optional
  never "hashtags", "emoji"              // repeatable, accumulates
  example "spent 3 weeks making the compiler 40% faster."  // repeatable
}
```

Lowers to `export const Will: Voice = { name: "Will", handle: "@fucory", about: "…", soundsLike: "…", never: […], examples: […] }`. `about` is required.

### thought

```tweet
thought Parking {
  "parking lots are the only place where everyone agrees that the lines are the law"
  context "noticed on the walk to the office"     // optional
}
thought Short "an inline thought needs no body"
```

Lowers to `Thought = { name, text, context? }`.

### rubric

```tweet
rubric Strict {
  specificity >= 4
  hook >= 4
  slop <= 1
  overall >= 4
}
```

Dimensions: `specificity`, `hook`, `insight`, `voice`, `clarity`, `slop`, `overall`. Each gate is `dimension >= n` or `dimension <= n`. Lowers to `Rubric = { name, gates: [{ dimension, op, value }] }`. When a tweet names no rubric it uses `DEFAULT_RUBRIC`: specificity >= 4, hook >= 4, slop <= 1, overall >= 4.

### tweet and thread

```tweet
tweet ParkingLines from Parking {
  voice Will              // Name of a voice; default DEFAULT_VOICE
  format single           // single | thread | long; default single (thread for `thread`)
  max 240                 // weighted characters; default 280, or 25000 for long
  variants 6              // candidates the model drafts; default 6
  posts 4                 // thread length hint
  rubric Strict           // Name of a rubric; default DEFAULT_RUBRIC
  model "grok-4.7"        // default DEFAULT_MODEL (grok-4.7)
  search x, web           // live context sources; default none
  stages draft, lint, judge, humanize, gate   // default all five
}
thread Launch "an inline thought" { voice Will; posts 4 }
```

Lowers to `TweetSpec = { name, thought, voice, format, max, variants, rubric, model, search, posts?, stages? }`. `thread` is `tweet` with `format thread`.

### schedule

```tweet
schedule Tuesday {
  post ParkingLines                               // also `tweet` or `thread`
  at "2026-12-02 09:00 America/Los_Angeles"       // or "2026-12-02T17:00:00Z", or with an offset
}
```

Lowers to `Scheduled = { name, spec, at }`. The instant is validated at run time by `parseInstant`.

## Lowering guarantees

- Every declaration is emitted on the line where it started, followed by as many blank lines as the declaration spanned, so line N of the `.vibe` corresponds to line N of the `.tweet`. The imports the lowered code needs are appended at the end of the file (ESM hoists them).
- Declarations are exported unless `exportAll: false` is passed, so `fucorytweetlang run` can find them in the module's exports.
- The runtime module is `"fucorytweetlang"` by default; `--runtime` changes it (the examples in this repository use `../../src/index.vibe`, relative to `.fucory/build/`).
- Syntax errors carry the `.tweet` line and a message that names the valid keys.

## The pipeline a tweet runs

`compose(spec)` in `src/runtime/Compose.vibe`:

1. **draft**: Grok writes `variants` candidates as structured JSON, each with an `angle` and `posts`. The system prompt is the voice, the craft rules, and the lists of disqualifying phrases.
2. **lint**: the deterministic linter (`src/runtime/Lint.vibe`) drops candidates with errors. If every candidate fails, the model is asked once more with the linter's complaints.
3. **judge**: Grok scores each survivor on seven dimensions, 1 to 5, with a verdict, the strongest line and one fix. Judging runs three at a time.
4. **humanize**: the best candidate is rewritten in the voice with the judge's fix applied, re-linted and re-judged; the rewrite is kept only if it lints clean and scores at least as high.
5. **gate**: the rubric is applied. `passed` is true only when the best candidate lints clean and meets every gate.

`stages` restricts which steps run; `stages draft, lint` is a cheap mode for exploring angles.

## Where the pieces run

- `fucorytweetlang run file.tweet` resolves static relative imports beside the `.tweet` file. It creates a temporary project under `.fucory/build`, links the checkout and its runtime dependencies, compiles the driver and imported modules with `vibe`, and runs the emitted JavaScript with Node. The temporary project is removed when the command finishes. Use `compile` to keep the lowered source.
- A `.tweet` file can define `export effect function main()` and use the lowered constants directly (`examples/with-main.tweet`).
- `src/flows/Flows.ts` wraps `compose`, scheduling and publishing as Smithers actions and flows, for durable, resumable runs on a Smithers engine.
